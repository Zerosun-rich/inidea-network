// Public site content: company details (settings), real-work photos (portfolio) and the dashboard numbers for the team.
import { randomBytes } from 'node:crypto';
import { tx, getSettings, SERVICES, DEFAULT_SETTINGS } from '../db.js';
import { text, fail, nowIso, oneOf, email, phone, num, round2 } from '../util.js';
import { audit } from './audit.js';
import { listProducts, listRequisitions } from './stock.js';
import { load as loadTeam, teamRequisitions } from './team.js';
import { installCounts } from './installs.js';

/* ---------- settings ---------- */
export const PUBLIC_KEYS = ['company_name', 'company_phone', 'company_email', 'company_line', 'service_area'];
export function publicSettings(db) { const s = getSettings(db); return Object.fromEntries(PUBLIC_KEYS.map(k => [k, s[k]])); }
export function saveSettings(db, actor, input) {
  const s = getSettings(db), out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (input[k] === undefined) continue;
    let v = text(input[k], { max: k.includes('address') || k.includes('footer') || k === 'payment_terms' ? 600 : 160, label: k });
    if (k === 'company_email') v = email(v);
    if (k === 'company_phone' && v) v = phone(v, { required: false });
    if (k === 'company_tax_id' && v && !/^\d{13}$/.test(v.replace(/[\s-]/g, ''))) fail('เลขผู้เสียภาษีต้องมี 13 หลัก');
    if (k === 'vat_rate') v = String(num(v, { max: 0.2, label: 'อัตรา VAT' }));
    if (k === 'quote_valid_days') v = String(num(v, { min: 1, max: 365, label: 'จำนวนวันยืนราคา' }) | 0);
    out[k] = v;
  }
  if (out.company_name === '') fail('กรุณากรอกชื่อบริษัท');
  return tx(db, () => {
    const up = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const [k, v] of Object.entries(out)) up.run(k, v);
    audit(db, actor, 'แก้ข้อมูลบริษัท', 'settings', '', Object.keys(out).filter(k => out[k] !== s[k]).join(', '));
    return getSettings(db);
  });
}

/* ---------- portfolio photos ---------- */
const MAGIC = { 'image/jpeg': b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF, 'image/png': b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])),
  'image/webp': b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' };
export const MAX_IMAGE = 3 * 1024 * 1024;
/** data:image/…;base64,… → bytes, only if the bytes really are that kind of image. */
export function decodeImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) fail('รองรับเฉพาะรูป JPEG, PNG หรือ WebP');
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE) fail('รูปต้องไม่เกิน 3 MB');
  if (!MAGIC[m[1]](bytes)) fail('ไฟล์ไม่ใช่รูปตามที่ระบุ');
  return { mime: m[1], bytes };
}
export function listPortfolio(db, { publishedOnly = false } = {}) {
  return db.prepare(`SELECT id,service,title,caption,place,media_id,published,created_at FROM portfolio ${publishedOnly ? 'WHERE published=1' : ''} ORDER BY created_at DESC LIMIT 200`).all()
    .map(p => ({ ...p, image: '/media/' + p.media_id }));
}
export function addPortfolio(db, actor, input) {
  const service = oneOf(input.service, SERVICES, 'บริการ');
  const title = text(input.title, { required: true, max: 120, label: 'ชื่อผลงาน' }), caption = text(input.caption, { max: 300 }), place = text(input.place, { max: 120 });
  const { mime, bytes } = decodeImage(input.image);
  return tx(db, () => {
    const media = randomBytes(12).toString('hex'), id = 'PF-' + randomBytes(4).toString('hex');
    db.prepare('INSERT INTO media(id,mime,bytes,created_at) VALUES (?,?,?,?)').run(media, mime, bytes, nowIso());
    db.prepare('INSERT INTO portfolio(id,service,title,caption,place,media_id,published,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, service, title, caption, place, media, input.published === false ? 0 : 1, nowIso());
    audit(db, actor, 'เพิ่มผลงาน', 'portfolio', id, title);
    return id;
  });
}
export function updatePortfolio(db, actor, id, input) {
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM portfolio WHERE id=?').get(id) || fail('ไม่พบผลงาน', 404);
    db.prepare('UPDATE portfolio SET service=?, title=?, caption=?, place=?, published=? WHERE id=?').run(
      input.service ? oneOf(input.service, SERVICES, 'บริการ') : p.service, input.title !== undefined ? text(input.title, { required: true, max: 120, label: 'ชื่อผลงาน' }) : p.title,
      input.caption !== undefined ? text(input.caption, { max: 300 }) : p.caption, input.place !== undefined ? text(input.place, { max: 120 }) : p.place,
      input.published === undefined ? p.published : input.published ? 1 : 0, id);
    audit(db, actor, 'แก้ผลงาน', 'portfolio', id);
    return id;
  });
}
export function deletePortfolio(db, actor, id) {
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM portfolio WHERE id=?').get(id) || fail('ไม่พบผลงาน', 404);
    db.prepare('DELETE FROM portfolio WHERE id=?').run(id);
    db.prepare('DELETE FROM media WHERE id=? AND NOT EXISTS (SELECT 1 FROM portfolio WHERE media_id=?)').run(p.media_id, p.media_id);
    audit(db, actor, 'ลบผลงาน', 'portfolio', id, p.title);
  });
}
/** Image bytes; on the public site only photos of published work are served. */
export function getMedia(db, id, { publicOnly = true } = {}) {
  if (!/^[a-f0-9]{24}$/.test(String(id))) return null;
  return db.prepare(`SELECT m.mime, m.bytes FROM media m WHERE m.id=? ${publicOnly ? 'AND EXISTS (SELECT 1 FROM portfolio p WHERE p.media_id=m.id AND p.published=1)' : ''}`).get(id) || null;
}

/* ---------- dashboard: what needs attention now ---------- */
export function dashboard(db, actor) {
  const can = p => actor.perms.has(p), out = { cards: {} };
  const products = listProducts(db);
  const low = products.filter(p => p.status !== 'ปกติ').sort((a, b) => (a.balance - a.reorder_point) - (b.balance - b.reorder_point));
  out.cards.low_stock = low.length;
  out.low_stock = low.slice(0, 8).map(p => ({ id: p.id, name: p.name, unit: p.unit, balance: p.balance, reorder_point: p.reorder_point, reserved: p.reserved, status: p.status }));
  const reqs = st => db.prepare(`SELECT q.id, q.status, q.created_at, q.need_date, q.approved_at, p.name AS project_name, e.name AS requester_name, u.username AS requester_username,
      l.name AS location_name, (SELECT COUNT(*) FROM requisition_lines x WHERE x.req_id=q.id) AS line_count
    FROM requisitions q JOIN projects p ON p.id=q.project_id JOIN locations l ON l.id=q.location_id LEFT JOIN employees e ON e.id=q.requester_id
    LEFT JOIN users u ON u.id=q.requester_user WHERE q.status=? ${can('req:all') || can('req:approve') ? '' : 'AND q.requester_user=' + Number(actor.userId)} ORDER BY q.created_at LIMIT 8`).all(st);
  out.req_pending = reqs('รออนุมัติ'); out.req_to_issue = reqs('อนุมัติ');
  out.cards.req_pending = db.prepare(`SELECT COUNT(*) AS n FROM requisitions WHERE status='รออนุมัติ' ${can('req:all') || can('req:approve') ? '' : 'AND requester_user=?'}`).get(...(can('req:all') || can('req:approve') ? [] : [actor.userId])).n;
  out.cards.req_to_issue = db.prepare(`SELECT COUNT(*) AS n FROM requisitions WHERE status='อนุมัติ' ${can('req:all') || can('req:approve') ? '' : 'AND requester_user=?'}`).get(...(can('req:all') || can('req:approve') ? [] : [actor.userId])).n;
  if (can('quotes:view')) {
    const w = db.prepare("SELECT id, customer_name, project_name, net, sent_at, valid_until FROM quotes WHERE status='ส่งแล้ว' ORDER BY sent_at").all();
    out.cards.quotes_waiting = w.length; out.cards.quotes_waiting_value = round2(w.reduce((a, q) => a + q.net, 0));
    out.quotes_waiting = w.slice(0, 8).map(q => ({ ...q, days: Math.max(0, Math.floor((Date.now() - Date.parse(q.sent_at)) / 86400_000)) }));
    out.cards.quotes_draft = db.prepare("SELECT COUNT(*) AS n FROM quotes WHERE status='ร่าง'").get().n;
  }
  if (can('leads:view')) {
    out.cards.leads_new = db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status='ใหม่'").get().n;
    out.leads_new = db.prepare("SELECT id, name, area, services, created_at, preferred_date FROM leads WHERE status='ใหม่' ORDER BY created_at DESC LIMIT 5").all()
      .map(l => ({ ...l, services: JSON.parse(l.services) }));
  }
  if (can('cost:view')) out.cards.stock_value = round2(products.reduce((a, p) => a + p.stock_value, 0));
  if (can('stock:view')) Object.assign(out.cards, installCounts(db)); // warranty ending within 30 days · devices out for a claim
  out.cards.projects_active = db.prepare("SELECT COUNT(*) AS n FROM projects WHERE status IN ('รอติดตั้ง','กำลังติดตั้ง')").get().n;
  if (actor.isHead) { // a หัวหน้า: requisitions from their ลูกทีม waiting for them
    const D = loadTeam(db), ids = new Set(teamRequisitions(D, actor).filter(r => r.status === 'รออนุมัติ').map(r => r.id));
    const t = listRequisitions(db, { status: 'รออนุมัติ' }).filter(r => ids.has(r.id)).reverse();
    out.cards.team_pending = t.length; out.team_pending = t.slice(0, 8);
  }
  return out;
}
