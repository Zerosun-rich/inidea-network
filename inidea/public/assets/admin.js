// IN IDEA NETWORK back office. The server decides what each role may see and do; the menu only hides what it would refuse.
// Flows: คำขอสำรวจ → ลูกค้า + โครงการ → ใบเสนอราคา (ร่าง → ดูตัวอย่าง/PDF → ส่งแล้ว → อนุมัติ) → ใบเบิก (ขอ → อนุมัติ → จ่ายของ = ตัดสต็อก) → อุปกรณ์ติดตั้ง (S/N)
import { h, $, mount, api, setCsrf, icon, newKey } from './dom.js';

let ME = null, META = null;
const can = p => Array.isArray(p) ? p.some(x => ME?.perms.includes(x)) : !p || ME?.perms.includes(p);
const root = $('#root');
const money = n => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const baht = n => '฿' + Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const qtyf = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 3 });
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const thDate = d => d ? new Date(String(d).slice(0, 10) + 'T12:00:00+07:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' }) : '-';
const atText = iso => iso ? new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) : '-';
const toast = (msg, bad = false) => { const el = $('#toast'); el.textContent = msg; el.className = 'toast' + (bad ? ' bad' : ''); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3400); };
const fail = e => { if (e.status === 401 || e.mustChange) return start(); toast(e.message, true); };
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
const TONE = { 'ใหม่': 'warn', 'ติดต่อแล้ว': 'info', 'นัดสำรวจ': 'info', 'เป็นโครงการ': 'ok', 'ปิด': '', 'สำรวจ': 'warn', 'เสนอราคา': 'info', 'รอติดตั้ง': 'pri', 'กำลังติดตั้ง': 'info',
  'ส่งมอบ': 'ok', 'ยกเลิก': 'bad', 'ร่าง': '', 'ส่งแล้ว': 'info', 'อนุมัติ': 'ok', 'รออนุมัติ': 'warn', 'จ่ายแล้ว': 'ok', 'ไม่อนุมัติ': 'bad', 'ปกติ': 'ok', 'ถึงจุดสั่งซื้อ': 'warn', 'ติดลบ': 'bad',
  'ติดตั้งแล้ว': 'ok', 'ส่งมอบแล้ว': 'ok', 'ส่งเคลม': 'warn', 'ถอดคืน': '', 'ใช้งาน': 'ok', 'พ้นสภาพ': '' };
const badge = s => h('span.badge', { class: TONE[s] || '' }, s);
const input = (p = {}) => h('input.in', p);
const select = (p, opts, v) => h('select.in', p, opts.map(([k, t]) => h('option', { value: k, selected: String(k) === String(v ?? '') }, t)));
const field = (label, el, hint) => h('label.fld', h('span', label, hint ? h('em', ' ' + hint) : null), el);
const pageHead = (title, sub, ...acts) => h('div.page-head', h('div', h('h1', title), sub ? h('p', sub) : null), h('div.actions', acts));
const empty = t => h('p.empty', t);
const table = (heads, rows, { onRow, cls = 'stack' } = {}) => rows.length ? h('div.table-wrap', h('table', { class: cls },
  h('thead', h('tr', heads.map(x => h('th', { class: /^(จำนวน|คงเหลือ|ยอด|ราคา|มูลค่า|ใช้ได้)/.test(x) ? 'r' : '' }, x)))),
  h('tbody', rows.map(r => h('tr', onRow ? { class: 'click', tabindex: 0, onclick: () => onRow(r.data), onkeydown: e => e.key === 'Enter' && onRow(r.data) } : {}, r.cells))))) : null;
const empName = id => META.employees.find(e => e.id === id)?.name || id || '-';
const locName = id => META.locations.find(l => l.id === id)?.name || id;

/* ---------- dialog + generic form ---------- */
function dialog(title, sub, content, footer, drawer = false) {
  const d = h('dialog', { class: drawer ? 'drawer' : '', 'aria-label': title },
    h('div.dlg-h', h('div', h('h2', title), sub ? h('p', sub) : null), h('button.btn.icon.ghost', { type: 'button', 'aria-label': 'ปิด', onclick: () => d.close() }, icon('x'))),
    h('div.dlg-b', content), footer ? h('div.dlg-f', footer) : null);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  document.body.append(d); d.showModal();
  return d;
}
let formN = 0;
/** fields: [{ k, label, type: text|number|date|select|textarea|check|tel|email|url, opts, req, hint, half, step, max }] */
function formDialog({ title, sub, fields, values = {}, submit, saved, label = 'บันทึก', drawer = false }) {
  const id = 'f' + (++formN), err = h('p.err', { role: 'alert' }), els = {};
  const mk = fd => {
    const v = values[fd.k] ?? fd.value ?? '';
    if (fd.type === 'check') return h('label.check', els[fd.k] = h('input', { type: 'checkbox', checked: !!(values[fd.k] ?? fd.value) }), fd.label);
    const el = fd.type === 'select' ? select({ name: fd.k }, fd.opts, v) : fd.type === 'textarea' ? h('textarea.in', { name: fd.k, maxlength: fd.max || 1000 }, String(v))
      : input({ name: fd.k, type: fd.type || 'text', value: v, required: fd.req, step: fd.step, maxlength: fd.max, min: fd.type === 'number' ? 0 : null, readonly: fd.readonly });
    els[fd.k] = el;
    return field(fd.label + (fd.req ? '' : ''), el, fd.hint);
  };
  const parts = []; let pair = [];
  for (const fd of fields) { if (fd.half) { pair.push(mk(fd)); if (pair.length === 2) { parts.push(h('div.grid2', pair)); pair = []; } } else { if (pair.length) { parts.push(h('div.grid2', pair)); pair = []; } parts.push(mk(fd)); } }
  if (pair.length) parts.push(h('div.grid2', pair));
  const f = h('form', { id, novalidate: true, onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    const body = { ...values._keep };
    for (const fd of fields) { const el = els[fd.k]; body[fd.k] = fd.type === 'check' ? el.checked : fd.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value; }
    const btn = d.querySelector('button[type=submit]'); btn.disabled = true;
    try { const r = await submit(body); d.close(); saved && saved(r, body); } catch (x) { err.textContent = x.message; btn.disabled = false; }
  } }, parts, err);
  const d = dialog(title, sub, f, [h('button.btn', { type: 'button', onclick: () => d.close() }, 'ยกเลิก'), h('button.btn.pri', { type: 'submit', form: id }, label)], drawer);
  return d;
}
const post = (path, body) => api('/api/admin' + path, { method: 'POST', body });
const get = path => api('/api/admin' + path);

/* ---------- sign-in ---------- */
async function start() {
  try {
    const m = await api('/api/auth/me');
    if (m.signed_in === false) return m.setup ? setupView() : loginView();
    ME = m; setCsrf(m.csrf);
    if (m.user.must_change) return passwordView(true);
    META = await get('/meta');
    shell();
  } catch (e) { mount(root, h('div.empty', h('p', 'โหลดไม่สำเร็จ: ' + e.message), h('button.btn', { onclick: start }, 'ลองใหม่'))); }
}
const authFrame = form => h('div.auth',
  h('div.auth-art', h('div.brand', h('img', { src: '/assets/img/mark.svg', width: 32, height: 32, alt: '' }), h('div', 'IN IDEA NETWORK', h('small', 'ระบบหลังบ้านทีมงาน'))),
    h('h1', 'งานสำรวจ ใบเสนอราคา ใบเบิก และสต็อก ในที่เดียว')),
  h('div.auth-form', form));
function loginView() {
  const err = h('p.err', { role: 'alert' });
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; const b = f.querySelector('button'); b.disabled = true;
    try { await api('/api/auth/login', { method: 'POST', body: { username: f.username.value, password: f.password.value } }); start(); } catch (x) { err.textContent = x.message; b.disabled = false; }
  } }, h('h2', 'เข้าสู่ระบบ'), h('p', 'สำหรับทีมงาน IN IDEA NETWORK'),
    field('ชื่อผู้ใช้', input({ name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none' })),
    field('รหัสผ่าน', input({ name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    err, h('button.btn.pri', { type: 'submit', style: { width: '100%', height: '42px' } }, 'เข้าสู่ระบบ'));
  mount(root, authFrame(f));
}
function setupView() {
  const err = h('p.err', { role: 'alert' });
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (f.password.value !== f.password2.value) { err.textContent = 'รหัสผ่านสองช่องไม่ตรงกัน'; return; }
    try { await api('/api/setup', { method: 'POST', body: { code: f.code.value, name: f.name.value, username: f.username.value, password: f.password.value } }); start(); } catch (x) { err.textContent = x.message; }
  } }, h('h2', 'ตั้งค่าครั้งแรก'), h('p', 'ใส่รหัสตั้งค่า (INI_SETUP_CODE) จากหน้า Environment ของโฮสต์ แล้วสร้างบัญชีเจ้าของ'),
    field('รหัสตั้งค่า', input({ name: 'code', required: true, autocomplete: 'off' })), field('ชื่อของคุณ', input({ name: 'name', autocomplete: 'name' })),
    field('ชื่อผู้ใช้', input({ name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none' })),
    field('รหัสผ่าน', input({ name: 'password', type: 'password', required: true, autocomplete: 'new-password' }), '(อย่างน้อย 10 ตัว)'),
    field('ยืนยันรหัสผ่าน', input({ name: 'password2', type: 'password', required: true, autocomplete: 'new-password' })), err,
    h('button.btn.pri', { type: 'submit', style: { width: '100%' } }, 'สร้างบัญชีเจ้าของ'));
  mount(root, authFrame(f));
}
function passwordView(forced) {
  const err = h('p.err', { role: 'alert' });
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (f.next.value !== f.next2.value) { err.textContent = 'รหัสใหม่สองช่องไม่ตรงกัน'; return; }
    try { await api('/api/auth/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } }); toast('เปลี่ยนรหัสผ่านแล้ว'); document.querySelector('dialog[open]')?.close(); start(); } catch (x) { err.textContent = x.message; }
  } }, h('h2', forced ? 'ตั้งรหัสผ่านของคุณ' : 'เปลี่ยนรหัสผ่าน'), h('p', forced ? 'บัญชีนี้ใช้รหัสชั่วคราว กรุณาตั้งรหัสใหม่ก่อนใช้งาน' : 'อุปกรณ์อื่นที่เข้าสู่ระบบอยู่จะถูกออกจากระบบ'),
    field(forced ? 'รหัสชั่วคราว' : 'รหัสปัจจุบัน', input({ name: 'current', type: 'password', required: true, autocomplete: 'current-password' })),
    field('รหัสใหม่', input({ name: 'next', type: 'password', required: true, autocomplete: 'new-password' }), '(อย่างน้อย 10 ตัว เดายาก)'),
    field('ยืนยันรหัสใหม่', input({ name: 'next2', type: 'password', required: true, autocomplete: 'new-password' })), err,
    h('div.actions', h('button.btn.pri', { type: 'submit' }, 'บันทึกรหัสใหม่'), forced ? h('button.btn.ghost', { type: 'button', onclick: logout }, 'ออกจากระบบ') : null));
  if (forced) mount(root, authFrame(f)); else dialog('เปลี่ยนรหัสผ่าน', '', f);
}
async function logout() { try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* signed out anyway */ } ME = null; setCsrf(''); location.hash = ''; start(); }

/* ---------- shell ---------- */
const NAV = [
  ['dash', 'ภาพรวม', 'grid', 'dash'], ['leads', 'คำขอสำรวจ', 'inbox', 'leads:view'], ['projects', 'โครงการ', 'folder', ['crm:view', 'projects:pick']],
  ['quotes', 'ใบเสนอราคา', 'file', 'quotes:view'], ['reqs', 'ใบเบิก', 'clipboard', ['req:create', 'req:all', 'req:approve']], ['stock', 'สินค้า & สต็อก', 'box', 'stock:view'],
  ['customers', 'ลูกค้า', 'users', 'crm:view'], ['installs', 'อุปกรณ์ติดตั้ง', 'cpu', ['installs:edit', 'crm:view']], ['portfolio', 'ผลงานหน้าเว็บ', 'image', 'portfolio:edit'],
  ['master', 'ข้อมูลหลัก', 'db', 'master:edit'], ['users', 'ผู้ใช้และสิทธิ์', 'shield', 'users:edit'], ['audit', 'บันทึกการใช้งาน', 'log', 'audit:view'],
  ['export', 'ส่งออกเข้าชีต', 'download', 'export'], ['settings', 'ตั้งค่า', 'cog', 'settings:edit']
];
let main, side, bottom;
function shell() {
  const items = NAV.filter(n => can(n[3]));
  side = h('aside.side', { 'aria-label': 'เมนู' },
    h('div.brand', h('img', { src: '/assets/img/mark.svg', width: 30, height: 30, alt: '' }), h('div', 'IN IDEA NETWORK', h('small', 'หลังบ้านทีมงาน'))),
    h('nav.nav', items.map(([k, t, ic]) => h('a', { href: '#/' + k, data: { k } }, icon(ic), h('span', t), h('span.count', { hidden: true, data: { c: k } })))),
    h('div.nav-label', 'ลิงก์'), h('nav.nav', h('a', { href: '/', target: '_blank', rel: 'noopener' }, icon('globe'), h('span', 'หน้าเว็บลูกค้า'))),
    h('div.me', h('span.avatar', (ME.user.name || ME.user.username).slice(0, 1).toUpperCase()), h('div', h('b', ME.user.name || ME.user.username), h('span', ME.user.role_label)),
      h('button.btn.icon.ghost', { title: 'เปลี่ยนรหัสผ่าน', 'aria-label': 'เปลี่ยนรหัสผ่าน', onclick: () => passwordView(false) }, icon('shield')),
      h('button.btn.icon.ghost', { title: 'ออกจากระบบ', 'aria-label': 'ออกจากระบบ', onclick: logout }, icon('out'))));
  main = h('main.main', { id: 'main' });
  bottom = h('nav.bottomnav', { 'aria-label': 'เมนูหลัก' }, items.slice(0, 4).map(([k, t, ic]) => h('a', { href: '#/' + k, data: { k } }, icon(ic), h('span', t.split(' ')[0]), h('span.dot', { hidden: true, data: { c: k } }))),
    h('button', { type: 'button', onclick: () => side.classList.toggle('open') }, icon('menu'), h('span', 'เมนู')));
  mount(root, h('div.app', side, h('div', h('div.topbar', h('button.btn.icon', { 'aria-label': 'เมนู', onclick: () => side.classList.toggle('open') }, icon('menu')), h('b', 'IN IDEA หลังบ้าน')), main)), bottom);
  route();
}
function setCount(k, n) { for (const el of document.querySelectorAll(`[data-c="${k}"]`)) { el.textContent = n; el.hidden = !n; } }
const VIEWS = {};
function route() {
  if (!ME || !main) return;
  const [k, ...args] = location.hash.replace(/^#\/?/, '').split('/');
  const item = NAV.find(n => n[0] === k && can(n[3])) || NAV.find(n => can(n[3]));
  side.classList.remove('open');
  for (const a of document.querySelectorAll('.nav a[data-k], .bottomnav a[data-k]')) a.classList.toggle('on', a.dataset.k === item[0]);
  document.querySelector('dialog[open]')?.close();
  mount(main, empty('กำลังโหลด…'));
  Promise.resolve(VIEWS[item[0]](...args.map(decodeURIComponent))).catch(fail);
  scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* ---------- ภาพรวม ---------- */
VIEWS.dash = async () => {
  const d = await get('/dashboard'), k = d.kpi;
  setCount('reqs', (k.req_pending || 0) + (can('req:issue') ? k.req_to_issue || 0 : 0)); setCount('leads', k.leads_new || 0);
  const kpi = (label, value, sub, ic, attn, href) => h('a.kpi', { class: attn ? 'attn' : '', href: href || null, style: { textDecoration: 'none', color: 'inherit' } }, h('span', label, icon(ic)), h('strong.num', String(value)), h('em', sub));
  const card = (title, sub, rows, href) => h('section.card', h('div.card-h', h('div', h('h2', title, ' ', h('span.badge', String(rows.length))), h('p', sub)), href ? h('a.btn.sm', { href }, 'ทั้งหมด') : null),
    rows.length ? h('div.list', rows) : empty('ไม่มีรายการค้าง'));
  const li = (title, sub, right, onclick) => h('button.list-i', { type: 'button', onclick }, h('div.grow', h('b', title), h('small', sub)), right, icon('chev'));
  const hour = Number(new Date().toLocaleString('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Bangkok' }));
  mount(main,
    pageHead(`${hour < 12 ? 'สวัสดีตอนเช้า' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น'} ${ME.user.name}`, 'สิ่งที่ต้องทำตอนนี้',
      can('req:create') ? h('a.btn', { href: '#/reqs/new' }, icon('clipboard'), 'ขอเบิกของ') : null,
      can('stock:receive') ? h('button.btn', { onclick: () => receiptDialog() }, icon('box'), 'รับสินค้าเข้า') : null,
      can('quotes:edit') ? h('a.btn.pri', { href: '#/quotes/new' }, icon('plus'), 'ใบเสนอราคาใหม่') : null),
    h('div.kpis',
      k.low != null ? kpi('สินค้าถึงจุดสั่งซื้อ', k.low, `จาก ${k.products} รายการ`, 'box', k.low > 0, '#/stock') : null,
      k.req_pending != null ? kpi(can('req:approve') ? 'ใบเบิกรออนุมัติ' : 'ใบเบิกของฉันรออนุมัติ', k.req_pending, 'ผู้ขออนุมัติเองไม่ได้', 'clipboard', can('req:approve') && k.req_pending > 0, '#/reqs') : null,
      k.req_to_issue != null ? kpi('อนุมัติแล้ว รอจ่ายของ', k.req_to_issue, 'ตัดสต็อกเมื่อจ่ายจริง', 'check', can('req:issue') && k.req_to_issue > 0, '#/reqs') : null,
      k.quotes_waiting != null ? kpi('ใบเสนอราคารอลูกค้าตอบ', k.quotes_waiting, baht(k.quotes_waiting_value), 'file', false, '#/quotes') : null,
      k.won_month != null ? kpi('ลูกค้าอนุมัติ เดือนนี้', baht(k.won_month), `ร่างค้าง ${k.drafts} ฉบับ`, 'bolt', false, '#/quotes') : null,
      k.leads_new != null ? kpi('คำขอสำรวจใหม่', k.leads_new, 'จากหน้าเว็บ', 'inbox', k.leads_new > 0, '#/leads') : null,
      k.projects_open != null ? kpi('โครงการที่เปิดอยู่', k.projects_open, 'ยังไม่ส่งมอบ', 'folder', false, '#/projects') : null),
    h('div.row',
      d.low ? card('อะไรใกล้หมด', 'คงเหลือรวมทุกจุดเก็บ ≤ จุดสั่งซื้อ', d.low.map(p => li(`${p.id} · ${p.name}`, `จุดสั่งซื้อ ${qtyf(p.reorder_point)} ${p.unit} · ใช้ได้ ${qtyf(p.available)}`,
        h('span.stock-pill.low', `${qtyf(p.balance)} ${p.unit}`), () => productDrawer(p.id))), '#/stock') : null,
      d.req_pending ? card('ใบเบิกไหนรออนุมัติ', can('req:approve') ? 'เปิดเพื่ออนุมัติหรือไม่อนุมัติ' : 'รอหัวหน้าหรือผู้จัดการอนุมัติ',
        d.req_pending.map(r => li(`${r.id} · ${r.project_name}`, `${r.requester_name || r.requester_username} · ${r.line_count} รายการ · ${atText(r.created_at)}`, badge(r.status), () => reqDrawer(r.id))), '#/reqs') : null,
      d.req_to_issue && can('req:issue') ? card('อนุมัติแล้ว รอจ่ายของ', 'จ่ายจริงแล้วกด "จ่ายของ" ระบบจึงตัดสต็อก',
        d.req_to_issue.map(r => li(`${r.id} · ${r.project_name}`, `${r.location_name} · ${r.line_count} รายการ`, badge(r.status), () => reqDrawer(r.id))), '#/reqs') : null,
      d.quotes_waiting ? card('ใบเสนอราคาไหนรอลูกค้าตอบ', 'ส่งแล้ว ยังไม่อนุมัติหรือยกเลิก', d.quotes_waiting.map(q => li(`${q.id} · ${q.customer_name}`, `${q.project_name || '-'} · ส่งมา ${q.days} วัน`,
        h('span.num', baht(q.net)), () => go('#/quotes/' + q.id))), '#/quotes') : null,
      d.leads ? card('คำขอสำรวจใหม่', 'โทรกลับเพื่อนัดสำรวจ', d.leads.map(l => li(`${l.id} · ${l.name}`, `${l.area} · ${l.services.split(',').map(s => META.service_th[s]).join(', ')}`, h('span.num', l.phone), () => leadDrawer(l))), '#/leads') : null));
};

/* ---------- คำขอสำรวจ ---------- */
let leadFilter = 'ใหม่';
VIEWS.leads = async () => {
  const rows = await get('/leads' + (leadFilter ? '?status=' + encodeURIComponent(leadFilter) : ''));
  mount(main, pageHead('คำขอสำรวจ', 'จากปุ่ม "ขอสำรวจหน้างาน" บนเว็บ', can('export') ? h('a.btn', { href: '/api/admin/export/_คำขอสำรวจ.csv' }, icon('download'), 'CSV') : null),
    h('div.tabs', { role: 'tablist', style: { marginBottom: '14px' } }, [['', 'ทั้งหมด'], ...META.lead_status.map(s => [s, s])].map(([v, t]) =>
      h('button', { role: 'tab', 'aria-selected': String(leadFilter === v), onclick: () => { leadFilter = v; VIEWS.leads().catch(fail); } }, t))),
    h('section.card', table(['เลขที่', 'ส่งเมื่อ', 'ผู้ติดต่อ', 'พื้นที่', 'บริการ', 'สถานะ'], rows.map(l => ({ data: l, cells: [h('td', h('b.num', l.id)), h('td.num', atText(l.created_at)),
      h('td', l.name, h('div.small.mute', l.phone)), h('td', l.area), h('td.small', l.services.split(',').map(s => META.service_th[s]).join(', ')), h('td', badge(l.status))] })), { onRow: leadDrawer }) || empty('ไม่มีคำขอในสถานะนี้')));
};
function leadDrawer(l) {
  const content = h('div',
    h('dl.kv', h('dt', 'ส่งเมื่อ'), h('dd', atText(l.created_at)), h('dt', 'ผู้ติดต่อ'), h('dd', l.name), h('dt', 'โทร'), h('dd', h('a', { href: 'tel:' + l.phone }, l.phone)),
      l.line_id ? [h('dt', 'LINE'), h('dd', l.line_id)] : null, l.email ? [h('dt', 'อีเมล'), h('dd', l.email)] : null, h('dt', 'พื้นที่'), h('dd', l.area), h('dt', 'ที่อยู่'), h('dd', l.address || '-'),
      h('dt', 'บริการ'), h('dd', l.services.split(',').map(s => META.service_th[s]).join(', ')), h('dt', 'วันที่สะดวก'), h('dd', thDate(l.preferred_date)), h('dt', 'รายละเอียด'), h('dd', l.detail || '-'),
      l.project_id ? [h('dt', 'โครงการ'), h('dd', h('a', { href: '#/projects/' + l.project_id }, l.project_id))] : null));
  const status = select({}, META.lead_status.filter(s => s !== 'เป็นโครงการ' || l.project_id).map(s => [s, s]), l.status);
  const who = select({}, [['', '— ยังไม่มอบหมาย —'], ...META.employees.map(e => [e.id, `${e.name} · ${e.duty}`])], l.assigned_to);
  const note = h('textarea.in', { maxlength: 1000 }, l.note || '');
  if (can('leads:edit')) content.append(h('div.section', h('h3', 'ติดตาม'), h('div.grid2', field('สถานะ', status), field('ผู้รับผิดชอบ', who)), field('บันทึก', note),
    h('div.moves', h('button.btn.pri', { onclick: async () => { try { await post('/leads/' + l.id, { status: status.value, assigned_to: who.value, note: note.value }); d.close(); toast('บันทึกแล้ว'); route(); } catch (e) { fail(e); } } }, 'บันทึก'),
      !l.project_id ? h('button.btn', { onclick: async () => { try { const r = await post(`/leads/${l.id}/convert`, {}); d.close(); toast(`สร้าง ${r.customer_id} และ ${r.project_id} แล้ว`); go('#/projects/' + r.project_id); } catch (e) { fail(e); } } }, 'สร้างลูกค้าและโครงการ') : null)));
  const d = dialog(l.id, `${l.name} · ${l.area}`, content, null, true);
}

/* ---------- ลูกค้า ---------- */
const customerFields = [{ k: 'name', label: 'ชื่อบุคคล / นิติบุคคล', req: true, max: 160 }, { k: 'tax_id', label: 'เลขผู้เสียภาษี', half: true, max: 20 }, { k: 'branch', label: 'สาขา', half: true, hint: 'เช่น สำนักงานใหญ่' },
  { k: 'contact', label: 'ผู้ติดต่อ', half: true }, { k: 'phone', label: 'โทรศัพท์', type: 'tel', half: true }, { k: 'email', label: 'อีเมล', type: 'email' },
  { k: 'address', label: 'ที่อยู่ออกเอกสาร', type: 'textarea', max: 400 }, { k: 'note', label: 'หมายเหตุ', type: 'textarea', max: 500 }];
const editCustomer = (c, saved) => formDialog({ title: c ? 'แก้ไขลูกค้า ' + c.id : 'เพิ่มลูกค้า', sub: 'ตรงกับแท็บ "ลูกค้า" ในชีต', fields: customerFields, values: { ...(c || {}), _keep: c ? { id: c.id } : { token: newKey() } },
  submit: b => post('/customers', b), saved: r => { toast('บันทึกแล้ว ' + r.id); saved ? saved(r) : route(); } });
VIEWS.customers = async () => {
  let q = '', timer;
  const body = h('div');
  const load = async () => { const rows = await get('/customers?q=' + encodeURIComponent(q)); mount(body, table(['รหัส', 'ชื่อ', 'ผู้ติดต่อ', 'โทรศัพท์', 'โครงการ', 'ยอดอนุมัติ'], rows.map(c => ({ data: c,
    cells: [h('td', h('b.num', c.id)), h('td', c.name), h('td.hide-sm', c.contact || '-'), h('td.num', c.phone || '-'), h('td.num', String(c.project_count)), h('td.r.num', baht(c.won_total))] })), { onRow: c => customerDrawer(c.id) }) || empty('ยังไม่มีลูกค้า')); };
  mount(main, pageHead('ลูกค้า', 'ลูกค้าหนึ่งรายมีหลายโครงการได้ ใช้รหัสเดิมเมื่อมีงานใหม่', can('crm:edit') ? h('button.btn.pri', { onclick: () => editCustomer(null) }, icon('plus'), 'เพิ่มลูกค้า') : null),
    h('section.card', h('div.card-h', h('label.search', icon('search'), input({ type: 'search', placeholder: 'รหัส ชื่อ เบอร์ ผู้ติดต่อ', 'aria-label': 'ค้นหา', oninput: e => { q = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 250); } }))), body));
  await load();
};
async function customerDrawer(id) {
  const c = await get('/customers/' + id).catch(fail); if (!c) return;
  const d = dialog(c.id, c.name, h('div',
    h('dl.kv', h('dt', 'ผู้ติดต่อ'), h('dd', c.contact || '-'), h('dt', 'โทร'), h('dd', c.phone ? h('a', { href: 'tel:' + c.phone }, c.phone) : '-'), h('dt', 'อีเมล'), h('dd', c.email || '-'),
      h('dt', 'เลขผู้เสียภาษี'), h('dd', `${c.tax_id || '-'} ${c.branch ? '(' + c.branch + ')' : ''}`), h('dt', 'ที่อยู่ออกเอกสาร'), h('dd', c.address || '-'), c.note ? [h('dt', 'หมายเหตุ'), h('dd', c.note)] : null),
    h('div.section', h('h3', 'โครงการ', can('crm:edit') ? h('button.btn.sm', { onclick: () => { d.close(); editProject(null, { customer_id: c.id }); } }, icon('plus'), 'เพิ่มโครงการ') : null),
      c.projects.length ? h('div.list', c.projects.map(p => h('button.list-i', { type: 'button', onclick: () => go('#/projects/' + p.id) }, h('div.grow', h('b', `${p.id} · ${p.name}`), h('small', p.address || '')), badge(p.status)))) : empty('ยังไม่มีโครงการ'))),
    can('crm:edit') ? [h('button.btn', { onclick: () => { d.close(); editCustomer(c); } }, 'แก้ไขข้อมูลลูกค้า'), can('quotes:edit') ? h('a.btn.pri', { href: '#/quotes/new/' + c.id }, 'ใบเสนอราคาใหม่') : null] : null, true);
}

/* ---------- โครงการ ---------- */
async function editProject(p, defaults = {}) {
  const customers = can('crm:view') ? await get('/customers') : [];
  formDialog({ title: p ? 'แก้ไขโครงการ ' + p.id : 'เพิ่มโครงการ', sub: 'หนึ่งโครงการ = หนึ่งหน้างาน (เลขงาน) ใช้ผูกใบเสนอราคาและใบเบิก', values: { ...defaults, ...(p || {}), _keep: p ? { id: p.id } : { token: newKey() } },
    fields: [{ k: 'customer_id', label: 'ลูกค้า', type: 'select', opts: customers.map(c => [c.id, `${c.id} · ${c.name}`]) }, { k: 'name', label: 'ชื่อโครงการ', req: true },
      { k: 'system', label: 'ประเภทระบบหลัก', type: 'select', half: true, opts: [['', '—'], ...META.categories.map(c => [c.code, c.name])] }, { k: 'status', label: 'สถานะ', type: 'select', half: true, opts: META.project_status.map(s => [s, s]) },
      { k: 'address', label: 'ที่อยู่ติดตั้ง', type: 'textarea', max: 400 }, { k: 'map_link', label: 'ลิงก์แผนที่', type: 'url' },
      { k: 'coordinator', label: 'ผู้ประสานงาน', half: true }, { k: 'site_phone', label: 'โทรศัพท์หน้างาน', type: 'tel', half: true },
      { k: 'owner_id', label: 'ผู้ดูแลโครงการ', type: 'select', opts: [['', '—'], ...META.employees.map(e => [e.id, `${e.name} · ${e.duty}`])] },
      { k: 'start_date', label: 'วันเริ่ม', type: 'date', half: true }, { k: 'due_date', label: 'กำหนดส่ง', type: 'date', half: true }, { k: 'doc_link', label: 'ลิงก์เอกสาร (Drive)', type: 'url' }],
    submit: b => post('/projects', b), saved: r => { toast('บันทึกแล้ว ' + r.id); go('#/projects/' + r.id); } });
}
let projFilter = { q: '', status: '' };
VIEWS.projects = async id => {
  const body = h('div'); let timer;
  const load = async () => { const rows = await get(`/projects?q=${encodeURIComponent(projFilter.q)}&status=${encodeURIComponent(projFilter.status)}`); mount(body, table(['เลขงาน', 'โครงการ', 'ลูกค้า', 'ผู้ดูแล', 'กำหนดส่ง', 'สถานะ'], rows.map(p => ({ data: p,
    cells: [h('td', h('b.num', p.id)), h('td', p.name, h('div.small.mute', p.address || '')), h('td.hide-sm', p.customer_name), h('td.hide-sm', p.owner_name || '-'), h('td.num.hide-sm', thDate(p.due_date)), h('td', badge(p.status))] })),
    { onRow: p => projectDrawer(p.id) }) || empty('ไม่พบโครงการ')); };
  mount(main, pageHead('โครงการ', 'หน้างานทั้งหมด · เลขงานใช้ผูกใบเสนอราคา ใบเบิก และอุปกรณ์ติดตั้ง', can('crm:edit') ? h('button.btn.pri', { onclick: () => editProject(null) }, icon('plus'), 'เพิ่มโครงการ') : null),
    h('section.card', h('div.card-h', h('div.actions', { style: { flex: 1 } }, h('label.search', icon('search'), input({ type: 'search', value: projFilter.q, placeholder: 'เลขงาน ชื่อ ลูกค้า ที่อยู่', 'aria-label': 'ค้นหา',
      oninput: e => { projFilter.q = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 250); } })),
      select({ 'aria-label': 'สถานะ', style: { width: 'auto' }, onchange: e => { projFilter.status = e.target.value; load().catch(fail); } }, [['', 'ทุกสถานะ'], ...META.project_status.map(s => [s, s])], projFilter.status))), body));
  await load();
  if (id) projectDrawer(id);
};
async function projectDrawer(id) {
  const p = await get('/projects/' + id).catch(fail); if (!p) return;
  const sec = (title, list, act) => h('div.section', h('h3', title, act), list);
  const d = dialog(`${p.id} · ${p.name}`, p.customer_name, h('div',
    h('div.actions', badge(p.status), p.lead_id ? h('span.badge', 'จาก ' + p.lead_id) : null),
    h('dl.kv', { style: { marginTop: '12px' } }, h('dt', 'ที่อยู่'), h('dd', p.address || '-', p.map_link ? [' · ', h('a', { href: p.map_link, target: '_blank', rel: 'noopener noreferrer' }, 'แผนที่')] : null),
      h('dt', 'ผู้ประสานงาน'), h('dd', `${p.coordinator || '-'} ${p.site_phone ? '· ' + p.site_phone : ''}`), h('dt', 'ผู้ดูแล'), h('dd', p.owner_name || '-'),
      h('dt', 'ช่วงงาน'), h('dd', p.start_date || p.due_date ? `${thDate(p.start_date)} – ${thDate(p.due_date)}` : 'ยังไม่กำหนด'), p.doc_link ? [h('dt', 'เอกสาร'), h('dd', h('a', { href: p.doc_link, target: '_blank', rel: 'noopener noreferrer' }, 'เปิดลิงก์'))] : null),
    p.quotes ? sec('ใบเสนอราคา', p.quotes.length ? h('div.list', p.quotes.map(q => h('button.list-i', { type: 'button', onclick: () => go('#/quotes/' + q.id) }, h('div.grow', h('b', q.id), h('small', thDate(q.date))), h('span.num', baht(q.net)), badge(q.status)))) : empty('ยังไม่มี'),
      can('quotes:edit') ? h('a.btn.sm', { href: `#/quotes/new/${p.customer_id}/${p.id}` }, icon('plus'), 'สร้าง') : null) : null,
    sec('ใบเบิก', p.requisitions.length ? h('div.list', p.requisitions.map(r => h('button.list-i', { type: 'button', onclick: () => reqDrawer(r.id) }, h('div.grow', h('b', r.id), h('small', atText(r.created_at))), badge(r.status)))) : empty('ยังไม่มี'),
      can('req:create') && !['ส่งมอบ', 'ยกเลิก'].includes(p.status) ? h('a.btn.sm', { href: '#/reqs/new/' + p.id }, icon('plus'), 'ขอเบิกของ') : null),
    sec('วัสดุที่ใช้ไป (เบิก − คืน)', p.materials.length ? table(['สินค้า', 'จำนวน'], p.materials.map(m => ({ cells: [h('td', `${m.product_id} · ${m.product_name}`), h('td.r.num', `${qtyf(m.qty)} ${m.unit}`)] })), { cls: '' }) : empty('ยังไม่มีการเบิก')),
    sec('อุปกรณ์ติดตั้ง (S/N)', p.installs.length ? table(['สินค้า', 'S/N', 'จุด', 'สถานะ'], p.installs.map(i => ({ cells: [h('td', i.product_name), h('td.num', i.serial || '-'), h('td', i.spot || '-'), h('td', badge(i.status))] })), { cls: '' }) : empty('ยังไม่มี'),
      can('installs:edit') ? h('button.btn.sm', { onclick: () => { d.close(); installDialog(null, p.id); } }, icon('plus'), 'บันทึก') : null)),
    can('crm:edit') ? h('button.btn', { onclick: () => { d.close(); editProject(p); } }, 'แก้ไขโครงการ') : null, true);
}

/* ---------- ใบเสนอราคา ---------- */
let quoteFilter = '';
VIEWS.quotes = async (id, a, b) => {
  if (id === 'new') return quoteEditor(null, a, b);
  if (id) return quoteEditor(id);
  const rows = await get('/quotes' + (quoteFilter ? '?status=' + encodeURIComponent(quoteFilter) : ''));
  mount(main, pageHead('ใบเสนอราคา', 'ร่าง → ดูตัวอย่างก่อนออก PDF → ส่งแล้ว → ลูกค้าอนุมัติ', can('export') ? h('a.btn', { href: '/api/admin/export/ทะเบียนราคา.csv' }, icon('download'), 'CSV') : null,
    can('quotes:edit') ? h('a.btn.pri', { href: '#/quotes/new' }, icon('plus'), 'ใบเสนอราคาใหม่') : null),
    h('div.tabs', { role: 'tablist', style: { marginBottom: '14px' } }, [['', 'ทั้งหมด'], ...META.quote_status.map(s => [s, s])].map(([v, t]) =>
      h('button', { role: 'tab', 'aria-selected': String(quoteFilter === v), onclick: () => { quoteFilter = v; VIEWS.quotes().catch(fail); } }, t))),
    h('section.card', table(['เลขที่', 'วันที่', 'ลูกค้า', 'โครงการ', 'ยอดสุทธิ', 'สถานะ'], rows.map(q => ({ data: q, cells: [h('td', h('b.num', q.id)), h('td.num', thDate(q.date)), h('td', q.customer_name),
      h('td.hide-sm', q.project_name || '-'), h('td.r.num', money(q.net)), h('td', badge(q.status))] })), { onRow: q => go('#/quotes/' + q.id) }) || empty('ยังไม่มีใบเสนอราคา')));
};
async function quoteEditor(id, presetCustomer, presetProject) {
  const [customers, products, projects] = await Promise.all([get('/customers'), get('/products'), get('/projects')]);
  const q = id ? await get('/quotes/' + id) : { status: 'ร่าง', customer_id: presetCustomer || '', project_id: presetProject || '', vat_rate: META.vat_rate, payment_terms: null, note: '', date: META.today, valid_until: '', lines: [] };
  const editable = q.status === 'ร่าง' && can('quotes:edit');
  const st = { lines: q.lines.map(l => ({ ...l })), token: newKey() };
  if (!id && !st.lines.length) st.lines.push({ kind: 'อุปกรณ์', qty: 1, unit_price: 0, description: '', unit: '', product_id: '' });
  const err = h('p.err', { role: 'alert' });
  const cust = select({ 'aria-label': 'ลูกค้า', disabled: !editable, onchange: () => fillProjects() }, [['', '— เลือกลูกค้า —'], ...customers.map(c => [c.id, `${c.id} · ${c.name}`])], q.customer_id);
  const proj = select({ 'aria-label': 'โครงการ', disabled: !editable }, [], q.project_id);
  const fillProjects = () => { mount(proj, [['', '— ไม่ระบุโครงการ —'], ...projects.filter(p => p.customer_id === cust.value).map(p => [p.id, `${p.id} · ${p.name}`])].map(([k, t]) => h('option', { value: k, selected: k === (proj.value || q.project_id) }, t))); };
  fillProjects();
  const date = input({ type: 'date', value: q.date, disabled: !editable }), valid = input({ type: 'date', value: q.valid_until, disabled: !editable });
  const vatOpts = [...new Set([Number(META.vat_rate), Number(q.vat_rate), 0])].map(v => [v, v ? `VAT ${Math.round(v * 1000) / 10}%` : 'ไม่มี VAT']);
  const vat = select({ disabled: !editable, onchange: () => sum() }, vatOpts, q.vat_rate);
  const terms = h('textarea.in', { disabled: !editable, maxlength: 300, placeholder: 'ค่าเริ่มต้นจากหน้าตั้งค่า' }, q.payment_terms ?? '');
  const note = h('textarea.in', { disabled: !editable, maxlength: 1000 }, q.note || '');
  const totalsBox = h('dl.totals');
  const sum = () => {
    const sub = r2(st.lines.reduce((s, l) => s + r2((Number(l.qty) || 0) * (Number(l.unit_price) || 0)), 0)), net = r2(sub * (1 + Number(vat.value)));
    mount(totalsBox, h('dt', 'รวมก่อนภาษี'), h('dd', money(sub)), h('dt', `VAT ${Math.round(Number(vat.value) * 1000) / 10}%`), h('dd', money(net - sub)), h('dt.net', 'ยอดสุทธิ'), h('dd.net', money(net)));
  };
  const linesBody = h('tbody');
  const drawLines = () => {
    mount(linesBody, st.lines.map((l, i) => {
      const amt = h('td.amt', money(r2((Number(l.qty) || 0) * (Number(l.unit_price) || 0))));
      const upd = (k, v) => { l[k] = v; amt.textContent = money(r2((Number(l.qty) || 0) * (Number(l.unit_price) || 0))); sum(); };
      if (!editable) return h('tr', h('td.wide', h('b', l.description), h('div.small.mute', `${l.kind}${l.product_id ? ' · ' + l.product_id : ''}`)), h('td.num', `${qtyf(l.qty)} ${l.unit}`), h('td.num.hide-sm', money(l.unit_price)), amt);
      const desc = input({ value: l.description, placeholder: 'รายละเอียด', maxlength: 300, 'aria-label': 'รายละเอียด', oninput: e => upd('description', e.target.value) });
      const unit = input({ value: l.unit, placeholder: 'หน่วย', maxlength: 20, 'aria-label': 'หน่วย', oninput: e => upd('unit', e.target.value) });
      const price = input({ type: 'number', value: l.unit_price, step: '0.01', min: 0, 'aria-label': 'ราคาต่อหน่วย', oninput: e => upd('unit_price', e.target.value) });
      const pick = select({ 'aria-label': 'สินค้า', onchange: e => { const p = products.find(x => x.id === e.target.value); l.product_id = e.target.value;
        if (p) { l.description = p.name + (p.model ? ' รุ่น ' + p.model : ''); l.unit = p.unit; if (p.price_ref != null) l.unit_price = p.price_ref; l.kind = 'อุปกรณ์'; drawLines(); sum(); } } },
        [['', l.kind === 'อุปกรณ์' ? '— เลือกจากสินค้า —' : '— ไม่ผูกสินค้า —'], ...products.map(p => [p.id, `${p.id} · ${p.name}`])], l.product_id);
      return h('tr',
        h('td.wide', h('div.grid2', pick, select({ 'aria-label': 'ประเภท', onchange: e => upd('kind', e.target.value) }, META.line_kind.map(k => [k, k]), l.kind)), h('div', { style: { marginTop: '6px' } }, desc)),
        h('td', input({ type: 'number', value: l.qty, step: 'any', min: 0, 'aria-label': 'จำนวน', oninput: e => upd('qty', e.target.value) }), h('div', { style: { marginTop: '6px' } }, unit)),
        h('td', price), amt, h('td', h('button.btn.icon.ghost', { type: 'button', 'aria-label': 'ลบบรรทัด', onclick: () => { st.lines.splice(i, 1); drawLines(); sum(); } }, icon('x'))));
    }));
  };
  const save = async () => {
    err.textContent = '';
    try {
      const r = await post('/quotes', { id: id || undefined, token: st.token, customer_id: cust.value, project_id: proj.value || null, date: date.value, valid_until: valid.value, vat_rate: Number(vat.value),
        payment_terms: terms.value || undefined, note: note.value, lines: st.lines.map(({ description, unit, qty, unit_price, kind, product_id }) => ({ description, unit, qty, unit_price, kind, product_id: product_id || null })) });
      toast('บันทึกร่าง ' + r.id + ' แล้ว'); if (!id) go('#/quotes/' + r.id); else quoteEditor(id).catch(fail); return r.id;
    } catch (x) { err.textContent = x.message; return null; }
  };
  const move = async (s, label) => { try { await post(`/quotes/${id}/status`, { status: s }); toast(label); quoteEditor(id).catch(fail); } catch (e) { fail(e); } };
  const MOVE_BTN = { 'ส่งแล้ว': ['ส่งให้ลูกค้าแล้ว', 'pri'], 'อนุมัติ': ['ลูกค้าอนุมัติ', 'ok'], 'ยกเลิก': ['ยกเลิก', 'danger'], 'ร่าง': ['กลับเป็นร่าง (แก้ไข)', ''] };
  sum(); drawLines();
  mount(main,
    pageHead(id ? `ใบเสนอราคา ${q.id}` : 'ใบเสนอราคาใหม่', id ? `${q.customer_name}${q.project_name ? ' · ' + q.project_name : ''}` : 'เลือกลูกค้าแล้วเพิ่มรายการ ราคาขายอ้างอิงเติมให้อัตโนมัติ แก้ได้',
      h('a.btn', { href: '#/quotes' }, icon('back'), 'รายการ'), id ? h('a.btn', { href: `/admin/quotes/${q.id}/print`, target: '_blank', rel: 'noopener' }, icon('printer'), 'ดูตัวอย่าง / PDF') : null,
      editable ? h('button.btn.pri', { onclick: save }, 'บันทึกร่าง') : null),
    id ? h('div.steps-mini', ['ร่าง', 'ส่งแล้ว', 'อนุมัติ'].map((s, i, arr) => h('span', { class: q.status === s ? 'on' : arr.indexOf(q.status) > i ? 'done' : '' }, s)), q.status === 'ยกเลิก' ? badge('ยกเลิก') : null) : null,
    h('div.row', { style: { marginTop: '12px' } },
      h('section.card', h('div.card-b', field('ลูกค้า', cust), field('โครงการ', proj), h('div.grid2', field('วันที่', date), field('ยืนราคาถึง', valid, '(ว่าง = ตามตั้งค่า)')))),
      h('section.card', h('div.card-b', field('ภาษี', vat), field('เงื่อนไขชำระ', terms), field('หมายเหตุบนเอกสาร', note)))),
    h('section.card', h('div.card-h', h('h2', 'รายการ'), editable ? h('div.actions',
      h('button.btn.sm', { onclick: () => { st.lines.push({ kind: 'อุปกรณ์', qty: 1, unit_price: 0, description: '', unit: '', product_id: '' }); drawLines(); } }, icon('plus'), 'อุปกรณ์'),
      h('button.btn.sm', { onclick: () => { st.lines.push({ kind: 'ค่าแรง', qty: 1, unit_price: 0, description: 'ค่าแรงติดตั้ง', unit: 'จุด', product_id: '' }); drawLines(); sum(); } }, icon('plus'), 'ค่าแรง / บริการ')) : null),
      h('div.card-b', h('div.table-wrap', h('table.lines', h('thead', h('tr', h('th', 'รายละเอียด'), h('th', 'จำนวน / หน่วย'), h('th', 'ราคาต่อหน่วย'), h('th.r', 'จำนวนเงิน'), editable ? h('th') : null)), linesBody)), totalsBox, err)),
    id && can('quotes:edit') && q.moves.length ? h('section.card', { style: { marginTop: '16px' } }, h('div.card-h', h('div', h('h2', 'ขั้นต่อไป'), h('p', q.status === 'ร่าง' ? 'ตรวจหน้าตาด้วย "ดูตัวอย่าง / PDF" ก่อนกดส่ง เมื่อส่งแล้วชื่อลูกค้าบนเอกสารจะถูกล็อก' : 'บันทึกคำตอบของลูกค้า'))),
      h('div.card-b', h('div.moves', q.moves.map(s => h('button.btn', { class: MOVE_BTN[s][1], onclick: () => move(s, `${q.id}: ${s}`) }, MOVE_BTN[s][0])),
        h('button.btn', { onclick: async () => { try { const r = await post(`/quotes/${id}/copy`, {}); toast('คัดลอกเป็น ' + r.id); go('#/quotes/' + r.id); } catch (e) { fail(e); } } }, icon('copy'), 'คัดลอกเป็นฉบับใหม่')))) : null);
}

/* ---------- ใบเบิก ---------- */
let reqFilter = '';
VIEWS.reqs = async (id, projectId) => {
  if (id === 'new') return reqForm(projectId);
  const rows = await get('/requisitions' + (reqFilter ? '?status=' + encodeURIComponent(reqFilter) : ''));
  mount(main, pageHead('ใบเบิก', can('req:all') || can('req:approve') ? 'ขอ → อนุมัติ → จ่ายของ (ตัดสต็อกตอนจ่ายจริง)' : 'ใบเบิกของฉัน', can('req:create') ? h('a.btn.pri', { href: '#/reqs/new' }, icon('plus'), 'ขอเบิกของ') : null),
    h('div.tabs', { role: 'tablist', style: { marginBottom: '14px' } }, [['', 'ทั้งหมด'], ...META.req_status.map(s => [s, s])].map(([v, t]) =>
      h('button', { role: 'tab', 'aria-selected': String(reqFilter === v), onclick: () => { reqFilter = v; VIEWS.reqs().catch(fail); } }, t))),
    h('section.card', table(['เลขที่', 'ขอเมื่อ', 'โครงการ', 'ผู้ขอ', 'จุดเก็บ', 'สถานะ'], rows.map(r => ({ data: r, cells: [h('td', h('b.num', r.id)), h('td.num', atText(r.created_at)),
      h('td', `${r.project_id} · ${r.project_name}`), h('td.hide-sm', r.requester_name || r.requester_username), h('td.hide-sm', r.location_name), h('td', badge(r.status))] })), { onRow: r => reqDrawer(r.id) }) || empty('ไม่มีใบเบิก')));
  if (id) reqDrawer(id);
};
async function reqForm(projectId) {
  const [projects, products] = await Promise.all([get('/projects?open=1'), get('/products')]);
  const locs = META.locations.filter(l => l.active);
  const st = { lines: [{ product_id: '', qty: '' }], token: newKey() };
  const err = h('p.err', { role: 'alert' });
  const proj = select({ 'aria-label': 'โครงการ' }, [['', '— เลือกเลขงาน —'], ...projects.map(p => [p.id, `${p.id} · ${p.name} (${p.customer_name})`])], projectId);
  const loc = select({ 'aria-label': 'จุดเก็บ', onchange: () => draw() }, locs.map(l => [l.id, `${l.id} · ${l.name}`]), locs[0]?.id);
  const need = input({ type: 'date', min: META.today }), note = h('textarea.in', { maxlength: 300, placeholder: 'เช่น เดินสายชั้น 3 ห้อง 301–310' });
  const body = h('tbody');
  const draw = () => mount(body, st.lines.map((l, i) => {
    const p = products.find(x => x.id === l.product_id), have = p ? (p.by_location[loc.value] || 0) : null;
    return h('tr', h('td.wide', select({ 'aria-label': 'สินค้า', onchange: e => { l.product_id = e.target.value; draw(); } }, [['', '— เลือกสินค้า —'], ...products.map(x => [x.id, `${x.id} · ${x.name} (${x.unit})`])], l.product_id),
      p ? h('div.stock-pill', { class: have < (Number(l.qty) || 0) ? 'low' : '' }, `มีที่ ${locName(loc.value)}: ${qtyf(have)} ${p.unit}`) : null),
      h('td', input({ type: 'number', step: 'any', min: 0, value: l.qty, placeholder: p ? p.unit : 'จำนวน', 'aria-label': 'จำนวน', oninput: e => { l.qty = e.target.value; } })),
      h('td', h('button.btn.icon.ghost', { type: 'button', 'aria-label': 'ลบบรรทัด', onclick: () => { st.lines.splice(i, 1); if (!st.lines.length) st.lines.push({ product_id: '', qty: '' }); draw(); } }, icon('x'))));
  }));
  draw();
  const submit = async e => {
    e.preventDefault(); err.textContent = '';
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      const r = await post('/requisitions', { token: st.token, project_id: proj.value, location_id: loc.value, need_date: need.value, note: note.value, lines: st.lines.filter(l => l.product_id).map(l => ({ product_id: l.product_id, qty: Number(l.qty) })) });
      toast('ส่งใบเบิก ' + r.id + ' แล้ว รอการอนุมัติ'); go('#/reqs/' + r.id);
    } catch (x) { err.textContent = x.message; if (btn) btn.disabled = false; }
  };
  mount(main, pageHead('ขอเบิกของ', 'ผูกกับเลขงาน · สต็อกถูกตัดเมื่อคลังจ่ายของจริงเท่านั้น', h('a.btn', { href: '#/reqs' }, icon('back'), 'ใบเบิก')),
    h('form', { onsubmit: submit, novalidate: true },
      h('section.card', h('div.card-b', field('โครงการ (เลขงาน)', proj), h('div.grid2', field('เบิกจาก', loc), field('วันที่ต้องใช้', need, '(ไม่บังคับ)')))),
      h('section.card', { style: { marginTop: '12px' } }, h('div.card-h', h('h2', 'รายการ'), h('button.btn.sm', { type: 'button', onclick: () => { st.lines.push({ product_id: '', qty: '' }); draw(); } }, icon('plus'), 'เพิ่มบรรทัด')),
        h('div.card-b', h('table.lines', h('thead', h('tr', h('th', 'สินค้า'), h('th', 'จำนวน'), h('th'))), body), field('หมายเหตุ', note), err,
          h('button.btn.pri', { type: 'submit', style: { width: '100%', height: '44px' } }, 'ส่งใบเบิก')))));
}
async function reqDrawer(id) {
  const r = await get('/requisitions/' + id).catch(fail); if (!r) return;
  const own = r.requester_user === ME.user.id || r.requester_username === ME.user.username;
  const reason = input({ placeholder: 'เหตุผล (จำเป็นเมื่อไม่อนุมัติ / ยกเลิก)', maxlength: 300 });
  const issueQty = {};
  const act = async (path, body, msg) => { try { await post(`/requisitions/${r.id}/${path}`, body); d.close(); toast(msg); route(); } catch (e) { fail(e); } };
  const lines = table(['สินค้า', 'ขอ', r.status === 'จ่ายแล้ว' ? 'จ่ายจริง' : 'มีที่จุดเก็บ', ...(r.status === 'อนุมัติ' && can('req:issue') ? ['จ่าย'] : [])], r.lines.map(l => ({ cells: [
    h('td', `${l.product_id} · ${l.product_name}`), h('td.r.num', `${qtyf(l.qty)} ${l.unit}`),
    h('td.r.num', { class: r.status !== 'จ่ายแล้ว' && l.at_location < l.qty ? 'bad' : '' }, r.status === 'จ่ายแล้ว' ? `${qtyf(l.issued)} ${l.unit}` : `${qtyf(l.at_location)} ${l.unit}`),
    r.status === 'อนุมัติ' && can('req:issue') ? h('td', issueQty[l.product_id] = input({ type: 'number', step: 'any', min: 0, max: l.qty, value: Math.min(l.qty, Math.max(0, l.at_location)), style: { width: '96px' }, 'aria-label': 'จำนวนจ่าย ' + l.product_name })) : null] })), { cls: '' });
  const btns = [];
  if (r.status === 'รออนุมัติ' && can('req:approve') && !own) btns.push(h('button.btn.ok', { onclick: () => act('approve', { reason: reason.value }, r.id + ' อนุมัติแล้ว') }, 'อนุมัติ'), h('button.btn.danger', { onclick: () => act('reject', { reason: reason.value }, r.id + ' ไม่อนุมัติ') }, 'ไม่อนุมัติ'));
  if (r.status === 'อนุมัติ' && can('req:issue')) btns.push(h('button.btn.pri', { onclick: () => act('issue', { lines: Object.entries(issueQty).map(([product_id, el]) => ({ product_id, qty: Number(el.value) })) }, r.id + ' จ่ายของแล้ว ตัดสต็อกเรียบร้อย') }, 'จ่ายของ (ตัดสต็อก)'));
  if (['รออนุมัติ', 'อนุมัติ'].includes(r.status) && (own || can('req:approve'))) btns.push(h('button.btn', { onclick: () => act('cancel', { reason: reason.value }, r.id + ' ยกเลิกแล้ว') }, 'ยกเลิกใบเบิก'));
  const d = dialog(r.id, `${r.project_id} · ${r.project_name} · ${r.customer_name}`, h('div',
    h('div.steps-mini', ['รออนุมัติ', 'อนุมัติ', 'จ่ายแล้ว'].map((s, i, a) => h('span', { class: r.status === s ? 'on' : a.indexOf(r.status) > i ? 'done' : '' }, s)), ['ไม่อนุมัติ', 'ยกเลิก'].includes(r.status) ? badge(r.status) : null),
    h('dl.kv', { style: { marginTop: '12px' } }, h('dt', 'ผู้ขอ'), h('dd', `${r.requester_name || r.requester_username} · ${atText(r.created_at)}`), h('dt', 'เบิกจาก'), h('dd', r.location_name),
      h('dt', 'ต้องใช้'), h('dd', thDate(r.need_date)), r.note ? [h('dt', 'หมายเหตุ'), h('dd', r.note)] : null,
      r.approved_by_name ? [h('dt', r.status === 'ไม่อนุมัติ' ? 'ไม่อนุมัติโดย' : 'อนุมัติโดย'), h('dd', `${r.approved_by_name} · ${atText(r.approved_at)}`)] : null,
      r.issued_by_name ? [h('dt', 'จ่ายโดย'), h('dd', `${r.issued_by_name} · ${atText(r.issued_at)}`)] : null, r.reason ? [h('dt', 'เหตุผล'), h('dd', r.reason)] : null),
    h('div.section', h('h3', 'รายการ'), lines, r.status === 'อนุมัติ' && can('req:issue') ? h('p.small.mute', 'แก้จำนวนจ่ายได้ถ้าจ่ายไม่ครบ ระบบไม่ให้จ่ายเกินของที่มีในจุดเก็บนี้') : null),
    r.status === 'รออนุมัติ' && own ? h('p.small.mute', { style: { marginTop: '12px' } }, 'รอหัวหน้าหรือผู้จัดการอนุมัติ (อนุมัติใบเบิกของตัวเองไม่ได้)') : null,
    btns.length ? h('div.section', h('h3', 'ขั้นต่อไป'), btns.some(b => /ไม่อนุมัติ|ยกเลิก/.test(b.textContent)) ? reason : null, h('div.moves', btns)) : null), null, true);
}

/* ---------- สินค้า & สต็อก ---------- */
let stockTab = 'products', stockQ = { q: '', category: '', status: '' };
VIEWS.stock = async () => {
  const body = h('div'); let timer;
  const load = async () => {
    if (stockTab === 'moves') {
      const rows = await get('/movements');
      return mount(body, table(['วันที่', 'เอกสาร', 'สินค้า', 'ประเภท', 'จำนวน', 'จุดเก็บ', 'หน้างาน'], rows.map(m => ({ cells: [h('td.num', thDate(m.date)), h('td.num', m.doc_no), h('td', `${m.product_id} · ${m.product_name}`),
        h('td', h('span.badge', { class: m.type === 'รับเข้า' ? 'ok' : 'info' }, m.type)), h('td.r.num', `${qtyf(m.qty)} ${m.unit}`), h('td.hide-sm', m.location_name), h('td.hide-sm', m.site_label || '-')] }))) || empty('ยังไม่มีความเคลื่อนไหว'));
    }
    const rows = await get(`/products?q=${encodeURIComponent(stockQ.q)}&category=${stockQ.category}&status=${encodeURIComponent(stockQ.status)}`);
    mount(body, table(['รหัส', 'ชื่ออุปกรณ์ / รุ่น', 'คงเหลือ', 'ใช้ได้', 'จุดสั่งซื้อ', 'สถานะ', ...(can('price:view') ? ['ราคาขาย'] : []), ...(can('cost:view') ? ['มูลค่าทุน'] : [])], rows.map(p => ({ data: p, cells: [
      h('td', h('b.num', p.id)), h('td', p.name, h('div.small.mute', [p.brand, p.model].filter(Boolean).join(' · '))), h('td.r.num', `${qtyf(p.balance)} ${p.unit}`), h('td.r.num.hide-sm', qtyf(p.available)),
      h('td.r.num.hide-sm', qtyf(p.reorder_point)), h('td', badge(p.status)), can('price:view') ? h('td.r.num.hide-sm', money(p.price_ref)) : null, can('cost:view') ? h('td.r.num.hide-sm', money(p.stock_value)) : null] })),
      { onRow: p => productDrawer(p.id) }) || empty('ไม่พบสินค้า'));
  };
  mount(main, pageHead('สินค้า & สต็อก', 'คงเหลือ = รับเข้า − เบิกออก (สูตรเดียวกับชีต) · ใช้ได้ = คงเหลือ − ที่อนุมัติแล้วรอจ่าย',
    can('export') ? h('a.btn', { href: '/api/admin/export/สินค้า.csv' }, icon('download'), 'CSV') : null,
    can('stock:receive') ? h('button.btn', { onclick: () => receiptDialog() }, icon('box'), 'รับสินค้าเข้า') : null,
    can('products:edit') ? h('button.btn.pri', { onclick: () => productDialog(null) }, icon('plus'), 'เพิ่มสินค้า') : null),
    h('div.tabs', { role: 'tablist', style: { marginBottom: '14px' } }, [['products', 'สินค้า'], ['moves', 'รับ / เบิก ล่าสุด']].map(([v, t]) => h('button', { role: 'tab', 'aria-selected': String(stockTab === v), onclick: () => { stockTab = v; VIEWS.stock().catch(fail); } }, t))),
    h('section.card', stockTab === 'products' ? h('div.card-h', h('div.actions', { style: { flex: 1 } },
      h('label.search', icon('search'), input({ type: 'search', value: stockQ.q, placeholder: 'รหัส ชื่อ ยี่ห้อ รุ่น', 'aria-label': 'ค้นหา', oninput: e => { stockQ.q = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 250); } })),
      select({ 'aria-label': 'หมวด', style: { width: 'auto' }, onchange: e => { stockQ.category = e.target.value; load().catch(fail); } }, [['', 'ทุกหมวด'], ...META.categories.map(c => [c.code, c.name])], stockQ.category),
      select({ 'aria-label': 'สถานะ', style: { width: 'auto' }, onchange: e => { stockQ.status = e.target.value; load().catch(fail); } }, [['', 'ทุกสถานะ'], ['ถึงจุดสั่งซื้อ', 'ถึงจุดสั่งซื้อ'], ['ติดลบ', 'ติดลบ'], ['ปกติ', 'ปกติ']], stockQ.status))) : null, body));
  await load();
};
async function productDrawer(id) {
  const p = await get('/products/' + id).catch(fail); if (!p) return;
  const d = dialog(`${p.id} · ${p.name}`, `${p.category_name}${p.brand ? ' · ' + p.brand : ''}${p.model ? ' · ' + p.model : ''}`, h('div',
    h('div.kpis', { style: { gridTemplateColumns: 'repeat(3,minmax(0,1fr))' } }, [['คงเหลือ', p.balance], ['รออนุมัติจ่าย', p.reserved], ['ใช้ได้', p.available]].map(([t, v]) => h('div.kpi', h('span', t), h('strong.num', qtyf(v)), h('em', p.unit)))),
    h('dl.kv', h('dt', 'สถานะ'), h('dd', badge(p.status)), h('dt', 'จุดสั่งซื้อ'), h('dd', `${qtyf(p.reorder_point)} ${p.unit}`), h('dt', 'สเปก'), h('dd', p.spec || '-'), h('dt', 'ผู้จำหน่ายหลัก'), h('dd', p.supplier_name || '-'),
      p.price_ref != null ? [h('dt', 'ราคาขายอ้างอิง'), h('dd', money(p.price_ref))] : null, p.cost_ref != null ? [h('dt', 'ต้นทุนอ้างอิง'), h('dd', money(p.cost_ref))] : null),
    h('div.section', h('h3', 'คงเหลือแต่ละจุดเก็บ'), Object.keys(p.by_location).length ? table(['จุดเก็บ', 'คงเหลือ'], Object.entries(p.by_location).map(([l, n]) => ({ cells: [h('td', `${l} · ${locName(l)}`), h('td.r.num', `${qtyf(n)} ${p.unit}`)] })), { cls: '' }) : empty('ยังไม่มีของ')),
    h('div.section', h('h3', 'ความเคลื่อนไหวล่าสุด'), table(['วันที่', 'เอกสาร', 'ประเภท', 'จำนวน'], p.movements.slice(0, 30).map(m => ({ cells: [h('td.num', thDate(m.date)), h('td.num', m.doc_no), h('td', m.type), h('td.r.num', qtyf(m.qty))] })), { cls: '' }) || empty('ยังไม่มี'))),
    can('products:edit') ? h('button.btn', { onclick: () => { d.close(); productDialog(p); } }, 'แก้ไขสินค้า') : null, true);
}
function productDialog(p) {
  formDialog({ title: p ? 'แก้ไข ' + p.id : 'เพิ่มสินค้า', sub: p ? 'จำนวนคงเหลือแก้ที่นี่ไม่ได้ ใช้ "รับสินค้าเข้า" หรือใบเบิก' : 'รหัสสร้างจากหมวด เช่น LAN-0001 · หนึ่งรหัสต่อหนึ่งรุ่นต่อหนึ่งหน่วยนับ',
    values: { ...(p || { reorder_point: 0 }), _keep: p ? { id: p.id } : {} },
    fields: [{ k: 'category', label: 'หมวด', type: 'select', half: true, opts: META.categories.map(c => [c.code, `${c.code} · ${c.name}`]) }, { k: 'unit', label: 'หน่วย', req: true, half: true, hint: 'เช่น เมตร ตัว ชุด' },
      { k: 'name', label: 'ชื่ออุปกรณ์ / รุ่น', req: true, max: 160 }, { k: 'brand', label: 'ยี่ห้อ', half: true }, { k: 'model', label: 'รุ่นผู้ผลิต', half: true },
      { k: 'spec', label: 'สเปกทางเทคนิค', type: 'textarea', max: 300, hint: 'เช่น Cat6 UTP, จำนวนคอร์ไฟเบอร์' }, { k: 'reorder_point', label: 'จุดสั่งซื้อ', type: 'number', step: 'any', half: true },
      { k: 'supplier_id', label: 'ผู้จำหน่ายหลัก', type: 'select', half: true, opts: [['', '—'], ...META.suppliers.map(s => [s.id, s.name])] },
      ...(can('cost:view') ? [{ k: 'cost_ref', label: 'ต้นทุนอ้างอิงต่อหน่วย', type: 'number', step: '0.01', half: true }] : []), ...(can('price:view') ? [{ k: 'price_ref', label: 'ราคาขายอ้างอิงต่อหน่วย', type: 'number', step: '0.01', half: true }] : []),
      { k: 'active', label: 'ใช้งาน (เลิกใช้ = ไม่แสดงให้เลือก)', type: 'check', value: true }],
    submit: b => post('/products', b), saved: r => { toast('บันทึกแล้ว ' + r.id); route(); } });
}
async function receiptDialog() {
  const [products, projects] = await Promise.all([get('/products'), get('/projects')]);
  const st = { lines: [{ product_id: '', qty: '', unit_cost: '' }], token: newKey() };
  const err = h('p.err', { role: 'alert' });
  const src = select({ onchange: () => { supWrap.hidden = src.value !== 'purchase'; projWrap.hidden = src.value !== 'return'; } }, [['purchase', 'ซื้อเข้า'], ['opening', 'ยอดตั้งต้น (ครั้งเดียวต่อสินค้าต่อจุดเก็บ)'], ['return', 'คืนของจากหน้างาน']], 'purchase');
  const loc = select({}, META.locations.filter(l => l.active).map(l => [l.id, `${l.id} · ${l.name}`]));
  const sup = select({}, [['', '—'], ...META.suppliers.map(s => [s.id, s.name])]), supWrap = field('ผู้จำหน่าย', sup);
  const proj = select({}, [['', '— เลือกโครงการ —'], ...projects.map(p => [p.id, `${p.id} · ${p.name}`])]), projWrap = field('คืนจากโครงการ', proj); projWrap.hidden = true;
  const date = input({ type: 'date', value: META.today, max: META.today }), evid = input({ type: 'url', placeholder: 'https://… (ใบส่งของ / รูป)' }), note = input({ maxlength: 300 });
  const body = h('tbody');
  const draw = () => mount(body, st.lines.map((l, i) => h('tr',
    h('td.wide', select({ 'aria-label': 'สินค้า', onchange: e => { l.product_id = e.target.value; } }, [['', '— เลือกสินค้า —'], ...products.map(p => [p.id, `${p.id} · ${p.name} (${p.unit})`])], l.product_id)),
    h('td', input({ type: 'number', step: 'any', min: 0, value: l.qty, placeholder: 'จำนวน', 'aria-label': 'จำนวน', oninput: e => { l.qty = e.target.value; } })),
    can('cost:view') ? h('td', input({ type: 'number', step: '0.01', min: 0, value: l.unit_cost, placeholder: 'ทุน/หน่วย', 'aria-label': 'ต้นทุนต่อหน่วย', oninput: e => { l.unit_cost = e.target.value; } })) : null,
    h('td', h('button.btn.icon.ghost', { type: 'button', 'aria-label': 'ลบ', onclick: () => { st.lines.splice(i, 1); if (!st.lines.length) st.lines.push({ product_id: '', qty: '', unit_cost: '' }); draw(); } }, icon('x'))))));
  draw();
  const f = h('form', { id: 'rc-form', novalidate: true, onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    try {
      const r = await post('/receipts', { token: st.token, source: src.value, location_id: loc.value, supplier_id: src.value === 'purchase' ? sup.value : '', project_id: src.value === 'return' ? proj.value : '', date: date.value,
        evidence: evid.value, note: note.value, lines: st.lines.filter(l => l.product_id).map(l => ({ product_id: l.product_id, qty: Number(l.qty), unit_cost: l.unit_cost === '' ? null : Number(l.unit_cost) })) });
      d.close(); toast('บันทึกรับเข้า ' + r.doc + ' แล้ว'); route();
    } catch (x) { err.textContent = x.message; }
  } }, h('div.grid2', field('ประเภท', src), field('เข้าที่จุดเก็บ', loc)), h('div.grid2', supWrap, field('วันที่', date)), projWrap,
    h('div.fld', h('span', 'รายการ'), h('table.lines', body), h('button.btn.sm', { type: 'button', onclick: () => { st.lines.push({ product_id: '', qty: '', unit_cost: '' }); draw(); } }, icon('plus'), 'เพิ่มบรรทัด')),
    field('ลิงก์หลักฐาน', evid, '(ไม่บังคับ)'), field('หมายเหตุ', note), err);
  const d = dialog('รับสินค้าเข้า', 'ม้วนสายให้แปลงเป็นเมตรก่อนลงรับ ถ้าเบิกเป็นเมตร', f, [h('button.btn', { type: 'button', onclick: () => d.close() }, 'ยกเลิก'), h('button.btn.pri', { type: 'submit', form: 'rc-form' }, 'บันทึกรับเข้า')], true);
}

/* ---------- อุปกรณ์ติดตั้ง ---------- */
async function installDialog(row, projectId) {
  const [projects, products] = await Promise.all([get('/projects'), get('/products')]);
  formDialog({ title: row ? 'แก้ไข ' + row.id : 'บันทึกอุปกรณ์ติดตั้ง', sub: 'S/N + เลขใบเบิก ใช้ย้อนตรวจประกัน', values: { project_id: projectId, install_date: META.today, ...(row || {}), _keep: row ? { id: row.id } : {} },
    fields: [{ k: 'project_id', label: 'โครงการ', type: 'select', opts: projects.map(p => [p.id, `${p.id} · ${p.name}`]) }, { k: 'product_id', label: 'สินค้า', type: 'select', opts: products.map(p => [p.id, `${p.id} · ${p.name}`]) },
      { k: 'serial', label: 'เลขประจำเครื่อง (S/N)', half: true, max: 80 }, { k: 'spot', label: 'จุดติดตั้ง', half: true, hint: 'เช่น หน้าประตู' }, { k: 'install_date', label: 'วันที่ติดตั้ง', type: 'date', half: true },
      { k: 'warranty_end', label: 'สิ้นสุดประกัน', type: 'date', half: true }, { k: 'req_doc_no', label: 'เลขเอกสารเบิก', half: true, hint: 'RQ-…' }, { k: 'status', label: 'สถานะ', type: 'select', half: true, opts: META.install_status.map(s => [s, s]) },
      { k: 'tech_id', label: 'ช่าง', type: 'select', opts: [['', '— ตัวฉัน —'], ...META.employees.map(e => [e.id, e.name])] }, { k: 'link', label: 'ลิงก์รูป / ผลทดสอบ', type: 'url' }],
    submit: b => post('/installs', b), saved: r => { toast('บันทึกแล้ว ' + r.id); route(); } });
}
VIEWS.installs = async () => {
  let q = '', timer; const body = h('div');
  const load = async () => { const rows = await get('/installs?q=' + encodeURIComponent(q)); mount(body, table(['รหัส', 'โครงการ', 'สินค้า', 'S/N', 'จุด', 'ประกันถึง', 'สถานะ'], rows.map(i => ({ data: i, cells: [h('td', h('b.num', i.id)),
    h('td', `${i.project_id} · ${i.project_name}`), h('td', i.product_name), h('td.num', i.serial || '-'), h('td.hide-sm', i.spot || '-'), h('td.num.hide-sm', thDate(i.warranty_end)), h('td', badge(i.status))] })),
    { onRow: can('installs:edit') ? i => installDialog(i) : null }) || empty('ยังไม่มีรายการ')); };
  mount(main, pageHead('อุปกรณ์ติดตั้ง', 'หนึ่งเครื่องต่อจุดติดตั้ง · ค้นจาก S/N ได้', can('installs:edit') ? h('button.btn.pri', { onclick: () => installDialog(null) }, icon('plus'), 'บันทึก') : null),
    h('section.card', h('div.card-h', h('label.search', icon('search'), input({ type: 'search', placeholder: 'S/N รหัส จุด สินค้า', 'aria-label': 'ค้นหา', oninput: e => { q = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 250); } }))), body));
  await load();
};

/* ---------- ผลงานหน้าเว็บ ---------- */
VIEWS.portfolio = async () => {
  const rows = await get('/portfolio');
  const upd = async (p, body, msg) => { try { await post('/portfolio/' + p.id, body); toast(msg); route(); } catch (e) { fail(e); } };
  mount(main, pageHead('ผลงานหน้าเว็บ', 'รูปจริงจากหน้างาน แสดงในหัวข้อ "ผลงานจริง" บนหน้าเว็บ', h('button.btn.pri', { onclick: portfolioDialog }, icon('plus'), 'เพิ่มผลงาน')),
    rows.length ? h('div.pf', rows.map(p => h('article', h('img', { src: p.image, alt: p.title, loading: 'lazy' }), h('div', h('b', p.title), h('span.small.mute', `${META.service_th[p.service]}${p.place ? ' · ' + p.place : ''}`),
      h('div.actions', p.published ? h('span.badge.ok', 'แสดงบนเว็บ') : h('span.badge', 'ซ่อน'), h('button.btn.sm', { onclick: () => upd(p, { published: !p.published }, p.published ? 'ซ่อนแล้ว' : 'แสดงแล้ว') }, p.published ? 'ซ่อน' : 'แสดง'),
        h('button.btn.sm.danger', { onclick: e => { if (e.target.dataset.sure) upd(p, { delete: true }, 'ลบแล้ว'); else { e.target.dataset.sure = '1'; e.target.textContent = 'กดอีกครั้งเพื่อลบ'; } } }, 'ลบ')))))) : empty('ยังไม่มีผลงาน'));
};
function portfolioDialog() {
  let dataUrl = '';
  const err = h('p.err', { role: 'alert' }), prev = h('img.preview', { hidden: true, alt: '' });
  const file = input({ type: 'file', accept: 'image/jpeg,image/png,image/webp', onchange: async e => {
    err.textContent = ''; dataUrl = '';
    const fl = e.target.files[0]; if (!fl) return;
    try {
      // re-encode in the browser: max 1600 px, strips camera metadata (GPS) and anything hidden in the file
      const bmp = await createImageBitmap(fl), s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      for (const qy of [0.85, 0.75, 0.6]) { dataUrl = c.toDataURL('image/webp', qy); if (!dataUrl.startsWith('data:image/webp')) dataUrl = c.toDataURL('image/jpeg', qy); if (dataUrl.length < 1_900_000) break; }
      prev.src = dataUrl; prev.hidden = false;
    } catch { err.textContent = 'เปิดรูปนี้ไม่ได้ ลองรูปอื่น'; }
  } });
  const svc = select({}, META.services.map(s => [s, META.service_th[s]])), title = input({ maxlength: 120 }), place = input({ maxlength: 100 }), cap = input({ maxlength: 300 });
  const f = h('form', { id: 'pf-form', novalidate: true, onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (!dataUrl) { err.textContent = 'กรุณาเลือกรูป'; return; }
    try { await post('/portfolio', { image: dataUrl, service: svc.value, title: title.value, place: place.value, caption: cap.value }); d.close(); toast('เพิ่มผลงานแล้ว'); route(); } catch (x) { err.textContent = x.message; }
  } }, field('รูป', file, '(ระบบย่อเหลือไม่เกิน 1600 px และลบข้อมูลตำแหน่งในรูป)'), prev, h('div.grid2', field('บริการ', svc), field('สถานที่', place, '(เช่น บางนา)')), field('ชื่อผลงาน', title), field('คำอธิบาย', cap), err);
  const d = dialog('เพิ่มผลงาน', 'ใช้รูปงานจริงที่ลูกค้าอนุญาตให้เผยแพร่', f, [h('button.btn', { type: 'button', onclick: () => d.close() }, 'ยกเลิก'), h('button.btn.pri', { type: 'submit', form: 'pf-form' }, 'เพิ่ม')]);
}

/* ---------- ข้อมูลหลัก ---------- */
const MASTER = {
  employees: { title: 'ทีมงาน', key: 'id', cols: [['id', 'รหัส'], ['name', 'ชื่อแสดงผล'], ['duty', 'หน้าที่'], ['phone', 'โทรศัพท์งาน'], ['status', 'สถานะ']],
    fields: () => [{ k: 'name', label: 'ชื่อแสดงผล', req: true }, { k: 'duty', label: 'หน้าที่', half: true }, { k: 'status', label: 'สถานะ', type: 'select', half: true, opts: META.emp_status.map(s => [s, s]) },
      { k: 'phone', label: 'โทรศัพท์งาน', type: 'tel', half: true }, { k: 'email', label: 'อีเมลงาน', type: 'email', half: true }] },
  suppliers: { title: 'ผู้จำหน่าย', key: 'id', cols: [['id', 'รหัส'], ['name', 'ชื่อ'], ['contact', 'ผู้ติดต่อ'], ['phone', 'โทรศัพท์'], ['payment_terms', 'เงื่อนไขชำระ']],
    fields: () => [{ k: 'name', label: 'ชื่อผู้จำหน่าย', req: true }, { k: 'contact', label: 'ผู้ติดต่อ', half: true }, { k: 'phone', label: 'โทรศัพท์', half: true }, { k: 'email', label: 'อีเมล', type: 'email', half: true },
      { k: 'tax_id', label: 'เลขผู้เสียภาษี', half: true }, { k: 'address', label: 'ที่อยู่', type: 'textarea' }, { k: 'payment_terms', label: 'เงื่อนไขชำระ', half: true }, { k: 'claim_channel', label: 'ช่องทางเคลม', half: true }] },
  locations: { title: 'จุดเก็บ', key: 'id', cols: [['id', 'รหัส'], ['name', 'ชื่อคลัง / รถช่าง'], ['address', 'ที่ตั้ง'], ['keeper_id', 'ผู้ดูแล']],
    fields: () => [{ k: 'name', label: 'ชื่อคลัง / รถช่าง', req: true }, { k: 'address', label: 'ที่ตั้ง' }, { k: 'keeper_id', label: 'ผู้ดูแล', type: 'select', opts: [['', '—'], ...META.employees.map(e => [e.id, e.name])] },
      { k: 'note', label: 'หมายเหตุ' }, { k: 'active', label: 'ใช้งาน', type: 'check', value: true }] },
  categories: { title: 'หมวดระบบ', key: 'code', cols: [['code', 'รหัสหมวด'], ['name', 'ชื่อหมวด'], ['examples', 'ตัวอย่างอุปกรณ์']],
    fields: row => [{ k: 'code', label: 'รหัสหมวด', req: true, readonly: !!row, hint: row ? '(เปลี่ยนไม่ได้)' : '(A-Z เช่น SOLAR)' }, { k: 'name', label: 'ชื่อหมวด', req: true }, { k: 'examples', label: 'ตัวอย่างอุปกรณ์' }] }
};
let masterTab = 'employees';
VIEWS.master = async () => {
  const m = MASTER[masterTab], rows = await get('/master/' + masterTab);
  const edit = row => formDialog({ title: (row ? 'แก้ไข' : 'เพิ่ม') + m.title, sub: row ? row[m.key] : 'รหัสสร้างให้อัตโนมัติ', fields: m.fields(row), values: { ...(row || {}), _keep: row && masterTab !== 'categories' ? { id: row.id } : {} },
    submit: b => post('/master/' + masterTab, b), saved: async r => { toast('บันทึกแล้ว ' + r.id); META = await get('/meta'); route(); } });
  mount(main, pageHead('ข้อมูลหลัก', 'บันทึกก่อนนำไปเลือกในงาน · ตรงกับแท็บในชีต', h('button.btn.pri', { onclick: () => edit(null) }, icon('plus'), 'เพิ่ม' + m.title)),
    h('div.tabs', { role: 'tablist', style: { marginBottom: '14px' } }, Object.entries(MASTER).map(([k, x]) => h('button', { role: 'tab', 'aria-selected': String(k === masterTab), onclick: () => { masterTab = k; VIEWS.master().catch(fail); } }, x.title))),
    h('section.card', table([...m.cols.map(c => c[1]), ...(masterTab === 'locations' ? ['สถานะ'] : [])], rows.map(r => ({ data: r, cells: [...m.cols.map(([k]) => h('td', k === 'status' ? badge(r[k]) : k === 'keeper_id' ? empName(r[k]) : String(r[k] ?? '') || '-')),
      masterTab === 'locations' ? h('td', r.active ? badge('ใช้งาน') : h('span.badge', 'ปิด')) : null] })), { onRow: edit }) || empty('ยังไม่มีข้อมูล')));
};

/* ---------- ผู้ใช้ ---------- */
VIEWS.users = async () => {
  const users = await get('/users');
  const showPw = (title, pw) => dialog(title, 'แจ้งรหัสนี้กับเจ้าของบัญชีโดยตรง ระบบจะให้ตั้งรหัสใหม่ตอนเข้าครั้งแรก รหัสนี้จะไม่แสดงอีก', h('p.secret', pw), [h('button.btn.pri', { type: 'button', onclick: e => e.target.closest('dialog').close() }, 'จดแล้ว')]);
  const upd = async (u, body, msg) => { try { const r = await post('/users/' + u.id, body); toast(msg); route(); if (r.password) showPw('รหัสใหม่ของ ' + u.username, r.password); } catch (e) { fail(e); } };
  const add = () => formDialog({ title: 'เพิ่มผู้ใช้', sub: 'ระบบสร้างรหัสใช้ครั้งเดียวให้', label: 'สร้างบัญชี',
    fields: [{ k: 'username', label: 'ชื่อผู้ใช้', req: true, hint: '(a-z 0-9 . _ -)' }, { k: 'employee_id', label: 'พนักงาน', type: 'select', opts: [['', '—'], ...META.employees.map(e => [e.id, `${e.id} · ${e.name}`])] },
      { k: 'role', label: 'บทบาท', type: 'select', opts: Object.entries(META.role_label), value: 'tech' }],
    submit: b => post('/users', b), saved: r => { route(); showPw('บัญชี ' + r.username + ' พร้อมใช้', r.password); } });
  mount(main, pageHead('ผู้ใช้และสิทธิ์', 'หนึ่งคนหนึ่งบัญชี · ช่างไม่เห็นราคา/ต้นทุน · ฝ่ายขายไม่เห็นต้นทุน · คลังไม่เห็นราคาขาย', h('button.btn.pri', { onclick: add }, icon('plus'), 'เพิ่มผู้ใช้')),
    h('section.card', table(['ชื่อผู้ใช้', 'พนักงาน', 'บทบาท', 'เข้าล่าสุด', 'สถานะ', ''], users.map(u => ({ cells: [h('td', h('b', u.username)), h('td', u.employee_name || '-'),
      h('td', u.username === ME.user.username ? META.role_label[u.role] : select({ 'aria-label': 'บทบาท ' + u.username, style: { width: 'auto' }, onchange: e => upd(u, { role: e.target.value }, 'เปลี่ยนบทบาทแล้ว') }, Object.entries(META.role_label), u.role)),
      h('td.num.hide-sm', atText(u.last_login)), h('td', !u.active ? h('span.badge', 'ปิด') : u.locked_until > Date.now() ? h('span.badge.bad', 'ล็อก') : u.must_change ? h('span.badge.warn', 'รอตั้งรหัส') : h('span.badge.ok', 'ใช้งาน')),
      h('td.r', h('div.actions', { style: { justifyContent: 'flex-end' } }, h('button.btn.sm', { onclick: () => upd(u, { reset: true }, 'ตั้งรหัสใหม่แล้ว') }, 'ตั้งรหัสใหม่'),
        u.username !== ME.user.username ? h('button.btn.sm', { class: u.active ? 'danger' : '', onclick: () => upd(u, { active: !u.active }, u.active ? 'ปิดบัญชีแล้ว' : 'เปิดบัญชีแล้ว') }, u.active ? 'ปิด' : 'เปิด') : null))] })))));
};

/* ---------- บันทึก, ส่งออก, ตั้งค่า ---------- */
VIEWS.audit = async () => {
  const rows = await get('/audit');
  mount(main, pageHead('บันทึกการใช้งาน', 'ทุกการเปลี่ยนแปลง: ใคร ทำอะไร เมื่อไร'), h('section.card', table(['เวลา', 'ผู้ใช้', 'การกระทำ', 'รายการ', 'รายละเอียด'], rows.map(r => ({ cells: [h('td.num', atText(r.at)), h('td', r.username), h('td', r.action),
    h('td.num', `${r.entity_id || r.entity}`), h('td.small.mute.hide-sm', r.detail)] }))) || empty('ยังไม่มี')));
};
VIEWS.export = async () => {
  const tabs = await get('/export');
  mount(main, pageHead('ส่งออกเข้าชีต', 'ไฟล์ CSV คอลัมน์ตรงกับแถวแรกของแต่ละแท็บในชีต "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา" — เปิดแท็บในชีต → ไฟล์ → นำเข้า → แทนที่ข้อมูล'),
    h('section.card', table(['แท็บ', 'คอลัมน์', 'แถว', ''], tabs.map(t => ({ cells: [h('td', h('b', t.tab)), h('td.num', String(t.columns)), h('td.num', String(t.rows)),
      h('td.r', h('a.btn.sm', { href: `/api/admin/export/${encodeURIComponent(t.tab)}.csv` }, icon('download'), 'CSV'))] }))), { cls: '' }),
    h('p.small.mute', 'ไม่ส่งออก _บัญชีผู้ใช้ (รหัสผ่าน) และ _ตั้งค่า'));
};
VIEWS.settings = async () => {
  const s = await get('/settings');
  formDialogInline(s);
};
function formDialogInline(s) {
  const err = h('p.err', { role: 'alert' }), F = (k, label, p = {}, hint) => field(label, input({ name: k, value: s[k], ...p }), hint);
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    try { await post('/settings', Object.fromEntries(new FormData(f))); toast('บันทึกการตั้งค่าแล้ว'); META = await get('/meta'); } catch (x) { err.textContent = x.message; }
  } }, h('div.row',
    h('section.card', h('div.card-h', h('div', h('h2', 'บริษัท (หัวใบเสนอราคา)'), h('p', 'ที่อยู่ เบอร์ และอีเมลแสดงบนหน้าเว็บด้วย'))), h('div.card-b',
      F('company_name', 'ชื่อที่แสดง'), F('company_legal', 'ชื่อนิติบุคคล', {}, '(บนใบเสนอราคา)'), field('ที่อยู่', h('textarea.in', { name: 'company_address', maxlength: 400 }, s.company_address)),
      h('div.grid2', F('company_tax_id', 'เลขผู้เสียภาษี'), F('company_phone', 'โทรศัพท์')), h('div.grid2', F('company_email', 'อีเมล', { type: 'email' }), F('company_line', 'LINE')), F('service_area', 'พื้นที่ให้บริการ'))),
    h('section.card', h('div.card-h', h('div', h('h2', 'ใบเสนอราคา'), h('p', 'ค่าเริ่มต้นของฉบับใหม่'))), h('div.card-b',
      h('div.grid2', F('vat_rate', 'อัตรา VAT', { type: 'number', step: '0.01', min: 0, max: 0.2 }, '(0.07 = 7%)'), F('quote_valid_days', 'ยืนราคา (วัน)', { type: 'number', min: 1, max: 365 })),
      field('เงื่อนไขชำระ', h('textarea.in', { name: 'payment_terms', maxlength: 300 }, s.payment_terms)), field('ข้อความท้ายเอกสาร', h('textarea.in', { name: 'quote_footer', maxlength: 600 }, s.quote_footer))))),
    err, h('button.btn.pri', { type: 'submit', style: { marginTop: '12px' } }, 'บันทึกการตั้งค่า'));
  mount(main, pageHead('ตั้งค่า', 'เฉพาะเจ้าของและผู้จัดการ · ทุกการแก้ไขบันทึกไว้'), f);
}

start();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
