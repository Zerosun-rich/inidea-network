// Shared helpers: errors people may see, input checks, money/quantity rounding like the sheet, Bangkok dates, Thai baht text.

export class UserError extends Error {
  constructor(msg, status = 400, code = '') {
    const th = typeof msg === 'string' ? msg : msg.th;
    super(th); this.th = th; this.status = status; this.code = code; this.expose = true;
  }
}
export const fail = (msg, status, code) => { throw new UserError(msg, status, code); };

/** Money: 2 decimals with the sheet's ROUND(x,2). Quantities (metres of cable) keep 3 decimals so 0.1 + 0.2 stays 0.3. */
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const round3 = n => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

const BKK = 7 * 3600_000;
export const bkkDate = (ms = Date.now()) => new Date(ms + BKK).toISOString().slice(0, 10);
export const bkkYYMM = (ms = Date.now()) => bkkDate(ms).slice(2, 7).replace('-', '');
export const nowIso = () => new Date().toISOString();
export const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;
export function text(v, { max = 200, required = false, label = 'ข้อมูล' } = {}) {
  const s = (v == null ? '' : String(v)).replace(CTRL, '').trim();
  if (required && !s) fail('กรุณากรอก' + label);
  if (s.length > max) fail(`${label}ยาวเกิน ${max} ตัวอักษร`);
  return s;
}
export function num(v, { min = 0, max = 1e9, label = 'จำนวน', gt = false } = {}) {
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '').trim() || NaN) : Number(v);
  if (!Number.isFinite(n) || (gt ? n <= min : n < min) || n > max) fail(label + 'ไม่ถูกต้อง');
  return n;
}
export function oneOf(v, list, label = 'ค่า') { if (!list.includes(v)) fail(label + 'ไม่ถูกต้อง'); return v; }
export function ymd(v, { required = false, label = 'วันที่' } = {}) {
  const s = text(v, { max: 10 });
  if (!s) { if (required) fail('กรุณาเลือก' + label); return ''; }
  const t = Date.parse(s + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) fail(label + 'ไม่ถูกต้อง');
  return s;
}
/** Thai phone: 9–10 digits starting with 0, dashes/spaces allowed; +66 accepted. */
export function phone(v, { required = true, label = 'เบอร์โทร' } = {}) {
  const raw = text(v, { max: 20 });
  if (!raw) { if (required) fail('กรุณากรอก' + label); return ''; }
  let d = raw.replace(/[\s-]/g, '');
  if (d.startsWith('+66')) d = '0' + d.slice(3);
  if (!/^0\d{8,9}$/.test(d)) fail(label + 'ไม่ถูกต้อง');
  return d;
}
export function email(v) {
  const s = text(v, { max: 120 });
  if (!s) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail('อีเมลไม่ถูกต้อง');
  return s.toLowerCase();
}
/** Only http(s) links are stored (never javascript: or data:). */
export function link(v, { label = 'ลิงก์' } = {}) {
  const s = text(v, { max: 500 });
  if (!s) return '';
  let u; try { u = new URL(s); } catch { fail(label + 'ไม่ถูกต้อง'); }
  if (!['https:', 'http:'].includes(u.protocol)) fail(label + 'ต้องขึ้นต้นด้วย https://');
  return u.toString();
}
/** Idempotency key sent with each form (a second tap returns the first document). */
export const token = v => { const s = text(v, { max: 80 }); if (s && !/^[A-Za-z0-9_-]{16,80}$/.test(s)) fail('คำขอไม่ถูกต้อง'); return s; };

/* ---------- Thai baht text (บาทถ้วน / สตางค์) for the quotation ---------- */
const DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], PLACE = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function under1m(n) {
  let out = ''; const s = String(n);
  for (let i = 0; i < s.length; i++) {
    const d = +s[i], pos = s.length - 1 - i;
    if (d === 0) continue;
    if (pos === 0 && d === 1 && s.length > 1) out += 'เอ็ด';
    else if (pos === 1 && d === 2) out += 'ยี่';
    else if (!(pos === 1 && d === 1)) out += DIGIT[d];
    out += PLACE[pos];
  }
  return out;
}
function intWords(n) {
  if (n === 0) return 'ศูนย์';
  const groups = []; while (n > 0) { groups.unshift(n % 1_000_000); n = Math.floor(n / 1_000_000); }
  return groups.map((g, i) => (g ? (i && g === 1 ? 'เอ็ด' : under1m(g)) : '') + (i < groups.length - 1 ? 'ล้าน' : '')).join('');
}
export function bahtText(amount) {
  const v = round2(Math.abs(Number(amount) || 0)), baht = Math.floor(v), satang = Math.round((v - baht) * 100);
  if (!baht && !satang) return 'ศูนย์บาทถ้วน';
  return (Number(amount) < 0 ? 'ลบ' : '') + (baht ? intWords(baht) + 'บาท' : '') + (satang ? intWords(satang) + 'สตางค์' : 'ถ้วน');
}
