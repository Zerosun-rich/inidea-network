// Shared helpers: bilingual errors, input validation, Asia/Bangkok time (UTC+7, no daylight saving).

/** An error the visitor may see. `msg` is Thai text or { th, en }. */
export class UserError extends Error {
  constructor(msg, status = 400, code = '') {
    const m = typeof msg === 'string' ? { th: msg, en: msg } : msg;
    super(m.th);
    this.th = m.th; this.en = m.en || m.th; this.status = status; this.code = code; this.expose = true;
  }
}
export const fail = (msg, status, code) => { throw new UserError(msg, status, code); };
export const M = (th, en) => ({ th, en });

/* ---------- time: everything is shown and entered in Bangkok time ---------- */
export const BKK_OFFSET = 7 * 3600_000;
export const MIN = 60_000, HOUR = 3600_000, DAY = 86_400_000;
const pad = n => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' of a moment in Bangkok. */
export const bkkDate = (ms = Date.now()) => new Date(ms + BKK_OFFSET).toISOString().slice(0, 10);
/** 'HH:MM' of a moment in Bangkok. */
export const bkkTime = (ms) => new Date(ms + BKK_OFFSET).toISOString().slice(11, 16);
/** The sheet's format: 2026-12-01T09:00:00+07:00 */
export const bkkIso = (ms) => new Date(ms + BKK_OFFSET).toISOString().slice(0, 19) + '+07:00';
/** Bangkok date + 'HH:MM' → epoch ms. */
export const bkkMs = (date, hhmm) => Date.parse(`${date}T${hhmm}:00+07:00`);
export const minutesOf = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
export const hhmm = minutes => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
export const nowIso = () => new Date().toISOString();
export const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

/* ---------- validation (all limits checked on the server; the browser only helps) ---------- */
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;
export function text(v, { max = 200, required = false, label = M('ข้อมูล', 'Field') } = {}) {
  const s = (v == null ? '' : String(v)).replace(CTRL, '').trim();
  if (required && !s) fail(M('กรุณากรอก' + label.th, 'Please enter ' + label.en.toLowerCase()));
  if (s.length > max) fail(M(`${label.th}ยาวเกิน ${max} ตัวอักษร`, `${label.en} is longer than ${max} characters`));
  return s;
}
export function int(v, { min = 0, max = 1e9, label = M('จำนวน', 'Number') } = {}) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) fail(M(`${label.th}ไม่ถูกต้อง`, `${label.en} is not valid`));
  return n;
}
export function oneOf(v, list, label = M('ค่า', 'Value')) {
  if (!list.includes(v)) fail(M(`${label.th}ไม่ถูกต้อง`, `${label.en} is not valid`));
  return v;
}
export function ymd(v, label = M('วันที่', 'Date')) {
  const s = text(v, { max: 10 });
  const t = Date.parse(s + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) fail(M(`กรุณาเลือก${label.th}`, `Please choose a ${label.en.toLowerCase()}`));
  return s;
}
export function time(v) {
  const s = text(v, { max: 5 });
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) fail(M('กรุณาเลือกเวลา', 'Please choose a time'));
  return s;
}
/** Thai or international phone: digits, spaces, dashes, leading +. Stored as digits (with + kept). */
export function phone(v) {
  const raw = text(v, { max: 24 });
  if (!raw) fail(M('กรุณากรอกเบอร์โทร', 'Please enter a phone number'));
  let d = raw.replace(/[\s\-().]/g, '');
  if (!/^\+?\d{8,15}$/.test(d)) fail(M('เบอร์โทรไม่ถูกต้อง', 'Phone number is not valid'));
  if (d.startsWith('+66')) d = '0' + d.slice(3);
  return d;
}
export function email(v) {
  const s = text(v, { max: 120 });
  if (!s) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail(M('อีเมลไม่ถูกต้อง', 'Email is not valid'));
  return s.toLowerCase();
}
/** Idempotency key sent by the browser with each booking attempt. */
export function idemKey(v) {
  const s = text(v, { max: 80 });
  if (s && !/^[A-Za-z0-9_-]{16,80}$/.test(s)) fail(M('คำขอไม่ถูกต้อง', 'Invalid request'));
  return s;
}
export const code = (v, label) => {
  const s = text(v, { max: 12, required: true, label });
  if (!/^[A-Z][A-Z0-9_-]{0,11}$/.test(s)) fail(M(`${label.th}ใช้ได้เฉพาะ A-Z 0-9 (ขึ้นต้นด้วยตัวอักษร)`, `${label.en} may only use A-Z and 0-9, starting with a letter`));
  return s;
};
export const bool = v => v === true || v === 1 || v === '1' || v === 'true';
