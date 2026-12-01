// อุปกรณ์ติดตั้ง: what was installed where — serial number (S/N), spot, technician, warranty end — so a customer's call
// about a broken camera is answered from the S/N in seconds. Same tab as the company sheet (อุปกรณ์ติดตั้ง, ids INS-00001);
// same rules as ../gas/src/Installs.gs — change both together.
import { tx, nextId, INSTALL_STATUS } from '../db.js';
import { text, fail, ymd, link, oneOf, bkkDate, addDays, num } from '../util.js';
import { audit } from './audit.js';

export const SOON_DAYS = 30;
/** yyyy-mm-dd + n months; the 31st becomes the last day of a shorter month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(d, n) {
  const [y, m, day] = d.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(day, last))).toISOString().slice(0, 10);
}
/** ในประกัน / ใกล้หมดประกัน (≤ 30 days) / หมดประกัน / '' (no end date) and the days left. */
export function warrantyOf(end, today = bkkDate()) {
  if (!end) return { warranty: '', days_left: null };
  const days = Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400_000);
  return { warranty: days < 0 ? 'หมดประกัน' : days <= SOON_DAYS ? 'ใกล้หมดประกัน' : 'ในประกัน', days_left: days };
}
const norm = s => String(s || '').trim().toLowerCase();

const SQL = `SELECT i.*, p.name AS product_name, p.brand, p.model, j.name AS project_name, j.customer_id, c.name AS customer_name, c.phone AS customer_phone,
    e.name AS tech_name FROM installs i JOIN products p ON p.id=i.product_id JOIN projects j ON j.id=i.project_id JOIN customers c ON c.id=j.customer_id
    LEFT JOIN employees e ON e.id=i.tech_id`;
const out = (r, today) => ({ ...r, ...warrantyOf(r.warranty_end, today) });

export function listInstalls(db, { q = '', project = '', product = '', status = '', warranty = '' } = {}) {
  const today = bkkDate(), needle = norm(q);
  return db.prepare(SQL + ' ORDER BY i.id DESC LIMIT 5000').all().map(r => out(r, today))
    .filter(r => (!project || r.project_id === project) && (!product || r.product_id === product) && (!status || r.status === status) && (!warranty || r.warranty === warranty))
    .filter(r => !needle || [r.id, r.serial, r.product_id, r.product_name, r.brand, r.model, r.project_id, r.project_name, r.customer_name, r.spot].join(' ').toLowerCase().includes(needle));
}
export function getInstall(db, id) {
  const r = db.prepare(SQL + ' WHERE i.id=?').get(id) || fail('ไม่พบอุปกรณ์ ' + id, 404);
  return out(r);
}

/** The fields both "add" and "edit" share, checked against the database. */
function clean(db, input, cur) {
  const project_id = text(input.project_id, { required: true, max: 12, label: 'โครงการ' });
  const product_id = text(input.product_id, { required: true, max: 24, label: 'สินค้า' });
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(project_id) || fail('ไม่พบโครงการ');
  if (project.status === 'ยกเลิก' && (!cur || cur.project_id !== project_id)) fail('โครงการนี้ถูกยกเลิกแล้ว');
  db.prepare('SELECT 1 FROM products WHERE id=?').get(product_id) || fail('ไม่พบสินค้า ' + product_id);
  const install_date = ymd(input.install_date, { label: 'วันที่ติดตั้ง' }) || (cur ? cur.install_date : bkkDate());
  if (install_date > bkkDate()) fail('วันที่ติดตั้งต้องไม่เกินวันนี้');
  let warranty_end = ymd(input.warranty_end, { label: 'วันสิ้นสุดประกัน' });
  const months = input.warranty_months === '' || input.warranty_months == null ? null : num(input.warranty_months, { max: 120, label: 'จำนวนเดือนประกัน ' });
  if (months != null && !warranty_end) warranty_end = months ? addMonths(install_date, Math.round(months)) : '';
  if (warranty_end && install_date && warranty_end < install_date) fail('วันสิ้นสุดประกันต้องไม่ก่อนวันที่ติดตั้ง');
  const tech_id = text(input.tech_id, { max: 12 }) || null;
  if (tech_id && !db.prepare('SELECT 1 FROM employees WHERE id=?').get(tech_id)) fail('ไม่พบช่าง');
  const req_doc_no = text(input.req_doc_no, { max: 20, label: 'เลขเอกสารเบิก' }).toUpperCase();
  if (req_doc_no) {
    const r = db.prepare('SELECT project_id FROM requisitions WHERE id=?').get(req_doc_no) || fail('ไม่พบใบเบิก ' + req_doc_no);
    if (r.project_id !== project_id) fail('ใบเบิก ' + req_doc_no + ' เป็นของโครงการ ' + r.project_id + ' ไม่ใช่ ' + project_id);
  }
  return {
    project_id, product_id, install_date, warranty_end, tech_id, req_doc_no,
    spot: text(input.spot, { max: 120, label: 'จุดติดตั้ง' }),
    status: oneOf(input.status || (cur ? cur.status : 'ติดตั้งแล้ว'), INSTALL_STATUS, 'สถานะอุปกรณ์'),
    link: link(input.link, { label: 'ลิงก์รูป / ผลทดสอบ' })
  };
}
/** A serial number is one device: the same product + S/N may not be on the books twice (unless the old one was taken back). */
function serialTaken(db, productId, serial, exceptId) {
  if (!serial) return null;
  return db.prepare("SELECT id, project_id FROM installs WHERE product_id=? AND lower(serial)=? AND status<>'ถอดคืน' AND id<>?").get(productId, norm(serial), exceptId || '') || null;
}
const serialList = v => (Array.isArray(v) ? v : String(v || '').split(/[\n,]+/)).map(s => text(s, { max: 80, label: 'S/N' })).filter(Boolean);

/** Add one row per serial number (1–100). Without serial numbers: `count` rows (1–100) without S/N. */
export function addInstalls(db, actor, input) {
  const base = clean(db, { tech_id: actor.employeeId || '', ...input });
  const serials = serialList(input.serials);
  const count = serials.length || Math.round(num(input.count ?? 1, { min: 1, max: 100, label: 'จำนวนเครื่อง ' }));
  if (serials.length > 100) fail('บันทึกได้ครั้งละไม่เกิน 100 เครื่อง');
  const seen = new Set();
  for (const s of serials) { if (seen.has(norm(s))) fail('S/N ' + s + ' ซ้ำในรายการ'); seen.add(norm(s)); }
  return tx(db, () => {
    for (const s of serials) { const t = serialTaken(db, base.product_id, s); if (t) fail('S/N ' + s + ' บันทึกไว้แล้ว (' + t.id + ' · ' + t.project_id + ')', 409); }
    const ins = db.prepare('INSERT INTO installs(id,project_id,product_id,serial,spot,install_date,tech_id,warranty_end,req_doc_no,status,link) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    const ids = [];
    for (let i = 0; i < count; i++) {
      const id = nextId(db, 'INS', { width: 5 });
      ins.run(id, base.project_id, base.product_id, serials[i] || '', base.spot, base.install_date, base.tech_id, base.warranty_end, base.req_doc_no, base.status, base.link);
      ids.push(id);
    }
    audit(db, actor, 'บันทึกอุปกรณ์ติดตั้ง', 'install', ids[0] + (ids.length > 1 ? '…' + ids[ids.length - 1] : ''), base.project_id + ': ' + base.product_id + ' × ' + count + (serials.length ? ' · S/N ' + serials.join(', ').slice(0, 300) : ''));
    return { ids };
  });
}
export function updateInstall(db, actor, id, input) {
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM installs WHERE id=?').get(id) || fail('ไม่พบอุปกรณ์ ' + id, 404);
    const r = clean(db, input, cur), serial = text(input.serial, { max: 80, label: 'S/N' });
    const t = serialTaken(db, r.product_id, serial, id);
    if (t && r.status !== 'ถอดคืน') fail('S/N ' + serial + ' บันทึกไว้แล้ว (' + t.id + ' · ' + t.project_id + ')', 409);
    db.prepare('UPDATE installs SET project_id=?,product_id=?,serial=?,spot=?,install_date=?,tech_id=?,warranty_end=?,req_doc_no=?,status=?,link=? WHERE id=?')
      .run(r.project_id, r.product_id, serial, r.spot, r.install_date, r.tech_id, r.warranty_end, r.req_doc_no, r.status, r.link, id);
    audit(db, actor, 'แก้อุปกรณ์ติดตั้ง', 'install', id, [serial && 'S/N ' + serial, cur.status !== r.status ? cur.status + ' → ' + r.status : ''].filter(Boolean).join(' · '));
    return getInstall(db, id);
  });
}
/** Counts for the dashboard card: still under warranty but ending within 30 days, and devices out for a claim. */
export function installCounts(db) {
  const today = bkkDate(), soon = addDays(today, SOON_DAYS);
  const n = sql => db.prepare(sql).get(today, soon).n;
  return {
    warranty_soon: n("SELECT COUNT(*) AS n FROM installs WHERE status<>'ถอดคืน' AND warranty_end<>'' AND warranty_end>=? AND warranty_end<=?"),
    claims: db.prepare("SELECT COUNT(*) AS n FROM installs WHERE status='ส่งเคลม'").get().n
  };
}
