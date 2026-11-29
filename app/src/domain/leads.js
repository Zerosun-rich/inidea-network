// คำขอสำรวจหน้างาน from the public site → a customer + a project (status สำรวจ) when the team takes it on.
import { tx, nextId, once, LEAD_STATUS, SERVICES } from '../db.js';
import { text, phone, email, ymd, fail, nowIso, bkkDate, oneOf, token as tok } from '../util.js';
import { audit } from './audit.js';
import { saveCustomer, saveProject } from './crm.js';

export const SERVICE_CATEGORY = { cabling: 'LAN', cctv: 'CCTV', wifi: 'NET', smart: 'SMART' };
export const SERVICE_LABEL = { cabling: 'เดินสาย LAN/ไฟเบอร์', cctv: 'CCTV', wifi: 'Wi‑Fi/เราเตอร์', smart: 'Smart Systems' };

/** Public form. Only what is needed to call back; the caller gets the request number, nothing else. */
export function createLead(db, input, { ipHash = '' } = {}) {
  const services = Array.isArray(input.services) ? [...new Set(input.services.map(String))] : [];
  if (!services.length) fail('เลือกบริการที่สนใจอย่างน้อย 1 อย่าง');
  services.forEach(s => oneOf(s, SERVICES, 'บริการ'));
  if (input.consent !== true) fail('กรุณายินยอมให้ติดต่อกลับเพื่อสำรวจหน้างาน');
  const r = {
    name: text(input.name, { required: true, max: 80, label: 'ชื่อผู้ติดต่อ' }), phone: phone(input.phone),
    line_id: text(input.line_id, { max: 40, label: 'LINE ID' }), email: email(input.email),
    area: text(input.area, { required: true, max: 120, label: 'พื้นที่ / อำเภอ' }), address: text(input.address, { max: 300, label: 'ที่อยู่หน้างาน' }),
    detail: text(input.detail, { max: 1000, label: 'รายละเอียด' }), preferred_date: ymd(input.preferred_date, { label: 'วันที่สะดวก' })
  };
  if (r.preferred_date && r.preferred_date < bkkDate()) fail('วันที่สะดวกต้องเป็นวันนี้หรือหลังจากนี้');
  return tx(db, () => once(db, 'lead', tok(input.token), () => {
    const id = nextId(db, 'SR', { monthly: true });
    db.prepare(`INSERT INTO leads(id,created_at,name,phone,line_id,email,area,address,services,detail,preferred_date,consent_at,status,ip_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'ใหม่',?)`)
      .run(id, nowIso(), r.name, r.phone, r.line_id, r.email, r.area, r.address, JSON.stringify(services), r.detail, r.preferred_date, nowIso(), ipHash);
    audit(db, { public: true }, 'คำขอสำรวจใหม่', 'lead', id, services.join(','));
    return id;
  })).id;
}

const LEAD_SQL = `SELECT l.*, e.name AS assigned_name FROM leads l LEFT JOIN employees e ON e.id=l.assigned_to`;
const parse = r => r && ({ ...r, services: JSON.parse(r.services || '[]') });
export function listLeads(db, { status = '' } = {}) {
  return db.prepare(LEAD_SQL + (status ? ' WHERE l.status=?' : '') + ' ORDER BY l.created_at DESC LIMIT 500').all(...(status ? [status] : [])).map(parse);
}
export function getLead(db, id) { return parse(db.prepare(LEAD_SQL + ' WHERE l.id=?').get(id)) || fail('ไม่พบคำขอ ' + id, 404); }

export function updateLead(db, actor, id, input) {
  return tx(db, () => {
    const l = getLead(db, id);
    const status = input.status ? oneOf(input.status, LEAD_STATUS, 'สถานะ') : l.status;
    if (status === 'เป็นโครงการ' && !l.project_id) fail('ใช้ปุ่ม "สร้างโครงการ" เพื่อเปลี่ยนเป็นโครงการ');
    const assigned = input.assigned_to === undefined ? l.assigned_to : (text(input.assigned_to, { max: 12 }) || null);
    if (assigned && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(assigned)) fail('ไม่พบพนักงาน');
    const note = input.note === undefined ? l.note : text(input.note, { max: 1000 });
    db.prepare('UPDATE leads SET status=?, assigned_to=?, note=? WHERE id=?').run(status, assigned, note, id);
    audit(db, actor, 'อัปเดตคำขอสำรวจ', 'lead', id, l.status !== status ? l.status + ' → ' + status : '');
    return getLead(db, id);
  });
}

/** Take the request on: new customer (or an existing one) + project in status สำรวจ, linked back to the request. */
export function convertLead(db, actor, id, input = {}) {
  return tx(db, () => {
    const l = getLead(db, id);
    if (l.project_id) fail('คำขอนี้เป็นโครงการ ' + l.project_id + ' แล้ว', 409);
    const customer_id = text(input.customer_id, { max: 12 }) ||
      saveCustomer(db, actor, { name: input.customer_name || l.name, contact: l.name, phone: l.phone, email: l.email, address: l.address, note: 'จากคำขอสำรวจ ' + l.id });
    const services = l.services.map(s => SERVICE_LABEL[s] || s).join(' + ');
    const project_id = saveProject(db, actor, {
      customer_id, name: text(input.project_name, { max: 160 }) || (services + ' — ' + l.area), system: SERVICE_CATEGORY[l.services[0]] || null,
      address: l.address || l.area, coordinator: l.name, site_phone: l.phone, owner_id: l.assigned_to || actor.employeeId || null,
      start_date: l.preferred_date || '', status: 'สำรวจ', lead_id: l.id
    });
    db.prepare("UPDATE leads SET status='เป็นโครงการ', customer_id=?, project_id=? WHERE id=?").run(customer_id, project_id, id);
    audit(db, actor, 'คำขอสำรวจ → โครงการ', 'lead', id, project_id);
    return { customer_id, project_id };
  });
}
