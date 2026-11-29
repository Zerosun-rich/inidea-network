// ลูกค้า · โครงการ · ผู้จำหน่าย · ทีมงาน · จุดเก็บ — ids as in the company sheet (C-0001, P-0001, V-0001, E-0001, W-01).
import { tx, nextId, PROJECT_STATUS, LEVELS } from '../db.js';
import { text, fail, ymd, link, phone, email, nowIso, oneOf } from '../util.js';
import { audit } from './audit.js';

export function listCustomers(db, { q = '' } = {}) {
  const like = '%' + String(q).slice(0, 60) + '%';
  return db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM projects p WHERE p.customer_id=c.id) AS projects FROM customers c
    ${q ? 'WHERE c.id LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR c.contact LIKE ?' : ''} ORDER BY c.id DESC LIMIT 1000`).all(...(q ? [like, like, like, like] : []));
}
export function saveCustomer(db, actor, input) {
  const id = text(input.id, { max: 12 });
  const r = {
    name: text(input.name, { required: true, max: 160, label: 'ชื่อบุคคล / นิติบุคคล' }), tax_id: text(input.tax_id, { max: 20, label: 'เลขผู้เสียภาษี' }),
    branch: text(input.branch, { max: 40 }), contact: text(input.contact, { max: 80 }), phone: phone(input.phone, { required: false }),
    email: email(input.email), address: text(input.address, { max: 400, label: 'ที่อยู่ออกเอกสาร' }), note: text(input.note, { max: 500 })
  };
  if (r.tax_id && !/^\d{13}$/.test(r.tax_id.replace(/[\s-]/g, ''))) fail('เลขผู้เสียภาษีต้องมี 13 หลัก');
  r.tax_id = r.tax_id.replace(/[\s-]/g, '');
  return tx(db, () => {
    if (id) {
      if (!db.prepare('SELECT 1 FROM customers WHERE id=?').get(id)) fail('ไม่พบลูกค้า', 404);
      db.prepare('UPDATE customers SET name=?,tax_id=?,branch=?,contact=?,phone=?,email=?,address=?,note=? WHERE id=?')
        .run(r.name, r.tax_id, r.branch, r.contact, r.phone, r.email, r.address, r.note, id);
      audit(db, actor, 'แก้ลูกค้า', 'customer', id, r.name);
      return id;
    }
    const nid = nextId(db, 'C');
    db.prepare('INSERT INTO customers(id,name,tax_id,branch,contact,phone,email,address,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(nid, r.name, r.tax_id, r.branch, r.contact, r.phone, r.email, r.address, r.note, nowIso());
    audit(db, actor, 'เพิ่มลูกค้า', 'customer', nid, r.name);
    return nid;
  });
}

const PROJECT_SQL = `SELECT p.*, c.name AS customer_name, e.name AS owner_name, k.name AS system_name FROM projects p JOIN customers c ON c.id=p.customer_id
  LEFT JOIN employees e ON e.id=p.owner_id LEFT JOIN categories k ON k.code=p.system`;
export function listProjects(db, { q = '', status = '', customer = '' } = {}) {
  const where = [], args = [];
  if (status) { where.push('p.status=?'); args.push(status); }
  if (customer) { where.push('p.customer_id=?'); args.push(customer); }
  if (q) { where.push('(p.id LIKE ? OR p.name LIKE ? OR c.name LIKE ? OR p.address LIKE ?)'); const like = '%' + String(q).slice(0, 60) + '%'; args.push(like, like, like, like); }
  return db.prepare(PROJECT_SQL + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY p.id DESC LIMIT 1000').all(...args);
}
export function getProject(db, id) {
  const p = db.prepare(PROJECT_SQL + ' WHERE p.id=?').get(id);
  if (!p) fail('ไม่พบโครงการ ' + id, 404);
  return p;
}
export function saveProject(db, actor, input) {
  const id = text(input.id, { max: 12 });
  const r = {
    customer_id: text(input.customer_id, { required: true, max: 12, label: 'ลูกค้า' }), name: text(input.name, { required: true, max: 160, label: 'ชื่อโครงการ' }),
    system: text(input.system, { max: 12 }) || null, address: text(input.address, { max: 400, label: 'ที่อยู่ติดตั้ง' }), map_link: link(input.map_link, { label: 'ลิงก์แผนที่' }),
    coordinator: text(input.coordinator, { max: 80 }), site_phone: phone(input.site_phone, { required: false, label: 'โทรศัพท์หน้างาน' }),
    owner_id: text(input.owner_id, { max: 12 }) || null, start_date: ymd(input.start_date, { label: 'วันเริ่ม' }), due_date: ymd(input.due_date, { label: 'กำหนดส่ง' }),
    status: oneOf(input.status || 'สำรวจ', PROJECT_STATUS, 'สถานะโครงการ'), doc_link: link(input.doc_link, { label: 'ลิงก์เอกสาร' })
  };
  if (!db.prepare('SELECT 1 FROM customers WHERE id=?').get(r.customer_id)) fail('ไม่พบลูกค้า');
  if (r.system && !db.prepare('SELECT 1 FROM categories WHERE code=?').get(r.system)) fail('ไม่พบหมวดระบบ');
  if (r.owner_id && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(r.owner_id)) fail('ไม่พบผู้ดูแล');
  if (r.start_date && r.due_date && r.due_date < r.start_date) fail('กำหนดส่งต้องไม่ก่อนวันเริ่ม');
  return tx(db, () => {
    if (id) {
      const was = db.prepare('SELECT * FROM projects WHERE id=?').get(id) || fail('ไม่พบโครงการ', 404);
      if (was.customer_id !== r.customer_id && db.prepare('SELECT 1 FROM quotes WHERE project_id=? AND status IN (\'ส่งแล้ว\',\'อนุมัติ\')').get(id)) fail('โครงการนี้มีใบเสนอราคาที่ส่งแล้ว เปลี่ยนลูกค้าไม่ได้');
      db.prepare(`UPDATE projects SET customer_id=?,name=?,system=?,address=?,map_link=?,coordinator=?,site_phone=?,owner_id=?,start_date=?,due_date=?,status=?,doc_link=? WHERE id=?`)
        .run(r.customer_id, r.name, r.system, r.address, r.map_link, r.coordinator, r.site_phone, r.owner_id, r.start_date, r.due_date, r.status, r.doc_link, id);
      audit(db, actor, 'แก้โครงการ', 'project', id, r.name + (was.status !== r.status ? ' · ' + was.status + ' → ' + r.status : ''));
      return id;
    }
    const nid = nextId(db, 'P');
    db.prepare(`INSERT INTO projects(id,customer_id,name,system,address,map_link,coordinator,site_phone,owner_id,start_date,due_date,status,doc_link,lead_id,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(nid, r.customer_id, r.name, r.system, r.address, r.map_link, r.coordinator, r.site_phone, r.owner_id, r.start_date, r.due_date, r.status, r.doc_link, text(input.lead_id, { max: 20 }), nowIso());
    audit(db, actor, 'เพิ่มโครงการ', 'project', nid, r.name);
    return nid;
  });
}

export const listSuppliers = db => db.prepare('SELECT * FROM suppliers ORDER BY id').all();
export function saveSupplier(db, actor, input) {
  const id = text(input.id, { max: 12 });
  const r = ['name', 'contact', 'phone', 'email', 'tax_id', 'address', 'payment_terms', 'claim_channel'].reduce((o, k) => (o[k] = text(input[k], { max: k === 'address' ? 400 : 160, required: k === 'name', label: k === 'name' ? 'ชื่อผู้จำหน่าย' : k }), o), {});
  if (r.email) r.email = email(r.email);
  return tx(db, () => {
    if (id) {
      if (!db.prepare('SELECT 1 FROM suppliers WHERE id=?').get(id)) fail('ไม่พบผู้จำหน่าย', 404);
      db.prepare('UPDATE suppliers SET name=?,contact=?,phone=?,email=?,tax_id=?,address=?,payment_terms=?,claim_channel=? WHERE id=?').run(...Object.values(r), id);
      audit(db, actor, 'แก้ผู้จำหน่าย', 'supplier', id, r.name); return id;
    }
    const nid = nextId(db, 'V');
    db.prepare('INSERT INTO suppliers(id,name,contact,phone,email,tax_id,address,payment_terms,claim_channel) VALUES (?,?,?,?,?,?,?,?,?)').run(nid, ...Object.values(r));
    audit(db, actor, 'เพิ่มผู้จำหน่าย', 'supplier', nid, r.name); return nid;
  });
}

export const listEmployees = db => db.prepare(`SELECT e.*, l.name AS lead_name, u.username, u.role, u.active AS user_active FROM employees e
  LEFT JOIN employees l ON l.id=e.lead_id LEFT JOIN users u ON u.employee_id=e.id ORDER BY e.id`).all();
/**
 * Team structure: level หัวหน้า / ลูกน้อง; a ลูกน้อง may name one active หัวหน้า (lead_id). A หัวหน้า who still has
 * ลูกทีม cannot step down or leave until the ลูกทีม are moved (no one is left pointing at a head who is not one).
 */
export function saveEmployee(db, actor, input) {
  const id = text(input.id, { max: 12 });
  const r = { name: text(input.name, { required: true, max: 80, label: 'ชื่อแสดงผล' }), duty: text(input.duty, { max: 60, label: 'หน้าที่' }),
    phone: phone(input.phone, { required: false, label: 'โทรศัพท์งาน' }), email: email(input.email), status: oneOf(input.status || 'ใช้งาน', ['ใช้งาน', 'พ้นสภาพ'], 'สถานะ') };
  return tx(db, () => {
    const cur = id ? db.prepare('SELECT * FROM employees WHERE id=?').get(id) || fail('ไม่พบพนักงาน', 404) : null;
    const level = input.level === undefined ? (cur ? cur.level : '') : oneOf(input.level || '', ['', ...LEVELS], 'ระดับ');
    let lead = input.lead_id === undefined ? (cur ? cur.lead_id || '' : '') : text(input.lead_id, { max: 12 });
    if (level === 'หัวหน้า') lead = '';
    if (lead) {
      const l = db.prepare('SELECT * FROM employees WHERE id=?').get(lead);
      if (!l || l.status !== 'ใช้งาน' || l.level !== 'หัวหน้า') fail('หัวหน้าที่เลือกต้องเป็นพนักงานระดับ "หัวหน้า" ที่ยังทำงานอยู่');
      if (lead === id) fail('เป็นหัวหน้าของตัวเองไม่ได้');
    }
    if (cur && cur.level === 'หัวหน้า' && (level !== 'หัวหน้า' || r.status !== 'ใช้งาน')) {
      const n = db.prepare("SELECT COUNT(*) AS n FROM employees WHERE lead_id=? AND status='ใช้งาน'").get(id).n;
      if (n) fail(cur.name + ' ยังเป็นหัวหน้าของลูกทีม ' + n + ' คน — ย้ายลูกทีมไปหัวหน้าคนอื่น (หรือเลือก "ไม่มีหัวหน้า") ก่อน', 409);
    }
    const team = (level ? ' · ' + level : '') + (lead ? ' · หัวหน้า ' + lead : '');
    if (cur) {
      db.prepare('UPDATE employees SET name=?,duty=?,phone=?,email=?,status=?,level=?,lead_id=? WHERE id=?').run(r.name, r.duty, r.phone, r.email, r.status, level, lead || null, id);
      if (r.status === 'พ้นสภาพ') db.prepare('UPDATE users SET active=0 WHERE employee_id=?').run(id); // a person who left cannot sign in
      audit(db, actor, 'แก้ทีมงาน', 'employee', id, r.name + ' · ' + r.status + team); return id;
    }
    const nid = nextId(db, 'E');
    db.prepare('INSERT INTO employees(id,name,duty,phone,email,status,level,lead_id) VALUES (?,?,?,?,?,?,?,?)').run(nid, r.name, r.duty, r.phone, r.email, r.status, level, lead || null);
    audit(db, actor, 'เพิ่มทีมงาน', 'employee', nid, r.name + team); return nid;
  });
}

export const listLocations = db => db.prepare('SELECT l.*, e.name AS keeper_name FROM locations l LEFT JOIN employees e ON e.id=l.keeper_id ORDER BY l.id').all();
export function saveLocation(db, actor, input) {
  const id = text(input.id, { max: 12 });
  const r = { name: text(input.name, { required: true, max: 80, label: 'ชื่อคลัง / รถช่าง' }), address: text(input.address, { max: 300 }),
    keeper_id: text(input.keeper_id, { max: 12 }) || null, note: text(input.note, { max: 300 }), active: input.active === false || input.active === 0 ? 0 : 1 };
  if (r.keeper_id && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(r.keeper_id)) fail('ไม่พบผู้ดูแล');
  return tx(db, () => {
    if (id) {
      if (!db.prepare('SELECT 1 FROM locations WHERE id=?').get(id)) fail('ไม่พบจุดเก็บ', 404);
      db.prepare('UPDATE locations SET name=?,address=?,keeper_id=?,note=?,active=? WHERE id=?').run(r.name, r.address, r.keeper_id, r.note, r.active, id);
      audit(db, actor, 'แก้จุดเก็บ', 'location', id, r.name); return id;
    }
    const nid = nextId(db, 'W', { width: 2 });
    db.prepare('INSERT INTO locations(id,name,address,keeper_id,note,active) VALUES (?,?,?,?,?,?)').run(nid, r.name, r.address, r.keeper_id, r.note, r.active);
    audit(db, actor, 'เพิ่มจุดเก็บ', 'location', nid, r.name); return nid;
  });
}
