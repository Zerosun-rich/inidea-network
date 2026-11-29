// Small shared helpers: money/quantity rounding, Bangkok dates, validation, Thai baht text.

/** Money: 2 decimals, the same rounding the sheet uses (ROUND(x,2)). */
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
/** Quantities may be metres of cable: keep 3 decimals so 0.1 + 0.2 stays 0.3. */
export const round3 = n => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

const BKK = 7 * 3600_000;
/** Today (or a moment) as YYYY-MM-DD in Asia/Bangkok. */
export const bkkDate = (ms = Date.now()) => new Date(ms + BKK).toISOString().slice(0, 10);
/** YYMM in Asia/Bangkok, used in document numbers (QT-2611-0001). */
export const bkkYYMM = (ms = Date.now()) => bkkDate(ms).slice(2, 7).replace('-', '');
export const nowIso = () => new Date().toISOString();
export const addDays = (ymd, days) => new Date(Date.parse(ymd + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10);

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.expose = true; }
}
export const fail = (msg, status) => { throw new UserError(msg, status); };

/** Trimmed text with a length limit; '' when empty and not required. */
export function text(v, { max = 200, required = false, label = 'ข้อมูล' } = {}) {
  const s = (v == null ? '' : String(v)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (required && !s) fail('กรุณากรอก' + label);
  if (s.length > max) fail(label + 'ยาวเกิน ' + max + ' ตัวอักษร');
  return s;
}
export function num(v, { min = 0, max = 1e9, label = 'จำนวน', gt = false } = {}) {
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '')) : Number(v);
  if (!Number.isFinite(n) || (gt ? n <= min : n < min) || n > max) fail(label + 'ไม่ถูกต้อง');
  return n;
}
export function oneOf(v, list, label = 'ค่า') {
  if (!list.includes(v)) fail(label + 'ไม่ถูกต้อง');
  return v;
}
export function ymd(v, { required = false, label = 'วันที่' } = {}) {
  const s = text(v, { max: 10 });
  if (!s) { if (required) fail('กรุณาเลือก' + label); return ''; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z')) || new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s) fail(label + 'ไม่ถูกต้อง');
  return s;
}
/** Thai phone: 9–10 digits starting with 0 (mobile or landline), dashes/spaces allowed; +66 accepted. */
export function phone(v, { required = true, label = 'เบอร์โทร' } = {}) {
  const raw = text(v, { max: 20 });
  if (!raw) { if (required) fail('กรุณากรอก' + label); return ''; }
  let d = raw.replace(/[\s-]/g, '');
  if (d.startsWith('+66')) d = '0' + d.slice(3);
  if (!/^0\d{8,9}$/.test(d)) fail(label + 'ไม่ถูกต้อง');
  return d;
}
export function email(v, { required = false } = {}) {
  const s = text(v, { max: 120 });
  if (!s) { if (required) fail('กรุณากรอกอีเมล'); return ''; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail('อีเมลไม่ถูกต้อง');
  return s.toLowerCase();
}
/** Only http(s) links are stored (no javascript: or data: URLs). */
export function link(v, { label = 'ลิงก์' } = {}) {
  const s = text(v, { max: 500 });
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { fail(label + 'ไม่ถูกต้อง'); }
  if (!['https:', 'http:'].includes(u.protocol)) fail(label + 'ต้องขึ้นต้นด้วย https://');
  return u.toString();
}
export const token = v => {
  const s = text(v, { max: 80 });
  if (s && !/^[A-Za-z0-9_-]{16,80}$/.test(s)) fail('คำขอไม่ถูกต้อง');
  return s;
};
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Thai baht text (บาทถ้วน / สตางค์) ---------- */
const DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const PLACE = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function under1m(n) {
  // n: integer 0..999999 → Thai words (no "ล้าน")
  let out = '';
  const s = String(n);
  for (let i = 0; i < s.length; i++) {
    const d = +s[i], pos = s.length - 1 - i;
    if (d === 0) continue;
    if (pos === 0 && d === 1 && s.length > 1) out += 'เอ็ด';
    else if (pos === 1 && d === 2) out += 'ยี่';
    else if (pos === 1 && d === 1) out += '';
    else out += DIGIT[d];
    out += PLACE[pos];
  }
  return out;
}
function intWords(n) {
  if (n === 0) return 'ศูนย์';
  let out = '', first = true;
  const groups = [];
  while (n > 0) { groups.unshift(n % 1_000_000); n = Math.floor(n / 1_000_000); }
  groups.forEach((g, i) => {
    if (g) out += (!first && g === 1 ? 'เอ็ด' : under1m(g)); // 1,000,001 = หนึ่งล้านเอ็ด
    if (i < groups.length - 1) out += 'ล้าน';
    first = false;
  });
  return out;
}
/** 1234.5 → "หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์"; 21 → "ยี่สิบเอ็ดบาทถ้วน". */
export function bahtText(amount) {
  const v = round2(Math.abs(Number(amount) || 0));
  const baht = Math.floor(v), satang = Math.round((v - baht) * 100);
  const neg = Number(amount) < 0 ? 'ลบ' : '';
  if (baht === 0 && satang === 0) return 'ศูนย์บาทถ้วน';
  return neg + (baht ? intWords(baht) + 'บาท' : '') + (satang ? intWords(satang) + 'สตางค์' : 'ถ้วน');
}
export const fmtMoney = n => round2(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtQty = n => round3(n).toLocaleString('th-TH', { maximumFractionDigits: 3 });
