// Customers (C-0001), projects (P-0001), survey requests from the website (SR-YYMM-0001), installed devices (I-0001)
// and the small master tables: team (E-0001), suppliers (V-0001), stores / technician vans (W-01), system categories.
import { tx, nextId, audit, PROJECT_STATUS, LEAD_STATUS, INSTALL_STATUS, EMP_STATUS, SERVICES } from '../db.js';
import { text, phone, email, link, ymd, oneOf, fail, nowIso, token } from '../util.js';
import { once } from '../db.js';

const like = q => '%' + String(q || '').slice(0, 60).replace(/[%_]/g, '') + '%';

/* ---------- customers ---------- */
export function listCustomers(db, { q = '' } = {}) {
  return db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM projects WHERE customer_id=c.id) AS project_count,
      (SELECT COALESCE(SUM(net),0) FROM quotes WHERE customer_id=c.id AND status='อนุมัติ') AS won_total FROM customers c
    ${q ? 'WHERE c.id LIKE :q OR c.name LIKE :q OR c.phone LIKE :q OR c.contact LIKE :q' : ''} ORDER BY c.id DESC LIMIT 1000`).all(q ? { q: like(q) } : {});
}
export function getCustomer(db, id) {
  const c = db.prepare('SELECT * FROM customers WHERE id=?').get(String(id)) || fail('ไม่พบลูกค้า', 404);
  c.projects = db.prepare('SELECT * FROM projects WHERE customer_id=? ORDER BY id DESC').all(c.id);
  return c;
}
export function saveCustomer(db, actor, b) {
  const row = { name: text(b.name, { required: true, max: 160, label: 'ชื่อบุคคล / นิติบุคคล' }), tax_id: text(b.tax_id, { max: 20, label: 'เลขผู้เสียภาษี' }),
    branch: text(b.branch, { max: 60, label: 'สาขา' }), contact: text(b.contact, { max: 100, label: 'ผู้ติดต่อ' }), phone: phone(b.phone, { required: false }),
    email: email(b.email), address: text(b.address, { max: 400, label: 'ที่อยู่ออกเอกสาร' }), note: text(b.note, { max: 500, label: 'หมายเหตุ' }) };
  if (row.tax_id && !/^\d{13}$/.test(row.tax_id.replace(/[\s-]/g, ''))) fail('เลขผู้เสียภาษีต้องมี 13 หลัก');
  return tx(db, () => {
    const id = text(b.id, { max: 12 });
    if (id) {
      db.prepare('SELECT 1 FROM customers WHERE id=?').get(id) || fail('ไม่พบลูกค้า', 404);
      db.prepare('UPDATE customers SET name=?,tax_id=?,branch=?,contact=?,phone=?,email=?,address=?,note=? WHERE id=?').run(...Object.values(row), id);
      audit(db, actor, 'แก้ไขลูกค้า', 'customer', id, row.name); return id;
    }
    return once(db, 'customer', token(b.token), () => {
      const nid = nextId(db, 'C');
      db.prepare('INSERT INTO customers(id,name,tax_id,branch,contact,phone,email,address,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(nid, ...Object.values(row), nowIso());
      audit(db, actor, 'เพิ่มลูกค้า', 'customer', nid, row.name); return nid;
    });
  });
}

/* ---------- projects (one job site = one เลขงาน) ---------- */
export function listProjects(db, { q = '', status = '', open = false } = {}) {
  const where = [], a = {};
  if (q) { where.push('(p.id LIKE :q OR p.name LIKE :q OR c.name LIKE :q OR p.address LIKE :q)'); a.q = like(q); }
  if (status) { where.push('p.status=:status'); a.status = status; }
  if (open) where.push("p.status NOT IN ('ส่งมอบ','ยกเลิก')");
  return db.prepare(`SELECT p.*, c.name AS customer_name, e.name AS owner_name, k.name AS system_name FROM projects p JOIN customers c ON c.id=p.customer_id
    LEFT JOIN employees e ON e.id=p.owner_id LEFT JOIN categories k ON k.code=p.system ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.id DESC LIMIT 1000`).all(a);
}
export function getProject(db, id) {
  const p = db.prepare(`SELECT p.*, c.name AS customer_name, c.phone AS customer_phone, e.name AS owner_name FROM projects p JOIN customers c ON c.id=p.customer_id
    LEFT JOIN employees e ON e.id=p.owner_id WHERE p.id=?`).get(String(id)) || fail('ไม่พบโครงการ', 404);
  p.requisitions = db.prepare('SELECT id,status,created_at,need_date FROM requisitions WHERE project_id=? ORDER BY created_at DESC').all(p.id);
  p.quotes = db.prepare('SELECT id,date,status,net FROM quotes WHERE project_id=? ORDER BY created_at DESC').all(p.id);
  p.installs = listInstalls(db, { project: p.id });
  p.materials = db.prepare(`SELECT m.product_id, pr.name AS product_name, pr.unit, SUM(CASE WHEN m.type='เบิกออก' THEN m.qty ELSE -m.qty END) AS qty
    FROM movements m JOIN products pr ON pr.id=m.product_id WHERE m.project_id=? GROUP BY m.product_id ORDER BY m.product_id`).all(p.id);
  return p;
}
export function saveProject(db, actor, b) {
  const customer_id = text(b.customer_id, { required: true, max: 12, label: 'ลูกค้า' });
  db.prepare('SELECT 1 FROM customers WHERE id=?').get(customer_id) || fail('ไม่พบลูกค้า');
  const row = { customer_id, name: text(b.name, { required: true, max: 160, label: 'ชื่อโครงการ' }), system: text(b.system, { max: 12 }) || null,
    address: text(b.address, { max: 400, label: 'ที่อยู่ติดตั้ง' }), map_link: link(b.map_link, { label: 'ลิงก์แผนที่' }), coordinator: text(b.coordinator, { max: 100, label: 'ผู้ประสานงาน' }),
    site_phone: phone(b.site_phone, { required: false, label: 'โทรศัพท์หน้างาน' }), owner_id: text(b.owner_id, { max: 12 }) || null,
    start_date: ymd(b.start_date, { label: 'วันเริ่ม' }), due_date: ymd(b.due_date, { label: 'กำหนดส่ง' }),
    status: oneOf(b.status || 'สำรวจ', PROJECT_STATUS, 'สถานะ'), doc_link: link(b.doc_link, { label: 'ลิงก์เอกสาร' }) };
  if (row.system && !db.prepare('SELECT 1 FROM categories WHERE code=?').get(row.system)) fail('ไม่พบหมวดระบบ');
  if (row.owner_id && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(row.owner_id)) fail('ไม่พบผู้ดูแล');
  if (row.start_date && row.due_date && row.due_date < row.start_date) fail('กำหนดส่งต้องไม่ก่อนวันเริ่ม');
  return tx(db, () => {
    const id = text(b.id, { max: 12 });
    if (id) {
      const was = db.prepare('SELECT * FROM projects WHERE id=?').get(id) || fail('ไม่พบโครงการ', 404);
      if (was.customer_id !== row.customer_id && db.prepare('SELECT 1 FROM quotes WHERE project_id=? UNION SELECT 1 FROM requisitions WHERE project_id=?').get(id, id))
        fail('เปลี่ยนลูกค้าของโครงการที่มีใบเสนอราคาหรือใบเบิกแล้วไม่ได้');
      db.prepare(`UPDATE projects SET customer_id=?,name=?,system=?,address=?,map_link=?,coordinator=?,site_phone=?,owner_id=?,start_date=?,due_date=?,status=?,doc_link=? WHERE id=?`)
        .run(...Object.values(row), id);
      audit(db, actor, 'แก้ไขโครงการ', 'project', id, was.status !== row.status ? `สถานะ ${was.status} → ${row.status}` : row.name); return id;
    }
    return once(db, 'project', token(b.token), () => {
      const nid = nextId(db, 'P');
      db.prepare(`INSERT INTO projects(id,customer_id,name,system,address,map_link,coordinator,site_phone,owner_id,start_date,due_date,status,doc_link,lead_id,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(nid, ...Object.values(row), text(b.lead_id, { max: 20 }), nowIso());
      audit(db, actor, 'เพิ่มโครงการ', 'project', nid, `${row.customer_id} ${row.name}`); return nid;
    });
  });
}

/* ---------- survey requests from the website ---------- */
export function createLead(db, b, { ipHash = '' } = {}) {
  const services = (Array.isArray(b.services) ? b.services : []).filter(s => SERVICES.includes(s));
  if (!services.length) fail('กรุณาเลือกบริการอย่างน้อย 1 อย่าง');
  if (b.consent !== true) fail('กรุณายินยอมให้ติดต่อกลับก่อนส่ง');
  const row = { name: text(b.name, { required: true, max: 100, label: 'ชื่อผู้ติดต่อ' }), phone: phone(b.phone), line_id: text(b.line_id, { max: 50, label: 'LINE ID' }),
    email: email(b.email), area: text(b.area, { required: true, max: 100, label: 'พื้นที่ (อำเภอ / จังหวัด)' }), address: text(b.address, { max: 400, label: 'ที่อยู่หน้างาน' }),
    services: [...new Set(services)].join(','), detail: text(b.detail, { max: 1500, label: 'รายละเอียด' }), preferred_date: ymd(b.preferred_date, { label: 'วันที่สะดวก' }) };
  return tx(db, () => {
    const id = nextId(db, 'SR', { monthly: true });
    db.prepare(`INSERT INTO leads(id,created_at,name,phone,line_id,email,area,address,services,detail,preferred_date,consent_at,status,ip_hash)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'ใหม่',?)`).run(id, nowIso(), ...Object.values(row), nowIso(), ipHash);
    audit(db, { public: true, ipHash }, 'ลูกค้าขอสำรวจหน้างาน', 'lead', id, row.services);
    return id;
  });
}
export function listLeads(db, { status = '' } = {}) {
  return db.prepare(`SELECT l.*, e.name AS assigned_name FROM leads l LEFT JOIN employees e ON e.id=l.assigned_to ${status ? 'WHERE l.status=?' : ''} ORDER BY l.created_at DESC LIMIT 500`)
    .all(...(status ? [status] : []));
}
export function updateLead(db, actor, id, b) {
  return tx(db, () => {
    const l = db.prepare('SELECT * FROM leads WHERE id=?').get(String(id)) || fail('ไม่พบคำขอ', 404);
    const status = b.status ? oneOf(b.status, LEAD_STATUS, 'สถานะ') : l.status;
    if (status === 'เป็นโครงการ' && !l.project_id) fail('ใช้ปุ่ม "สร้างลูกค้าและโครงการ" เพื่อเปลี่ยนเป็นโครงการ');
    const assigned = b.assigned_to === undefined ? l.assigned_to : (text(b.assigned_to, { max: 12 }) || null);
    if (assigned && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(assigned)) fail('ไม่พบผู้รับผิดชอบ');
    db.prepare('UPDATE leads SET status=?, assigned_to=?, note=? WHERE id=?').run(status, assigned, b.note === undefined ? l.note : text(b.note, { max: 1000, label: 'บันทึก' }), l.id);
    audit(db, actor, 'อัปเดตคำขอสำรวจ', 'lead', l.id, l.status !== status ? `${l.status} → ${status}` : 'บันทึก/ผู้รับผิดชอบ');
    return db.prepare('SELECT * FROM leads WHERE id=?').get(l.id);
  });
}
/** One click: survey request → customer (new or existing) + project in สำรวจ. */
export function convertLead(db, actor, id, b = {}) {
  return tx(db, () => {
    const l = db.prepare('SELECT * FROM leads WHERE id=?').get(String(id)) || fail('ไม่พบคำขอ', 404);
    if (l.project_id) fail('คำขอนี้เป็นโครงการแล้ว: ' + l.project_id, 409);
    const customerId = b.customer_id ? (db.prepare('SELECT id FROM customers WHERE id=?').get(String(b.customer_id)) || fail('ไม่พบลูกค้า')).id
      : saveCustomer(db, actor, { name: l.name, phone: l.phone, email: l.email, address: l.address, note: `จากคำขอสำรวจ ${l.id}` + (l.line_id ? ' · LINE ' + l.line_id : '') });
    const svc = { cabling: 'LAN', cctv: 'CCTV', wifi: 'NET', smart: 'SMART' }[l.services.split(',')[0]] || null;
    const projectId = saveProject(db, actor, { customer_id: customerId, name: text(b.project_name, { max: 160 }) || `${SERVICE_TH[l.services.split(',')[0]] || 'งานติดตั้ง'} · ${l.area}`,
      system: svc, address: l.address || l.area, coordinator: l.name, site_phone: l.phone, owner_id: l.assigned_to, status: 'สำรวจ', lead_id: l.id });
    db.prepare("UPDATE leads SET status='เป็นโครงการ', customer_id=?, project_id=? WHERE id=?").run(customerId, projectId, l.id);
    audit(db, actor, 'เปลี่ยนคำขอสำรวจเป็นโครงการ', 'lead', l.id, `${customerId} · ${projectId}`);
    return { customer_id: customerId, project_id: projectId };
  });
}
export const SERVICE_TH = { cabling: 'เดินสาย LAN/ไฟเบอร์', cctv: 'กล้องวงจรปิด CCTV', wifi: 'Wi-Fi / เราเตอร์', smart: 'Smart Systems' };

/* ---------- installed devices (S/N for warranty) ---------- */
export function listInstalls(db, { project = '', q = '' } = {}) {
  const where = [], a = {};
  if (project) { where.push('i.project_id=:project'); a.project = project; }
  if (q) { where.push('(i.serial LIKE :q OR i.id LIKE :q OR i.spot LIKE :q OR p.name LIKE :q)'); a.q = like(q); }
  return db.prepare(`SELECT i.*, p.name AS product_name, j.name AS project_name, e.name AS tech_name FROM installs i JOIN products p ON p.id=i.product_id
    JOIN projects j ON j.id=i.project_id LEFT JOIN employees e ON e.id=i.tech_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.id DESC LIMIT 1000`).all(a);
}
export function saveInstall(db, actor, b) {
  const row = { project_id: text(b.project_id, { required: true, max: 12, label: 'โครงการ' }), product_id: text(b.product_id, { required: true, max: 24, label: 'สินค้า' }),
    serial: text(b.serial, { max: 80, label: 'S/N' }), spot: text(b.spot, { max: 120, label: 'จุดติดตั้ง' }), install_date: ymd(b.install_date, { label: 'วันที่ติดตั้ง' }),
    tech_id: text(b.tech_id, { max: 12 }) || actor.employeeId || null, warranty_end: ymd(b.warranty_end, { label: 'สิ้นสุดประกัน' }),
    req_doc_no: text(b.req_doc_no, { max: 20, label: 'เลขเอกสารเบิก' }), status: oneOf(b.status || 'ติดตั้งแล้ว', INSTALL_STATUS, 'สถานะ'), link: link(b.link, { label: 'ลิงก์รูป / ผลทดสอบ' }) };
  db.prepare('SELECT 1 FROM projects WHERE id=?').get(row.project_id) || fail('ไม่พบโครงการ');
  db.prepare('SELECT 1 FROM products WHERE id=?').get(row.product_id) || fail('ไม่พบสินค้า');
  if (row.req_doc_no && !db.prepare('SELECT 1 FROM requisitions WHERE id=? AND project_id=?').get(row.req_doc_no, row.project_id)) fail('ไม่พบใบเบิกนี้ในโครงการ');
  return tx(db, () => {
    if (row.serial && db.prepare('SELECT id FROM installs WHERE serial=? AND product_id=? AND id<>? AND status<>\'ถอดคืน\'').get(row.serial, row.product_id, String(b.id || '')))
      fail('S/N นี้บันทึกติดตั้งไว้แล้ว');
    const id = text(b.id, { max: 12 });
    if (id) {
      db.prepare('SELECT 1 FROM installs WHERE id=?').get(id) || fail('ไม่พบรายการ', 404);
      db.prepare('UPDATE installs SET project_id=?,product_id=?,serial=?,spot=?,install_date=?,tech_id=?,warranty_end=?,req_doc_no=?,status=?,link=? WHERE id=?').run(...Object.values(row), id);
      audit(db, actor, 'แก้ไขอุปกรณ์ติดตั้ง', 'install', id, row.serial); return id;
    }
    const nid = nextId(db, 'I');
    db.prepare('INSERT INTO installs(id,project_id,product_id,serial,spot,install_date,tech_id,warranty_end,req_doc_no,status,link) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(nid, ...Object.values(row));
    audit(db, actor, 'บันทึกอุปกรณ์ติดตั้ง', 'install', nid, `${row.project_id} ${row.product_id} ${row.serial}`); return nid;
  });
}

/* ---------- master tables ---------- */
const MASTER = {
  employees: { prefix: 'E', label: 'พนักงาน', read: b => ({ name: text(b.name, { required: true, max: 100, label: 'ชื่อแสดงผล' }), duty: text(b.duty, { max: 100, label: 'หน้าที่' }),
    phone: phone(b.phone, { required: false, label: 'โทรศัพท์งาน' }), email: email(b.email), status: oneOf(b.status || 'ใช้งาน', EMP_STATUS, 'สถานะ') }) },
  suppliers: { prefix: 'V', label: 'ผู้จำหน่าย', read: b => ({ name: text(b.name, { required: true, max: 160, label: 'ชื่อผู้จำหน่าย' }), contact: text(b.contact, { max: 100, label: 'ผู้ติดต่อ' }),
    phone: text(b.phone, { max: 30, label: 'โทรศัพท์' }), email: email(b.email), tax_id: text(b.tax_id, { max: 20, label: 'เลขผู้เสียภาษี' }), address: text(b.address, { max: 400, label: 'ที่อยู่' }),
    payment_terms: text(b.payment_terms, { max: 100, label: 'เงื่อนไขชำระ' }), claim_channel: text(b.claim_channel, { max: 200, label: 'ช่องทางเคลม' }) }) },
  locations: { prefix: 'W', width: 2, label: 'จุดเก็บ', read: b => ({ name: text(b.name, { required: true, max: 100, label: 'ชื่อคลัง / รถช่าง' }), address: text(b.address, { max: 300, label: 'ที่ตั้ง' }),
    keeper_id: text(b.keeper_id, { max: 12 }) || null, note: text(b.note, { max: 300, label: 'หมายเหตุ' }), active: b.active === false || b.active === 0 ? 0 : 1 }) },
  categories: { label: 'หมวดระบบ', key: 'code', read: b => ({ name: text(b.name, { required: true, max: 80, label: 'ชื่อหมวด' }), examples: text(b.examples, { max: 200, label: 'ตัวอย่างอุปกรณ์' }) }) }
};
export const listMaster = (db, kind) => (MASTER[kind] || fail('ไม่พบประเภทข้อมูล', 404)) && db.prepare(`SELECT * FROM ${kind} ORDER BY ${MASTER[kind].key || 'id'}`).all();
export function saveMaster(db, actor, kind, b) {
  const m = MASTER[kind] || fail('ไม่พบประเภทข้อมูล', 404), key = m.key || 'id', row = m.read(b);
  if (kind === 'locations' && row.keeper_id && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(row.keeper_id)) fail('ไม่พบผู้ดูแล');
  return tx(db, () => {
    let id = text(b[key], { max: 12 });
    const cols = Object.keys(row);
    if (kind === 'categories') {
      id = id.toUpperCase();
      if (!/^[A-Z][A-Z0-9]{1,11}$/.test(id)) fail('รหัสหมวดใช้ A-Z 0-9 ขึ้นต้นด้วยตัวอักษร (2–12 ตัว)');
      if (!db.prepare('SELECT 1 FROM categories WHERE code=?').get(id)) {
        db.prepare('INSERT INTO categories(code,name,examples) VALUES (?,?,?)').run(id, row.name, row.examples);
        audit(db, actor, 'เพิ่มหมวดระบบ', kind, id, row.name); return id;
      }
    } else if (!id) {
      id = nextId(db, m.prefix, { width: m.width || 4 });
      db.prepare(`INSERT INTO ${kind}(id,${cols.join(',')}) VALUES (?,${cols.map(() => '?').join(',')})`).run(id, ...cols.map(c => row[c]));
      audit(db, actor, 'เพิ่ม' + m.label, kind, id, row.name); return id;
    }
    if (kind === 'employees' && row.status === 'พ้นสภาพ') db.prepare('UPDATE users SET active=0 WHERE employee_id=?').run(id); // a leaver cannot sign in
    const r = db.prepare(`UPDATE ${kind} SET ${cols.map(c => c + '=?').join(',')} WHERE ${key}=?`).run(...cols.map(c => row[c]), id);
    if (!r.changes) fail('ไม่พบ' + m.label, 404);
    audit(db, actor, 'แก้ไข' + m.label, kind, id, row.name); return id;
  });
}
