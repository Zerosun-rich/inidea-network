// Products, stock levels, receipts (รับเข้า) and requisitions (ใบเบิก → อนุมัติ → จ่ายของ = เบิกออก).
// Stock = Σ รับเข้า − Σ เบิกออก from the movements table, exactly like the sheet's สินค้า formulas;
// a requisition only moves stock when the stock keeper actually hands the items over.
import { tx, nextId, once } from '../db.js';
import { text, num, round2, round3, bkkDate, nowIso, fail, ymd, link, token as tok } from '../util.js';
import { audit } from './audit.js';

const EPS = 1e-9;
export const stockStatus = (balance, reorder) => balance < -EPS ? 'ติดลบ' : balance <= reorder + EPS ? 'ถึงจุดสั่งซื้อ' : 'ปกติ';

/** product_id → { received, issued, balance, byLoc: { 'W-01': n } } */
export function stockMap(db, productId) {
  const rows = db.prepare(`SELECT product_id, location_id,
      SUM(CASE WHEN type='รับเข้า' THEN qty ELSE 0 END) AS rin, SUM(CASE WHEN type='เบิกออก' THEN qty ELSE 0 END) AS rout
    FROM movements ${productId ? 'WHERE product_id=?' : ''} GROUP BY product_id, location_id`).all(...(productId ? [productId] : []));
  const m = new Map();
  for (const r of rows) {
    const s = m.get(r.product_id) || { received: 0, issued: 0, balance: 0, byLoc: {} };
    s.received = round3(s.received + r.rin); s.issued = round3(s.issued + r.rout);
    s.balance = round3(s.received - s.issued); s.byLoc[r.location_id] = round3((s.byLoc[r.location_id] || 0) + r.rin - r.rout);
    m.set(r.product_id, s);
  }
  return m;
}
/** Approved requisitions not yet handed over: product_id → { total, byLoc } */
export function reservedMap(db) {
  const m = new Map();
  for (const r of db.prepare(`SELECT l.product_id, q.location_id, SUM(l.qty) AS n FROM requisition_lines l JOIN requisitions q ON q.id=l.req_id
      WHERE q.status='อนุมัติ' GROUP BY 1,2`).all()) {
    const s = m.get(r.product_id) || { total: 0, byLoc: {} };
    s.total = round3(s.total + r.n); s.byLoc[r.location_id] = round3((s.byLoc[r.location_id] || 0) + r.n);
    m.set(r.product_id, s);
  }
  return m;
}
export function balanceAt(db, productId, locationId) {
  const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN type='รับเข้า' THEN qty ELSE -qty END),0) AS b FROM movements WHERE product_id=? AND location_id=?`).get(productId, locationId);
  return round3(r.b);
}

export function listProducts(db, { q = '', category = '', status = '', inactive = false } = {}) {
  const stock = stockMap(db), res = reservedMap(db);
  const last = new Map(db.prepare(`SELECT product_id, unit_cost FROM movements m WHERE source='purchase' AND unit_cost IS NOT NULL
      AND rowid=(SELECT MAX(rowid) FROM movements x WHERE x.product_id=m.product_id AND x.source='purchase' AND x.unit_cost IS NOT NULL)`).all().map(r => [r.product_id, r.unit_cost]));
  const needle = String(q || '').trim().toLowerCase();
  return db.prepare(`SELECT p.*, c.name AS category_name, s.name AS supplier_name FROM products p JOIN categories c ON c.code=p.category
      LEFT JOIN suppliers s ON s.id=p.supplier_id ORDER BY p.category, p.id`).all()
    .filter(p => inactive || p.active)
    .filter(p => !category || p.category === category)
    .filter(p => !needle || [p.id, p.name, p.brand, p.model, p.spec].join(' ').toLowerCase().includes(needle))
    .map(p => {
      const s = stock.get(p.id) || { received: 0, issued: 0, balance: 0, byLoc: {} }, r = res.get(p.id) || { total: 0, byLoc: {} };
      return { ...p, received: s.received, issued: s.issued, balance: s.balance, by_location: s.byLoc, reserved: r.total,
        available: round3(s.balance - r.total), status: stockStatus(s.balance, p.reorder_point),
        stock_value: round2(Math.max(0, s.balance) * p.cost_ref), last_cost: last.has(p.id) ? last.get(p.id) : null };
    })
    .filter(p => !status || p.status === status);
}

export function getProduct(db, id) {
  const p = listProducts(db, { inactive: true }).find(x => x.id === id);
  if (!p) fail('ไม่พบสินค้า ' + id, 404);
  p.movements = listMovements(db, { product: id, limit: 100 });
  return p;
}

/** Create (id from the category: LAN-0001) or update a product. Stock is never edited here — only via receipts and issues. */
export function saveProduct(db, actor, input) {
  const id = text(input.id, { max: 24 });
  const row = {
    name: text(input.name, { required: true, max: 160, label: 'ชื่ออุปกรณ์ / รุ่น' }),
    unit: text(input.unit, { required: true, max: 20, label: 'หน่วย' }),
    reorder_point: round3(num(input.reorder_point ?? 0, { max: 1e7, label: 'จุดสั่งซื้อ' })),
    category: text(input.category, { required: true, max: 12, label: 'หมวด' }),
    brand: text(input.brand, { max: 60 }), model: text(input.model, { max: 80 }), spec: text(input.spec, { max: 300, label: 'สเปก' }),
    supplier_id: text(input.supplier_id, { max: 12 }) || null,
    cost_ref: round2(num(input.cost_ref ?? 0, { max: 1e8, label: 'ต้นทุนอ้างอิง' })),
    price_ref: round2(num(input.price_ref ?? 0, { max: 1e8, label: 'ราคาขายอ้างอิง' })),
    active: input.active === false || input.active === 0 ? 0 : 1
  };
  if (!db.prepare('SELECT 1 FROM categories WHERE code=?').get(row.category)) fail('ไม่พบหมวด ' + row.category);
  if (row.supplier_id && !db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(row.supplier_id)) fail('ไม่พบผู้จำหน่าย');
  return tx(db, () => {
    if (id) {
      const was = db.prepare('SELECT * FROM products WHERE id=?').get(id);
      if (!was) fail('ไม่พบสินค้า ' + id, 404);
      // keep the cost when the editor may not see it (the form never had it)
      if (!actor.perms.has('cost:view')) row.cost_ref = was.cost_ref;
      if (!actor.perms.has('price:view')) row.price_ref = was.price_ref;
      if (was.category !== row.category && db.prepare('SELECT 1 FROM movements WHERE product_id=?').get(id)) fail('เปลี่ยนหมวดของสินค้าที่มีความเคลื่อนไหวแล้วไม่ได้');
      db.prepare(`UPDATE products SET name=?,unit=?,reorder_point=?,category=?,brand=?,model=?,spec=?,supplier_id=?,cost_ref=?,price_ref=?,active=?,updated_at=? WHERE id=?`)
        .run(row.name, row.unit, row.reorder_point, row.category, row.brand, row.model, row.spec, row.supplier_id, row.cost_ref, row.price_ref, row.active, nowIso(), id);
      audit(db, actor, 'แก้สินค้า', 'product', id, row.name);
      return id;
    }
    if (!actor.perms.has('cost:view')) row.cost_ref = 0;
    if (!actor.perms.has('price:view')) row.price_ref = 0;
    const nid = nextId(db, row.category);
    db.prepare(`INSERT INTO products(id,name,unit,reorder_point,category,brand,model,spec,supplier_id,cost_ref,price_ref,active,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nid, row.name, row.unit, row.reorder_point, row.category, row.brand, row.model, row.spec, row.supplier_id, row.cost_ref, row.price_ref, row.active, nowIso());
    audit(db, actor, 'เพิ่มสินค้า', 'product', nid, row.name);
    return nid;
  });
}

export function listMovements(db, { product = '', doc = '', project = '', limit = 300 } = {}) {
  const where = [], args = [];
  if (product) { where.push('m.product_id=?'); args.push(product); }
  if (doc) { where.push('m.doc_no=?'); args.push(doc); }
  if (project) { where.push('m.project_id=?'); args.push(project); }
  return db.prepare(`SELECT m.*, p.name AS product_name, p.unit, l.name AS location_name FROM movements m JOIN products p ON p.id=m.product_id
      JOIN locations l ON l.id=m.location_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.date DESC, m.rowid DESC LIMIT ?`)
    .all(...args, Math.min(Math.max(1, limit | 0), 2000));
}

/* ---------- receipts: รับเข้า (purchase, opening balance, return from a job) ---------- */
export function createReceipt(db, actor, input) {
  const source = ['purchase', 'opening', 'return'].includes(input.source) ? input.source : fail('ประเภทการรับเข้าไม่ถูกต้อง');
  const location_id = text(input.location_id, { required: true, max: 12, label: 'จุดเก็บ' });
  const supplier_id = text(input.supplier_id, { max: 12 }) || null;
  const project_id = text(input.project_id, { max: 12 }) || null;
  const date = ymd(input.date) || bkkDate();
  if (date > bkkDate()) fail('วันที่รับเข้าต้องไม่เกินวันนี้');
  const note = text(input.note, { max: 300 }), evidence = link(input.evidence, { label: 'ลิงก์หลักฐาน' });
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length || lines.length > 100) fail('ต้องมีรายการ 1–100 บรรทัด');
  const loc = db.prepare('SELECT * FROM locations WHERE id=? AND active=1').get(location_id) || fail('ไม่พบจุดเก็บ');
  if (supplier_id && !db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(supplier_id)) fail('ไม่พบผู้จำหน่าย');
  const project = project_id ? db.prepare('SELECT * FROM projects WHERE id=?').get(project_id) || fail('ไม่พบโครงการ') : null;
  if (source === 'return' && !project) fail('การคืนของจากหน้างานต้องระบุโครงการ');
  const seen = new Set();
  const clean = lines.map((l, i) => {
    const product_id = text(l.product_id, { required: true, max: 24, label: 'รหัสสินค้า (บรรทัด ' + (i + 1) + ')' });
    if (seen.has(product_id)) fail('สินค้า ' + product_id + ' ซ้ำในเอกสารเดียวกัน'); seen.add(product_id);
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(product_id) || fail('ไม่พบสินค้า ' + product_id);
    const qty = round3(num(l.qty, { min: 0, gt: true, max: 1e7, label: 'จำนวน ' + p.name + ' ' }));
    const cost = l.unit_cost === '' || l.unit_cost == null ? null : round2(num(l.unit_cost, { max: 1e8, label: 'ต้นทุนต่อหน่วย ' }));
    return { p, qty, cost: actor.perms.has('cost:view') ? cost : null };
  });
  return tx(db, () => once(db, 'receipt', tok(input.token), () => {
    if (source === 'opening') for (const { p } of clean)
      if (db.prepare('SELECT 1 FROM movements WHERE product_id=? AND location_id=?').get(p.id, loc.id)) fail('ยอดตั้งต้นของ ' + p.name + ' ที่ ' + loc.name + ' ลงไปแล้ว — ใช้ "ซื้อเข้า" หรือ "คืนของ" แทน');
    const doc = nextId(db, 'RC', { monthly: true });
    const ins = db.prepare(`INSERT INTO movements(id,date,doc_no,site_label,responsible,product_id,type,qty,note,project_id,location_id,employee_id,supplier_id,unit_cost,evidence,source,created_at,created_by)
      VALUES (?,?,?,?,?,?, 'รับเข้า', ?,?,?,?,?,?,?,?,?,?,?)`);
    const label = project ? project.id + ' ' + project.name : source === 'opening' ? 'ยอดตั้งต้น' : '';
    for (const { p, qty, cost } of clean)
      ins.run(nextId(db, 'MV', { width: 6 }), date, doc, label, actor.employeeName || actor.username, p.id, qty, note, project ? project.id : null, loc.id,
        actor.employeeId || null, supplier_id, cost, evidence, source, nowIso(), actor.userId);
    audit(db, actor, { purchase: 'รับเข้า (ซื้อ)', opening: 'ยอดตั้งต้น', return: 'คืนของจากหน้างาน' }[source], 'receipt', doc, clean.map(c => c.p.id + '×' + c.qty).join(', '));
    return doc;
  }));
}
export function listReceipts(db, { limit = 100 } = {}) {
  return db.prepare(`SELECT m.doc_no, MIN(m.date) AS date, m.source, MIN(l.name) AS location_name, MIN(s.name) AS supplier_name, MIN(m.site_label) AS site_label,
      COUNT(*) AS lines, MIN(m.responsible) AS responsible, SUM(COALESCE(m.unit_cost,0)*m.qty) AS cost_total, MIN(m.created_at) AS created_at
    FROM movements m JOIN locations l ON l.id=m.location_id LEFT JOIN suppliers s ON s.id=m.supplier_id
    WHERE m.type='รับเข้า' GROUP BY m.doc_no ORDER BY created_at DESC LIMIT ?`).all(Math.min(limit | 0 || 100, 500))
    .map(r => ({ ...r, cost_total: round2(r.cost_total) }));
}

/* ---------- requisitions ---------- */
const REQ_SQL = `SELECT q.*, p.name AS project_name, p.status AS project_status, c.name AS customer_name, l.name AS location_name,
    e.name AS requester_name, ua.username AS approved_by_name, ui.username AS issued_by_name, ur.username AS requester_username
  FROM requisitions q JOIN projects p ON p.id=q.project_id JOIN customers c ON c.id=p.customer_id JOIN locations l ON l.id=q.location_id
  LEFT JOIN employees e ON e.id=q.requester_id LEFT JOIN users ua ON ua.id=q.approved_by LEFT JOIN users ui ON ui.id=q.issued_by
  LEFT JOIN users ur ON ur.id=q.requester_user`;

export function getRequisition(db, id) {
  const r = db.prepare(REQ_SQL + ' WHERE q.id=?').get(id);
  if (!r) fail('ไม่พบใบเบิก ' + id, 404);
  r.lines = db.prepare(`SELECT l.seq, l.product_id, l.qty, l.issued, p.name AS product_name, p.unit FROM requisition_lines l JOIN products p ON p.id=l.product_id
      WHERE l.req_id=? ORDER BY l.seq`).all(id)
    .map(l => ({ ...l, at_location: balanceAt(db, l.product_id, r.location_id) }));
  return r;
}
export function listRequisitions(db, { status = '', mine = null, project = '', limit = 200 } = {}) {
  const where = [], args = [];
  if (status) { where.push('q.status=?'); args.push(status); }
  if (mine) { where.push('q.requester_user=?'); args.push(mine); }
  if (project) { where.push('q.project_id=?'); args.push(project); }
  return db.prepare(REQ_SQL + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY q.created_at DESC LIMIT ?').all(...args, Math.min(limit | 0 || 200, 1000))
    .map(r => ({ ...r, line_count: db.prepare('SELECT COUNT(*) AS n FROM requisition_lines WHERE req_id=?').get(r.id).n }));
}

export function createRequisition(db, actor, input) {
  const project_id = text(input.project_id, { required: true, max: 12, label: 'โครงการ' });
  const location_id = text(input.location_id, { required: true, max: 12, label: 'จุดเก็บที่จะเบิก' });
  const need_date = ymd(input.need_date, { label: 'วันที่ต้องใช้' }), note = text(input.note, { max: 300 });
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(project_id) || fail('ไม่พบโครงการ');
  if (project.status === 'ยกเลิก') fail('โครงการนี้ถูกยกเลิกแล้ว');
  db.prepare('SELECT 1 FROM locations WHERE id=? AND active=1').get(location_id) || fail('ไม่พบจุดเก็บ');
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length || lines.length > 50) fail('ต้องมีรายการ 1–50 บรรทัด');
  const seen = new Set();
  const clean = lines.map((l, i) => {
    const product_id = text(l.product_id, { required: true, max: 24, label: 'สินค้า (บรรทัด ' + (i + 1) + ')' });
    if (seen.has(product_id)) fail('สินค้า ' + product_id + ' ซ้ำในใบเบิก'); seen.add(product_id);
    const p = db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(product_id) || fail('ไม่พบสินค้า ' + product_id);
    return { p, qty: round3(num(l.qty, { min: 0, gt: true, max: 1e6, label: 'จำนวน ' + p.name + ' ' })) };
  });
  return tx(db, () => once(db, 'requisition', tok(input.token), () => {
    const id = nextId(db, 'RQ', { monthly: true });
    db.prepare(`INSERT INTO requisitions(id,project_id,location_id,requester_id,requester_user,status,need_date,note,created_at) VALUES (?,?,?,?,?,'รออนุมัติ',?,?,?)`)
      .run(id, project.id, location_id, actor.employeeId || null, actor.userId, need_date, note, nowIso());
    const ins = db.prepare('INSERT INTO requisition_lines(req_id,seq,product_id,qty) VALUES (?,?,?,?)');
    clean.forEach(({ p, qty }, i) => ins.run(id, i + 1, p.id, qty));
    audit(db, actor, 'ขอเบิก', 'requisition', id, project.id + ': ' + clean.map(c => c.p.id + '×' + c.qty).join(', '));
    return id;
  }));
}

export function approveRequisition(db, actor, id) {
  return tx(db, () => {
    const r = getRequisition(db, id);
    if (r.status !== 'รออนุมัติ') fail('ใบเบิกนี้ ' + r.status + ' แล้ว', 409);
    if (r.requester_user === actor.userId && actor.role !== 'owner') fail('อนุมัติใบเบิกของตัวเองไม่ได้ — ให้ผู้จัดการคนอื่นอนุมัติ', 403);
    db.prepare("UPDATE requisitions SET status='อนุมัติ', approved_by=?, approved_at=? WHERE id=?").run(actor.userId, nowIso(), id);
    audit(db, actor, 'อนุมัติใบเบิก', 'requisition', id);
    return getRequisition(db, id);
  });
}
export function rejectRequisition(db, actor, id, reason) {
  const why = text(reason, { required: true, max: 300, label: 'เหตุผลที่ไม่อนุมัติ' });
  return tx(db, () => {
    const r = getRequisition(db, id);
    if (r.status !== 'รออนุมัติ') fail('ใบเบิกนี้ ' + r.status + ' แล้ว', 409);
    db.prepare("UPDATE requisitions SET status='ไม่อนุมัติ', approved_by=?, approved_at=?, reason=? WHERE id=?").run(actor.userId, nowIso(), why, id);
    audit(db, actor, 'ไม่อนุมัติใบเบิก', 'requisition', id, why);
    return getRequisition(db, id);
  });
}
export function cancelRequisition(db, actor, id, reason) {
  const why = text(reason, { max: 300 });
  return tx(db, () => {
    const r = getRequisition(db, id);
    if (!['รออนุมัติ', 'อนุมัติ'].includes(r.status)) fail('ยกเลิกใบเบิกที่ ' + r.status + ' แล้วไม่ได้', 409);
    if (r.requester_user !== actor.userId && !actor.perms.has('req:approve')) fail('ยกเลิกได้เฉพาะผู้ขอเบิกหรือผู้อนุมัติ', 403);
    db.prepare("UPDATE requisitions SET status='ยกเลิก', reason=? WHERE id=?").run(why, id);
    audit(db, actor, 'ยกเลิกใบเบิก', 'requisition', id, why);
    return getRequisition(db, id);
  });
}

/** Hand the items over: writes เบิกออก lines (doc = requisition no., project, requester) and deducts stock at that location. */
export function issueRequisition(db, actor, id, input = {}) {
  return tx(db, () => {
    const r = getRequisition(db, id);
    if (r.status !== 'อนุมัติ') fail(r.status === 'รออนุมัติ' ? 'ใบเบิกยังไม่ได้รับอนุมัติ' : 'ใบเบิกนี้ ' + r.status + ' แล้ว', 409);
    const want = new Map((Array.isArray(input.lines) ? input.lines : []).map(l => [Number(l.seq), l.qty]));
    const plan = r.lines.map(l => {
      const qty = want.has(l.seq) ? round3(num(want.get(l.seq), { max: l.qty, label: 'จำนวนจ่าย ' + l.product_name + ' ' })) : l.qty;
      if (qty > l.qty + EPS) fail('จ่าย ' + l.product_name + ' เกินที่ขอเบิกไม่ได้');
      return { ...l, give: qty };
    });
    if (!plan.some(l => l.give > 0)) fail('ต้องจ่ายอย่างน้อย 1 รายการ');
    for (const l of plan) {
      const have = balanceAt(db, l.product_id, r.location_id);
      if (l.give > have + EPS) fail(`สต็อก ${l.product_name} ที่ ${r.location_name} ไม่พอ: มี ${have} ${l.unit} ต้องการ ${l.give} ${l.unit}`, 409);
    }
    const date = bkkDate(), now = nowIso();
    const ins = db.prepare(`INSERT INTO movements(id,date,doc_no,site_label,responsible,product_id,type,qty,note,project_id,location_id,employee_id,supplier_id,unit_cost,evidence,source,created_at,created_by)
      VALUES (?,?,?,?,?,?,'เบิกออก',?,?,?,?,?,NULL,NULL,'','issue',?,?)`);
    for (const l of plan) {
      db.prepare('UPDATE requisition_lines SET issued=? WHERE req_id=? AND seq=?').run(l.give, id, l.seq);
      if (l.give > 0) ins.run(nextId(db, 'MV', { width: 6 }), date, id, r.project_id + ' ' + r.project_name, r.requester_name || r.requester_username || '',
        l.product_id, l.give, r.note, r.project_id, r.location_id, r.requester_id, now, actor.userId);
    }
    db.prepare("UPDATE requisitions SET status='จ่ายแล้ว', issued_by=?, issued_at=? WHERE id=?").run(actor.userId, now, id);
    // the job has started once its materials leave the store
    if (r.project_status === 'รอติดตั้ง') db.prepare("UPDATE projects SET status='กำลังติดตั้ง' WHERE id=?").run(r.project_id);
    audit(db, actor, 'จ่ายของตามใบเบิก', 'requisition', id, plan.filter(l => l.give > 0).map(l => l.product_id + '×' + l.give).join(', '));
    return getRequisition(db, id);
  });
}
