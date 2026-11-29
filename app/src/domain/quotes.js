// Quotations (ทะเบียนราคา + รายการราคา). Status flow from the sheet: ร่าง → ส่งแล้ว → อนุมัติ / ยกเลิก.
// Amount = ROUND(qty × price, 2); subtotal = Σ amounts; net = ROUND(subtotal × (1 + VAT), 2) — the same as the sheet formulas.
import { tx, nextId, once, getSettings, LINE_KIND, QUOTE_STATUS } from '../db.js';
import { text, num, round2, round3, bkkDate, addDays, nowIso, fail, ymd, link, token as tok, oneOf } from '../util.js';
import { audit } from './audit.js';

const QUOTE_SQL = `SELECT q.*, e.name AS author_name, u.username AS created_by_name, p.status AS project_status
  FROM quotes q LEFT JOIN employees e ON e.id=q.author_id LEFT JOIN users u ON u.id=q.created_by LEFT JOIN projects p ON p.id=q.project_id`;

export function totals(lines, vatRate) {
  const subtotal = round2(lines.reduce((a, l) => a + round2(l.qty * l.unit_price), 0));
  const net = round2(subtotal * (1 + vatRate));
  return { subtotal, vat: round2(net - subtotal), net };
}

export function getQuote(db, id, perms) {
  const q = db.prepare(QUOTE_SQL + ' WHERE q.id=?').get(id);
  if (!q) fail('ไม่พบใบเสนอราคา ' + id, 404);
  q.lines = db.prepare(`SELECT l.*, p.cost_ref FROM quote_lines l LEFT JOIN products p ON p.id=l.product_id WHERE l.quote_id=? ORDER BY l.seq`).all(id);
  q.vat = round2(q.net - q.subtotal);
  if (perms && perms.has('cost:view')) {
    // margin on equipment lines that point at a product (labour and services have no purchase cost here)
    const cost = round2(q.lines.reduce((a, l) => a + (l.product_id ? round2(l.qty * l.cost_ref) : 0), 0));
    q.cost_total = cost; q.margin = q.subtotal ? round2((q.subtotal - cost) / q.subtotal * 100) : 0;
  }
  for (const l of q.lines) delete l.cost_ref;
  return q;
}
export function listQuotes(db, { status = '', q = '', customer = '', project = '', limit = 300 } = {}) {
  const where = [], args = [];
  if (status) { where.push('q.status=?'); args.push(status); }
  if (customer) { where.push('q.customer_id=?'); args.push(customer); }
  if (project) { where.push('q.project_id=?'); args.push(project); }
  if (q) { where.push("(q.id LIKE ? OR q.customer_name LIKE ? OR q.project_name LIKE ?)"); const like = '%' + String(q).slice(0, 60) + '%'; args.push(like, like, like); }
  return db.prepare(QUOTE_SQL + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY q.created_at DESC LIMIT ?').all(...args, Math.min(limit | 0 || 300, 1000));
}

function names(db, customer_id, project_id) {
  const c = db.prepare('SELECT * FROM customers WHERE id=?').get(customer_id) || fail('ไม่พบลูกค้า ' + customer_id);
  let p = null;
  if (project_id) {
    p = db.prepare('SELECT * FROM projects WHERE id=?').get(project_id) || fail('ไม่พบโครงการ ' + project_id);
    if (p.customer_id !== c.id) fail('โครงการนี้เป็นของลูกค้ารายอื่น');
  }
  return { c, p };
}
function header(db, input, s) {
  const vat = input.vat_rate === undefined || input.vat_rate === '' ? Number(s.vat_rate) : num(input.vat_rate, { max: 0.2, label: 'อัตรา VAT' });
  return {
    customer_id: text(input.customer_id, { required: true, max: 12, label: 'ลูกค้า' }),
    project_id: text(input.project_id, { max: 12 }) || null,
    date: ymd(input.date) || bkkDate(),
    valid_until: ymd(input.valid_until, { label: 'วันยืนราคา' }),
    payment_terms: text(input.payment_terms ?? s.payment_terms, { max: 300, label: 'เงื่อนไขชำระ' }),
    vat_rate: round2(vat * 10000) / 10000,
    note: text(input.note, { max: 1000, label: 'หมายเหตุ' }),
    pdf_link: link(input.pdf_link, { label: 'ลิงก์ PDF' })
  };
}

export function createQuote(db, actor, input) {
  const s = getSettings(db), h = header(db, input, s);
  if (!h.valid_until) h.valid_until = addDays(h.date, Number(s.quote_valid_days) || 30);
  const { c, p } = names(db, h.customer_id, h.project_id);
  return tx(db, () => once(db, 'quote', tok(input.token), () => {
    const id = nextId(db, 'QT', { monthly: true }), now = nowIso();
    db.prepare(`INSERT INTO quotes(id,date,customer_name,project_name,status,subtotal,vat_rate,net,customer_id,project_id,valid_until,payment_terms,author_id,pdf_link,note,created_by,created_at,updated_at)
      VALUES (?,?,?,?,'ร่าง',0,?,0,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, h.date, c.name, p ? p.name : '', h.vat_rate, c.id, p ? p.id : null, h.valid_until, h.payment_terms, actor.employeeId || null, h.pdf_link, h.note, actor.userId, now, now);
    if (Array.isArray(input.lines) && input.lines.length) writeLines(db, id, input.lines, h.vat_rate);
    audit(db, actor, 'สร้างใบเสนอราคา', 'quote', id, c.name + (p ? ' / ' + p.name : ''));
    return id;
  }));
}

function cleanLines(db, lines) {
  if (!Array.isArray(lines)) fail('รายการไม่ถูกต้อง');
  if (lines.length > 200) fail('ใบเสนอราคามีได้ไม่เกิน 200 บรรทัด');
  return lines.map((l, i) => {
    const n = ' (บรรทัด ' + (i + 1) + ')';
    const product_id = text(l.product_id, { max: 24 }) || null;
    const p = product_id ? db.prepare('SELECT * FROM products WHERE id=?').get(product_id) || fail('ไม่พบสินค้า ' + product_id) : null;
    const description = text(l.description || (p && p.name), { required: true, max: 400, label: 'รายละเอียด' + n });
    const qty = round3(num(l.qty, { min: 0, gt: true, max: 1e7, label: 'จำนวน' + n }));
    const unit_price = round2(num(l.unit_price, { max: 1e9, label: 'ราคาต่อหน่วย' + n }));
    return { description, unit: text(l.unit || (p && p.unit), { max: 20, label: 'หน่วย' + n }), qty, unit_price, amount: round2(qty * unit_price),
      kind: oneOf(l.kind || (p ? 'อุปกรณ์' : 'ค่าแรง'), LINE_KIND, 'ประเภทรายการ' + n), product_id };
  });
}
function writeLines(db, id, lines, vatRate) {
  const clean = cleanLines(db, lines);
  db.prepare('DELETE FROM quote_lines WHERE quote_id=?').run(id);
  const ins = db.prepare('INSERT INTO quote_lines(quote_id,seq,description,unit,qty,unit_price,amount,kind,product_id) VALUES (?,?,?,?,?,?,?,?,?)');
  clean.forEach((l, i) => ins.run(id, i + 1, l.description, l.unit, l.qty, l.unit_price, l.amount, l.kind, l.product_id));
  const t = totals(clean, vatRate);
  db.prepare('UPDATE quotes SET subtotal=?, net=?, updated_at=? WHERE id=?').run(t.subtotal, t.net, nowIso(), id);
  return t;
}

/** Edit header + lines — only while the quote is a draft (ร่าง). */
export function updateQuote(db, actor, id, input) {
  const s = getSettings(db);
  return tx(db, () => {
    const q = db.prepare('SELECT * FROM quotes WHERE id=?').get(id) || fail('ไม่พบใบเสนอราคา ' + id, 404);
    if (q.status !== 'ร่าง') fail('แก้ไขได้เฉพาะใบเสนอราคาที่เป็นร่าง — กด "กลับเป็นร่าง" ก่อน', 409);
    const h = header(db, { ...q, ...input, customer_id: input.customer_id ?? q.customer_id, project_id: input.project_id === undefined ? q.project_id : input.project_id }, s);
    if (!h.valid_until) h.valid_until = q.valid_until;
    const { c, p } = names(db, h.customer_id, h.project_id);
    db.prepare(`UPDATE quotes SET date=?, customer_name=?, project_name=?, vat_rate=?, customer_id=?, project_id=?, valid_until=?, payment_terms=?, note=?, pdf_link=?, updated_at=? WHERE id=?`)
      .run(h.date, c.name, p ? p.name : '', h.vat_rate, c.id, p ? p.id : null, h.valid_until, h.payment_terms, h.note, h.pdf_link, nowIso(), id);
    if (Array.isArray(input.lines)) writeLines(db, id, input.lines, h.vat_rate);
    else writeLines(db, id, db.prepare('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY seq').all(id), h.vat_rate);
    audit(db, actor, 'แก้ใบเสนอราคา', 'quote', id);
    return getQuote(db, id, actor.perms);
  });
}

const FLOW = { 'ร่าง': ['ส่งแล้ว', 'ยกเลิก'], 'ส่งแล้ว': ['อนุมัติ', 'ยกเลิก', 'ร่าง'], 'อนุมัติ': [], 'ยกเลิก': [] };
/** ส่งแล้ว = waiting for the customer; อนุมัติ = customer accepted (the project moves to รอติดตั้ง). */
export function setQuoteStatus(db, actor, id, status) {
  oneOf(status, QUOTE_STATUS, 'สถานะ');
  return tx(db, () => {
    const q = db.prepare('SELECT * FROM quotes WHERE id=?').get(id) || fail('ไม่พบใบเสนอราคา ' + id, 404);
    if (q.status === status) return getQuote(db, id, actor.perms);
    if (!FLOW[q.status].includes(status)) fail('เปลี่ยนจาก ' + q.status + ' เป็น ' + status + ' ไม่ได้', 409);
    if (status === 'ส่งแล้ว' && !db.prepare('SELECT 1 FROM quote_lines WHERE quote_id=?').get(id)) fail('ใบเสนอราคายังไม่มีรายการ');
    const now = nowIso();
    if (status === 'ส่งแล้ว') {
      // names on the document are frozen as they are on the day it is sent
      const { c, p } = names(db, q.customer_id, q.project_id);
      db.prepare("UPDATE quotes SET status='ส่งแล้ว', sent_at=?, customer_name=?, project_name=?, updated_at=? WHERE id=?").run(now, c.name, p ? p.name : '', now, id);
      if (p && p.status === 'สำรวจ') db.prepare("UPDATE projects SET status='เสนอราคา' WHERE id=?").run(p.id);
    } else if (status === 'อนุมัติ') {
      db.prepare("UPDATE quotes SET status='อนุมัติ', decided_at=?, updated_at=? WHERE id=?").run(now, now, id);
      if (q.project_id) db.prepare("UPDATE projects SET status='รอติดตั้ง' WHERE id=? AND status IN ('สำรวจ','เสนอราคา')").run(q.project_id);
    } else if (status === 'ยกเลิก') db.prepare("UPDATE quotes SET status='ยกเลิก', decided_at=?, updated_at=? WHERE id=?").run(now, now, id);
    else db.prepare("UPDATE quotes SET status='ร่าง', updated_at=? WHERE id=?").run(now, id);
    audit(db, actor, 'ใบเสนอราคา → ' + status, 'quote', id);
    return getQuote(db, id, actor.perms);
  });
}

/** A new draft with the same customer, project and lines (for a revised offer). */
export function copyQuote(db, actor, id) {
  const q = getQuote(db, id, null);
  const nid = createQuote(db, actor, { customer_id: q.customer_id, project_id: q.project_id, vat_rate: q.vat_rate, payment_terms: q.payment_terms, note: q.note,
    lines: q.lines.map(l => ({ description: l.description, unit: l.unit, qty: l.qty, unit_price: l.unit_price, kind: l.kind, product_id: l.product_id })) }).id;
  audit(db, actor, 'คัดลอกใบเสนอราคา', 'quote', nid, 'จาก ' + id);
  return nid;
}
