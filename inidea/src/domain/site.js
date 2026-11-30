// What the customer site shows: company contact, the 4 services, published work photos. Never stock, prices or costs.
// Photos are re-encoded in the browser (max 1600 px, WebP/JPEG) and checked again here by their magic bytes and size.
import { randomBytes } from 'node:crypto';
import { tx, nextId, audit, getSettings, SERVICES } from '../db.js';
import { text, oneOf, fail, nowIso } from '../util.js';

export const SERVICE_INFO = [
  { key: 'cabling', title: 'เดินสาย LAN / ไฟเบอร์', short: 'โครงข่ายสายที่เป็นระเบียบ ทดสอบทุกจุด', points: ['สาย Cat6 / Cat6A และไฟเบอร์ออปติก', 'ตู้ Rack, Patch Panel ติดป้ายทุกเส้น', 'ทดสอบความเร็วพร้อมรายงานส่งมอบ'] },
  { key: 'cctv', title: 'กล้องวงจรปิด CCTV', short: 'เห็นชัดทั้งกลางวันกลางคืน ดูผ่านมือถือได้', points: ['กล้อง IP ความละเอียดสูง ภาพสีกลางคืน', 'เครื่องบันทึก NVR พร้อมฮาร์ดดิสก์', 'ตั้งค่าดูผ่านมือถือและแจ้งเตือน'] },
  { key: 'wifi', title: 'Wi-Fi / เราเตอร์', short: 'สัญญาณทั่วถึงทุกห้อง ไม่หลุดไม่ช้า', points: ['สำรวจจุดอับสัญญาณก่อนติดตั้ง', 'Access Point แบบ Mesh / ติดเพดาน', 'แยกเครือข่ายแขกและพนักงาน'] },
  { key: 'smart', title: 'Smart Systems', short: 'ควบคุมบ้านและอาคารจากที่เดียว', points: ['ประตูอัจฉริยะ สแกนนิ้ว / บัตร', 'เซนเซอร์และระบบแจ้งเตือน', 'เชื่อมต่อกล้องและแอปเดียว'] }
];

export function publicSettings(db) {
  const s = getSettings(db);
  return { name: s.company_name, phone: s.company_phone, email: s.company_email, line: s.company_line, service_area: s.service_area, address: s.company_address };
}
export function listPortfolio(db, { publishedOnly = false } = {}) {
  return db.prepare(`SELECT id,service,title,caption,place,media_id,published,created_at FROM portfolio ${publishedOnly ? 'WHERE published=1' : ''} ORDER BY created_at DESC LIMIT 200`).all()
    .map(p => ({ ...p, image: '/media/' + p.media_id }));
}

const MAX = 1_500_000;
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}
export function addPortfolio(db, actor, b) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ''));
  if (!m) fail('กรุณาเลือกรูป (JPEG, PNG หรือ WebP)');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > MAX) fail('รูปใหญ่เกิน 1.5 MB');
  const mime = sniff(bytes);
  if (!mime || mime !== m[1]) fail('ไฟล์ไม่ใช่รูปที่รองรับ');
  const row = { service: oneOf(b.service, SERVICES, 'บริการ'), title: text(b.title, { required: true, max: 120, label: 'ชื่อผลงาน' }),
    caption: text(b.caption, { max: 300, label: 'คำอธิบาย' }), place: text(b.place, { max: 100, label: 'สถานที่' }) };
  return tx(db, () => {
    const mediaId = randomBytes(12).toString('base64url');
    db.prepare('INSERT INTO media(id,mime,bytes,created_at) VALUES (?,?,?,?)').run(mediaId, mime, bytes, nowIso());
    const id = nextId(db, 'WK');
    db.prepare('INSERT INTO portfolio(id,service,title,caption,place,media_id,published,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, row.service, row.title, row.caption, row.place, mediaId, b.published === false ? 0 : 1, nowIso());
    audit(db, actor, 'เพิ่มผลงานหน้าเว็บ', 'portfolio', id, row.title);
    return id;
  });
}
export function updatePortfolio(db, actor, id, b) {
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM portfolio WHERE id=?').get(String(id)) || fail('ไม่พบผลงาน', 404);
    if (b.delete) {
      db.prepare('DELETE FROM portfolio WHERE id=?').run(p.id); db.prepare('DELETE FROM media WHERE id=?').run(p.media_id);
      audit(db, actor, 'ลบผลงานหน้าเว็บ', 'portfolio', p.id, p.title); return { ok: true };
    }
    db.prepare('UPDATE portfolio SET published=? WHERE id=?').run(b.published ? 1 : 0, p.id);
    audit(db, actor, b.published ? 'แสดงผลงานบนเว็บ' : 'ซ่อนผลงานจากเว็บ', 'portfolio', p.id, p.title);
    return { ok: true };
  });
}
/** Public pictures only when published; the team sees all. */
export function getMedia(db, id, { publicOnly }) {
  return db.prepare(`SELECT m.mime, m.bytes FROM media m ${publicOnly ? 'JOIN portfolio p ON p.media_id=m.id AND p.published=1' : ''} WHERE m.id=?`).get(String(id));
}
