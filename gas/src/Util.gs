/** Helpers. Every name ends with "_" — Apps Script lets visitors call any function without it (google.script.run). */
function fail_(msg, status) { const e = new Error(msg); e.status = status || 400; e.expose = true; throw e; }
const r2_ = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3_ = n => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const bkkDate_ = (ms) => new Date((ms || Date.now()) + 7 * 3600000).toISOString().slice(0, 10);
const bkkYYMM_ = () => bkkDate_().slice(2, 7).replace('-', '');
const nowIso_ = () => new Date().toISOString();
const addDays_ = (ymd, d) => new Date(Date.parse(ymd + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);

function text_(v, o) {
  o = o || {};
  const max = o.max || 200, label = o.label || 'ข้อมูล';
  const s = (v == null ? '' : String(v)).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (o.required && !s) fail_('กรุณากรอก' + label);
  if (s.length > max) fail_(label + 'ยาวเกิน ' + max + ' ตัวอักษร');
  return s;
}
function num_(v, o) {
  o = o || {};
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '')) : Number(v);
  const min = o.min || 0, max = o.max == null ? 1e9 : o.max, label = o.label || 'จำนวน';
  if (v === '' || v == null || !isFinite(n) || (o.gt ? n <= min : n < min) || n > max) fail_(label + 'ไม่ถูกต้อง');
  return n;
}
function oneOf_(v, list, label) { if (list.indexOf(v) < 0) fail_((label || 'ค่า') + 'ไม่ถูกต้อง'); return v; }
function ymd_(v, o) {
  o = o || {};
  const s = text_(v, { max: 10 });
  if (!s) { if (o.required) fail_('กรุณาเลือก' + (o.label || 'วันที่')); return ''; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T00:00:00Z')) || new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s) fail_((o.label || 'วันที่') + 'ไม่ถูกต้อง');
  return s;
}
function phone_(v, o) {
  o = o || {};
  const raw = text_(v, { max: 20 });
  if (!raw) { if (o.required !== false) fail_('กรุณากรอก' + (o.label || 'เบอร์โทร')); return ''; }
  let d = raw.replace(/[\s-]/g, '');
  if (d.indexOf('+66') === 0) d = '0' + d.slice(3);
  if (!/^0\d{8,9}$/.test(d)) fail_((o.label || 'เบอร์โทร') + 'ไม่ถูกต้อง');
  return d;
}
function email_(v) { const s = text_(v, { max: 120 }); if (!s) return ''; if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) fail_('อีเมลไม่ถูกต้อง'); return s.toLowerCase(); }
function link_(v, label) {
  const s = text_(v, { max: 500 });
  if (!s) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(s)) fail_((label || 'ลิงก์') + 'ต้องขึ้นต้นด้วย https://');
  return s;
}
function tok_(v) { const s = text_(v, { max: 80 }); if (s && !/^[A-Za-z0-9_-]{16,80}$/.test(s)) fail_('คำขอไม่ถูกต้อง'); return s; }
const esc_ = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtMoney_ = n => r2_(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtQty_ = n => r3_(n).toLocaleString('en-US', { maximumFractionDigits: 3 });

/* Thai baht text */
const TH_D = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], TH_P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function thUnder1m_(n) {
  let o = ''; const s = String(n);
  for (let i = 0; i < s.length; i++) { const d = +s[i], p = s.length - 1 - i; if (!d) continue; o += p === 0 && d === 1 && s.length > 1 ? 'เอ็ด' : p === 1 && d === 2 ? 'ยี่' : p === 1 && d === 1 ? '' : TH_D[d]; o += TH_P[p]; }
  return o;
}
function thWords_(n) {
  if (!n) return 'ศูนย์';
  const g = []; while (n > 0) { g.unshift(n % 1e6); n = Math.floor(n / 1e6); }
  return g.map((x, i) => (x ? (i > 0 && x === 1 ? 'เอ็ด' : thUnder1m_(x)) : '') + (i < g.length - 1 ? 'ล้าน' : '')).join('');
}
function bahtText_(a) {
  const v = r2_(Math.abs(Number(a) || 0)), b = Math.floor(v), s = Math.round((v - b) * 100);
  if (!b && !s) return 'ศูนย์บาทถ้วน';
  return (Number(a) < 0 ? 'ลบ' : '') + (b ? thWords_(b) + 'บาท' : '') + (s ? thWords_(s) + 'สตางค์' : 'ถ้วน');
}
