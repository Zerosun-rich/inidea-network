// KIDDEE back office. Screens: ภาพรวม (today's queue + what needs action), การจอง, ข้อมูลหลัก, ผู้ใช้, บันทึก, ตั้งค่า; drivers get งานของฉัน.
// What a person may see and do is decided by the server (perms); the menu only hides what would be refused anyway.
import { h, $, mount, clear, api, setCsrf, baht, icon, newKey } from './dom.js';

let ME = null, META = null;
const can = p => ME?.perms.includes(p);
const root = $('#root');
const toast = (msg, bad = false) => { const el = $('#toast'); el.textContent = msg; el.className = 'toast' + (bad ? ' bad' : ''); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 3200); };
const fail = e => { if (e.status === 401) return start(); if (e.mustChange) return start(); toast(e.message, true); };

const TONE_B = { pending: 'warn', confirmed: 'ok', in_progress: 'info', completed: '', cancelled: 'bad', expired: 'bad', no_show: 'bad' };
const TONE_P = { unpaid: 'warn', awaiting_review: 'info', paid: 'ok', rejected: 'bad', refunded: '' };
const bLabel = s => META?.labels.booking[s]?.th || s, pLabel = s => META?.labels.payment[s]?.th || s;
const badgeB = s => h('span.badge', { class: TONE_B[s] || '' }, bLabel(s));
const badgeP = s => h('span.badge', { class: TONE_P[s] || '' }, pLabel(s));
const thDate = ymd => new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' });
const thDateLong = ymd => new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
const atText = iso => new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const field = (label, input, opt) => h('label.fld', h('span', label, opt ? h('em', ' ' + opt) : null), input);
const input = (props = {}) => h('input.in', props);
const select = (props, options, value) => h('select.in', props, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));

/* ---------- start: signed in? password changed? ---------- */
async function start() {
  try {
    const m = await api('/api/auth/me');
    if (m.signed_in === false) return m.setup ? setupView() : loginView();
    ME = m; setCsrf(m.csrf);
    if (m.user.must_change) return passwordView(true);
    META = await api('/api/admin/meta');
    shell();
  } catch (e) { mount(root, h('div.empty', h('p', 'โหลดไม่สำเร็จ: ' + e.message), h('button.btn', { onclick: start }, 'ลองใหม่'))); }
}
function authFrame(form) {
  return h('div.auth',
    h('div.auth-art', h('div.brand', h('img', { src: '/assets/img/mark.svg', width: 32, height: 32, alt: '' }), h('div', 'KIDDEE Samui Journey', h('small', 'หลังบ้านทีมงาน'))),
      h('h1', 'คิวรถ คนขับ และการจองทั้งหมด ในที่เดียว')),
    h('div.auth-form', form));
}
function loginView() {
  const err = h('p.err', { role: 'alert' });
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; const b = f.querySelector('button'); b.disabled = true;
    try { await api('/api/auth/login', { method: 'POST', body: { username: f.username.value, password: f.password.value } }); start(); }
    catch (x) { err.textContent = x.message; b.disabled = false; }
  } },
    h('h2', 'เข้าสู่ระบบ'), h('p', 'สำหรับทีมงาน KIDDEE เท่านั้น'),
    field('ชื่อผู้ใช้', input({ name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none' })),
    field('รหัสผ่าน', input({ name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    err, h('button.btn.pri', { type: 'submit', style: { width: '100%', height: '40px' } }, 'เข้าสู่ระบบ'));
  mount(root, authFrame(f));
}
function setupView() {
  const err = h('p.err', { role: 'alert' });
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (f.password.value !== f.password2.value) { err.textContent = 'รหัสผ่านสองช่องไม่ตรงกัน'; return; }
    try { await api('/api/setup', { method: 'POST', body: { code: f.code.value, name: f.name.value, username: f.username.value, password: f.password.value } }); start(); }
    catch (x) { err.textContent = x.message; }
  } },
    h('h2', 'ตั้งค่าครั้งแรก'), h('p', 'ใส่รหัสตั้งค่า (KD_SETUP_CODE) จากหน้า Environment ของโฮสต์ แล้วสร้างบัญชีเจ้าของ'),
    field('รหัสตั้งค่า', input({ name: 'code', required: true, autocomplete: 'off' })), field('ชื่อของคุณ', input({ name: 'name', autocomplete: 'name' })),
    field('ชื่อผู้ใช้', input({ name: 'username', required: true, autocomplete: 'username', autocapitalize: 'none' })),
    field('รหัสผ่าน', input({ name: 'password', type: 'password', required: true, autocomplete: 'new-password', minlength: 10 }), '(อย่างน้อย 10 ตัว)'),
    field('ยืนยันรหัสผ่าน', input({ name: 'password2', type: 'password', required: true, autocomplete: 'new-password' })),
    err, h('button.btn.pri', { type: 'submit', style: { width: '100%' } }, 'สร้างบัญชีเจ้าของ'));
  mount(root, authFrame(f));
}
function passwordView(forced) {
  const err = h('p.err', { role: 'alert' });
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (f.next.value !== f.next2.value) { err.textContent = 'รหัสใหม่สองช่องไม่ตรงกัน'; return; }
    try { await api('/api/auth/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } }); toast('เปลี่ยนรหัสผ่านแล้ว'); start(); }
    catch (x) { err.textContent = x.message; }
  } },
    h('h2', forced ? 'ตั้งรหัสผ่านของคุณ' : 'เปลี่ยนรหัสผ่าน'), h('p', forced ? 'บัญชีนี้ใช้รหัสชั่วคราว กรุณาตั้งรหัสใหม่ก่อนใช้งาน' : 'อุปกรณ์อื่นที่เข้าสู่ระบบอยู่จะถูกออกจากระบบ'),
    field(forced ? 'รหัสชั่วคราว' : 'รหัสปัจจุบัน', input({ name: 'current', type: 'password', required: true, autocomplete: 'current-password' })),
    field('รหัสใหม่', input({ name: 'next', type: 'password', required: true, autocomplete: 'new-password', minlength: 10 }), '(อย่างน้อย 10 ตัว เดายาก)'),
    field('ยืนยันรหัสใหม่', input({ name: 'next2', type: 'password', required: true, autocomplete: 'new-password' })),
    err, h('div.actions', h('button.btn.pri', { type: 'submit' }, 'บันทึกรหัสใหม่'), forced ? h('button.btn.ghost', { type: 'button', onclick: logout }, 'ออกจากระบบ') : null));
  if (forced) mount(root, authFrame(f)); else dialog(f.firstChild.textContent, '', f, null);
}
async function logout() { try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* signed out anyway */ } ME = null; setCsrf(''); location.hash = ''; start(); }

/* ---------- shell ---------- */
const NAV = [
  ['dashboard', 'ภาพรวม', 'grid', 'dashboard'], ['bookings', 'การจอง', 'list', 'bookings:view'], ['jobs', 'งานของฉัน', 'car', 'jobs:own'],
  ['catalog', 'ข้อมูลหลัก', 'db', 'catalog:view'], ['users', 'ผู้ใช้และสิทธิ์', 'shield', 'users:edit'], ['audit', 'บันทึกการใช้งาน', 'log', 'audit:view'], ['settings', 'ตั้งค่า', 'cog', 'settings:edit']
];
const VIEWS = { dashboard: viewDashboard, bookings: viewBookings, jobs: viewJobs, catalog: viewCatalog, users: viewUsers, audit: viewAudit, settings: viewSettings };
let main, side, pending = { review: 0 };
function shell() {
  const items = NAV.filter(n => can(n[3]));
  side = h('aside.side', { 'aria-label': 'เมนู' },
    h('div.brand', h('img', { src: '/assets/img/mark.svg', width: 30, height: 30, alt: '' }), h('div', 'KIDDEE', h('small', 'หลังบ้าน · Samui Journey'))),
    h('nav.nav', items.map(([k, t, ic]) => h('a', { href: '#/' + k, data: { k } }, icon(ic), h('span', t), k === 'bookings' ? h('span.count', { hidden: true }) : null))),
    h('div.nav-label', 'ลิงก์'), h('nav.nav', h('a', { href: '/', target: '_blank', rel: 'noopener' }, icon('globe'), h('span', 'หน้าเว็บลูกค้า'))),
    h('div.me', h('span.avatar', (ME.user.name || ME.user.username).slice(0, 1).toUpperCase()), h('div', h('b', ME.user.name || ME.user.username), h('span', ME.user.role_label)),
      h('button.btn.icon.ghost', { title: 'เปลี่ยนรหัสผ่าน', 'aria-label': 'เปลี่ยนรหัสผ่าน', onclick: () => passwordView(false) }, icon('shield')),
      h('button.btn.icon.ghost', { title: 'ออกจากระบบ', 'aria-label': 'ออกจากระบบ', onclick: logout }, icon('out'))));
  main = h('main.main', { id: 'main' });
  mount(root, h('div.app', side,
    h('div', h('div.topbar', h('button.btn.icon', { 'aria-label': 'เมนู', onclick: () => side.classList.toggle('open') }, icon('menu')), h('b', 'KIDDEE หลังบ้าน')), main)));
  route();
}
function route() {
  if (!ME || !main) return;
  const first = NAV.find(n => can(n[3]))?.[0];
  let [k, arg] = location.hash.replace(/^#\//, '').split('/');
  if (!VIEWS[k] || !can(NAV.find(n => n[0] === k)[3])) k = first;
  side.classList.remove('open');
  for (const a of side.querySelectorAll('.nav a[data-k]')) a.classList.toggle('on', a.dataset.k === k);
  mount(main, h('p.empty', 'กำลังโหลด…'));
  VIEWS[k](arg).catch(fail);
}
addEventListener('hashchange', route);
const pageHead = (title, sub, ...acts) => h('div.page-head', h('div', h('h1', title), sub ? h('p', sub) : null), h('div.actions', acts));
function setReviewCount(n) { const c = side?.querySelector('.count'); if (c) { c.textContent = n; c.hidden = !n; } }

/* ---------- ภาพรวม ---------- */
let dashDate = '';
async function viewDashboard() {
  dashDate = dashDate || META.today;
  const d = await api('/api/admin/dashboard?date=' + dashDate);
  setReviewCount(d.kpi.awaiting_review);
  const util = d.kpi.fleet_hours_total ? Math.round(d.kpi.fleet_hours_used / d.kpi.fleet_hours_total * 100) : 0;
  const go = n => { dashDate = n; viewDashboard().catch(fail); };
  mount(main,
    pageHead('ภาพรวม', thDateLong(d.date) + (d.date === META.today ? ' · วันนี้' : ''),
      h('button.btn.icon', { 'aria-label': 'วันก่อน', onclick: () => go(addDays(d.date, -1)) }, icon('back')),
      input({ type: 'date', value: d.date, style: { width: '160px' }, 'aria-label': 'เลือกวันที่', onchange: e => e.target.value && go(e.target.value) }),
      h('button.btn.icon', { 'aria-label': 'วันถัดไป', onclick: () => go(addDays(d.date, 1)) }, icon('chev')),
      d.date !== META.today ? h('button.btn', { onclick: () => go(META.today) }, 'วันนี้') : null,
      can('bookings:edit') ? h('button.btn.pri', { onclick: () => newBookingDialog(d.date) }, icon('plus'), 'สร้างการจอง') : null),
    h('div.kpis',
      kpi('ทริปในวันนี้', d.kpi.trips_today, `${d.kpi.seats_today} ที่นั่ง`, 'car'),
      kpi('รอตรวจการชำระ', d.kpi.awaiting_review, 'ลูกค้าแจ้งเลขอ้างอิงแล้ว', 'wallet', d.kpi.awaiting_review > 0),
      kpi('ชำระแล้ว รอยืนยัน', d.kpi.to_confirm, 'กดยืนยันให้ลูกค้า', 'check', d.kpi.to_confirm > 0),
      kpi('กันคิว ยังไม่ชำระ', d.kpi.unpaid_holds, 'หมดเวลาแล้วระบบปล่อยคิวเอง', 'clock'),
      kpi('ยอดชำระแล้ว เดือนนี้', baht(d.kpi.paid_month), `${d.kpi.bookings_month} การจอง`, 'bolt'),
      kpi('การใช้รถวันนี้', util + '%', `${d.kpi.fleet_hours_used} / ${d.kpi.fleet_hours_total} ชม.`, 'grid')),
    h('section.card', { style: { marginBottom: '16px' } },
      h('div.card-h', h('div', h('h2', 'ตารางรถ'), h('p', `${d.open_time}–${d.close_time} · แถบลายคือเวลาพักรถ/ชาร์จ ${d.buffer_minutes} นาทีหลังจบทริป`))),
      timeline(d), h('div.legend', h('span', h('i.l-p'), 'รอยืนยัน'), h('span', h('i.l-c'), 'ยืนยันแล้ว'), h('span', h('i.l-g'), 'กำลังเดินทาง'), h('span', h('i.l-b'), 'พักรถ'))),
    h('div.row',
      todoCard('รอตรวจการชำระ', 'ตรวจเลขอ้างอิงกับยอดเงินเข้า แล้วกด "ชำระแล้ว" หรือ "ตรวจไม่ผ่าน"', d.review, b => `ref ${b.payment_ref || '-'}`),
      todoCard('ชำระแล้ว รอยืนยัน', 'ยืนยันให้ลูกค้าเห็นสถานะ "ยืนยันแล้ว"', d.confirm, b => `${b.vehicle_id} · ${b.driver_name}`)));
}
const kpi = (label, value, sub, ic, attn) => h('div.kpi', { class: attn ? 'attn' : '' }, h('span', label, icon(ic)), h('strong.num', String(value)), h('em', sub));
function timeline(d) {
  const [o, c] = [d.open_time, d.close_time].map(t => { const [a, b] = t.split(':').map(Number); return a * 60 + b; });
  const span = c - o, day0 = d.window[0];
  const pct = ms => ((ms - day0) / 60000 - o) / span * 100;
  const hours = span / 60;
  const ticks = h('div.ticks'); for (let m = o; m <= c; m += 60) { ticks.append(h('span', { style: { left: ((m - o) / span * 100) + '%' } }, String(Math.floor(m / 60)).padStart(2, '0') + ':00')); }
  const now = Date.now(), nowPct = pct(now);
  return h('div.tl', h('div.table-wrap', h('div', { style: { minWidth: '640px' } },
    h('div.tl-axis', h('span'), ticks),
    d.fleet.filter(v => v.active || d.trips.some(t => t.vehicle_id === v.vehicle_id)).map(v => {
      const lane = h('div.lane'); lane.style.setProperty('--hours', hours);
      for (const b of d.trips.filter(t => t.vehicle_id === v.vehicle_id)) {
        const l = Math.max(0, pct(b.start_ms)), w = Math.min(100, pct(b.end_ms)) - l, bw = Math.min(100, pct(b.block_end_ms)) - Math.min(100, pct(b.end_ms));
        if (bw > 0) lane.append(h('div.buf', { style: { left: (l + w) + '%', width: bw + '%' } }));
        lane.append(h('button.blk', { class: b.booking_status, style: { left: l + '%', width: Math.max(w, 2) + '%' }, title: `${b.booking_id} · ${b.customer_name}`, onclick: () => openBooking(b.booking_id) },
          h('b', `${b.time}–${b.end_time} ${b.customer_name}`), h('span', `${b.booking_id} · ${b.driver_name} · ${b.passengers} คน`)));
      }
      if (d.date === META.today && nowPct > 0 && nowPct < 100) lane.append(h('div.now', { style: { left: nowPct + '%' }, title: 'ตอนนี้' }));
      return h('div.tl-row', h('div.lane-l', v.vehicle_id, h('small', `${v.seats} ที่นั่ง${v.active ? '' : ' · ปิด'}`)), lane);
    }),
    !d.trips.length ? h('p.empty', 'ยังไม่มีทริปในวันนี้') : null)));
}
function todoCard(title, sub, rows, extra) {
  return h('section.card', h('div.card-h', h('div', h('h2', title, ' ', h('span.badge', String(rows.length))), h('p', sub))),
    rows.length ? h('div.list', rows.map(b => h('button.list-i', { type: 'button', onclick: () => openBooking(b.booking_id) },
      h('div.grow', h('b', `${b.booking_id} · ${b.customer_name}`), h('small', `${thDate(b.date)} ${b.time} · ${b.package_label} · ${extra(b)}`)),
      h('span.num', baht(b.price_thb)), icon('chev')))) : h('p.empty', 'ไม่มีรายการค้าง'));
}

/* ---------- การจอง ---------- */
const filt = { q: '', status: '', payment: '', from: '', to: '' };
async function viewBookings(id) {
  const body = h('div');
  const load = async () => {
    const qs = new URLSearchParams(Object.entries(filt).filter(([, v]) => v)).toString();
    const rows = await api('/api/admin/bookings' + (qs ? '?' + qs : ''));
    mount(body, rows.length ? h('div.table-wrap', h('table.stack', h('thead', h('tr', ['เลขที่', 'วันเวลา', 'ลูกค้า', 'แพ็กเกจ', 'รถ / คนขับ', 'การจอง', 'การชำระ', 'ราคา'].map((t, i) => h('th', { class: i === 7 ? 'r' : '' }, t)))),
      h('tbody', rows.map(b => h('tr.click', { onclick: () => openBooking(b.booking_id, load), tabindex: 0, onkeydown: e => e.key === 'Enter' && openBooking(b.booking_id, load) },
        h('td', h('b.num', b.booking_id)), h('td.num', `${thDate(b.date)} ${b.time}`), h('td', b.customer_name, h('div.small.mute', b.phone)),
        h('td.hide-sm', b.package_label), h('td.hide-sm', `${b.vehicle_id} · ${b.driver_name}`), h('td', badgeB(b.booking_status)), h('td', badgeP(b.payment_status)), h('td.r.num', baht(b.price_thb)))))))
      : h('p.empty', 'ไม่พบการจองตามเงื่อนไข'));
    count.textContent = rows.length + ' รายการ' + (rows.length >= 300 ? ' (แสดง 300 ล่าสุด)' : '');
  };
  const count = h('span.mute');
  let timer;
  const sel = (k, list, labels) => select({ 'aria-label': k, onchange: e => { filt[k] = e.target.value; load().catch(fail); }, style: { width: 'auto' } }, [['', k === 'status' ? 'ทุกสถานะการจอง' : 'ทุกสถานะการชำระ'], ...list.map(s => [s, labels(s)])], filt[k]);
  mount(main,
    pageHead('การจอง', 'ค้นหา กรอง และเปิดดูรายละเอียด', can('export') ? h('a.btn', { href: '/api/admin/export/bookings.csv' }, icon('download'), 'CSV (คอลัมน์ตามชีต)') : null,
      can('bookings:edit') ? h('button.btn.pri', { onclick: () => newBookingDialog(META.today, load) }, icon('plus'), 'สร้างการจอง') : null),
    h('section.card',
      h('div.card-h', h('div.actions', { style: { flex: 1 } },
        h('label.search', icon('search'), input({ type: 'search', placeholder: 'เลขที่ ชื่อ เบอร์ จุดรับ', value: filt.q, 'aria-label': 'ค้นหา', oninput: e => { filt.q = e.target.value; clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 250); } })),
        sel('status', META.booking_status, bLabel), sel('payment', META.payment_status, pLabel),
        input({ type: 'date', value: filt.from, 'aria-label': 'ตั้งแต่วันที่', style: { width: '150px' }, onchange: e => { filt.from = e.target.value; load().catch(fail); } }),
        input({ type: 'date', value: filt.to, 'aria-label': 'ถึงวันที่', style: { width: '150px' }, onchange: e => { filt.to = e.target.value; load().catch(fail); } })), count),
      body));
  await load();
  if (id) openBooking(id, load);
}

/* ---------- booking drawer: two separate status panels ---------- */
async function openBooking(id, after) {
  let b;
  try { b = await api('/api/admin/bookings/' + encodeURIComponent(id)); } catch (e) { return fail(e); }
  const refresh = async () => { dlg.close(); after ? await after() : route(); openBooking(id, after); };
  const act = async (path, body, msg) => {
    try { await api(`/api/admin/bookings/${encodeURIComponent(b.booking_id)}/${path}`, { method: 'POST', body }); toast(msg); refresh(); } catch (e) { fail(e); }
  };
  const driverView = ME.user.role === 'driver';
  const BTN = { confirmed: ['ยืนยันการจอง', 'pri'], in_progress: ['เริ่มทริป', 'pri'], completed: ['จบทริป', 'ok'], cancelled: ['ยกเลิกการจอง', 'danger'], no_show: ['ลูกค้าไม่มา', 'danger'] };
  const PBTN = { awaiting_review: ['รับแจ้งชำระ', ''], paid: ['ชำระแล้ว', 'ok'], rejected: ['ตรวจไม่ผ่าน', 'danger'], refunded: ['คืนเงินแล้ว', ''] };
  const reason = input({ placeholder: 'เหตุผล (จำเป็นเมื่อยกเลิก)', maxlength: 200 });
  const ref = input({ placeholder: 'เลขอ้างอิง / หมายเหตุการรับเงิน', maxlength: 60, value: '' });
  const bMoves = (META.moves.booking[b.booking_status] || []).filter(s => !driverView || ['in_progress', 'completed', 'no_show'].includes(s));
  const pMoves = META.moves.payment[b.payment_status] || [];
  const confirmBlocked = s => s === 'confirmed' && b.payment_status !== 'paid';
  const places = (b.places || []).map((p, i) => `${i + 1}. ${p.name_th}`).join(' · ');
  const content = h('div',
    h('div.actions', badgeB(b.booking_status), badgeP(b.payment_status), b.source === 'staff' ? h('span.badge.pri', 'ทีมงานสร้าง') : h('span.badge', 'จองผ่านเว็บ')),
    h('dl.kv', { style: { marginTop: '14px' } },
      h('dt', 'วันเวลา'), h('dd', `${thDateLong(b.date)} · ${b.time}–${b.end_time}`),
      h('dt', 'แพ็กเกจ'), h('dd', `${b.package_label} (${b.hours} ชม.)`),
      h('dt', 'สถานที่'), h('dd', places),
      h('dt', 'ผู้โดยสาร'), h('dd', `${b.passengers} คน`),
      h('dt', 'ลูกค้า'), h('dd', b.customer_name, ' · ', h('a', { href: 'tel:' + b.phone }, b.phone), b.email ? ' · ' + b.email : '', ` · ${b.lang === 'en' ? 'English' : 'ไทย'}`),
      h('dt', 'จุดรับ'), h('dd', b.pickup || '-'),
      b.note ? [h('dt', 'หมายเหตุ'), h('dd', b.note)] : null,
      driverView ? null : [h('dt', 'ราคา'), h('dd', baht(b.price_thb))],
      b.cancel_reason ? [h('dt', 'เหตุผลยกเลิก'), h('dd', b.cancel_reason)] : null,
      b.hold_until_at && b.booking_status === 'pending' && ['unpaid', 'rejected'].includes(b.payment_status) ? [h('dt', 'กันคิวถึง'), h('dd', atText(b.hold_until_at))] : null),
    h('div.section', h('h3', 'สถานะการจอง', badgeB(b.booking_status)),
      bMoves.length ? [bMoves.includes('cancelled') ? reason : null,
        h('div.moves', bMoves.map(s => h('button.btn', { class: BTN[s]?.[1] || '', disabled: confirmBlocked(s), title: confirmBlocked(s) ? 'ต้องตรวจการชำระเป็น "ชำระแล้ว" ก่อน' : null,
          onclick: () => act('status', { booking_status: s, reason: reason.value }, `${b.booking_id}: ${bLabel(s)}`) }, BTN[s]?.[0] || bLabel(s)))),
        bMoves.includes('confirmed') && b.payment_status !== 'paid' ? h('p.small.mute', 'ยืนยันได้เมื่อการชำระเป็น "ชำระแล้ว"') : null]
        : h('p.small.mute', 'สถานะนี้ปิดแล้ว ไม่มีขั้นต่อไป')),
    !driverView && can('payments:edit') ? h('div.section', h('h3', 'สถานะการชำระ', badgeP(b.payment_status)),
      h('p.small', 'เลขอ้างอิงที่ได้รับ: ', h('b', b.payment_ref || '-')),
      pMoves.length ? [ref, h('div.moves', pMoves.map(s => h('button.btn', { class: PBTN[s]?.[1] || '', onclick: () => act('payment', { payment_status: s, ref: ref.value }, `${b.booking_id}: ${pLabel(s)}`) }, PBTN[s]?.[0] || pLabel(s))))]
        : h('p.small.mute', 'ไม่มีขั้นต่อไป')) : null,
    !driverView && can('bookings:edit') && ['pending', 'confirmed'].includes(b.booking_status) ? assignSection(b, act) : null,
    b.history ? h('div.section', h('h3', 'ประวัติ'), h('ul.hist', b.history.map(x => h('li', h('time', atText(x.at)), h('span', h('b', x.username), ' · ', x.action, x.detail ? ' · ' + x.detail : ''))))) : null);
  const dlg = dialog(`${b.booking_id}`, `${b.customer_name} · ${b.vehicle_id} · ${b.driver_name}`, content, null, true);
}
function assignSection(b, act) {
  const box = h('div.section', h('h3', 'รถและคนขับ'), h('p.small.mute', 'กำลังโหลด…'));
  api('/api/admin/catalog').then(c => {
    const car = select({ 'aria-label': 'รถ' }, c.fleet.filter(v => v.active).map(v => [v.vehicle_id, `${v.vehicle_id} · ${v.seats} ที่นั่ง`]), b.vehicle_id);
    const drv = select({ 'aria-label': 'คนขับ' }, c.drivers.filter(d => d.active).map(d => [d.driver_id, `${d.driver_id} · ${d.display_name}`]), b.driver_id);
    mount(box, h('h3', 'รถและคนขับ'), h('div.grid2', field('รถ', car), field('คนขับ', drv)),
      h('button.btn', { onclick: () => act('assign', { vehicle_id: car.value, driver_id: drv.value }, 'เปลี่ยนรถ/คนขับแล้ว') }, 'บันทึกการเปลี่ยน'),
      h('p.small.mute', 'ระบบตรวจคิวชนของรถและคนขับก่อนบันทึก'));
  }).catch(fail);
  return box;
}

/* ---------- create booking (staff: phone / walk-in). Same server checks as the website, no lead time and no hold. ---------- */
async function newBookingDialog(date, after) {
  const cat = await api('/api/public/catalog').catch(fail); if (!cat) return;
  const st = { places: [], pkg: cat.packages[0]?.package_id, pax: 1, date: date < META.today ? META.today : date, time: '', driver: 'any', avail: null, key: newKey() };
  const err = h('p.err', { role: 'alert' });
  const placesBox = h('div.place-pick'), slotBox = h('div'), driverSel = h('div');
  const drawPlaces = () => mount(placesBox, cat.places.map(p => h('button', { type: 'button', 'aria-pressed': String(st.places.includes(p.place_id)),
    onclick: () => { st.places = st.places.includes(p.place_id) ? st.places.filter(x => x !== p.place_id) : [...st.places, p.place_id]; st.key = newKey(); drawPlaces(); } }, p.name_th)));
  const drawSlots = () => {
    if (!st.avail) return mount(slotBox, h('p.small.mute', 'กำลังโหลดเวลาว่าง…'));
    mount(slotBox, h('div.slots', st.avail.slots.map(s => h('button', { type: 'button', 'aria-pressed': String(st.time === s.time), disabled: !s.available, title: s.available ? `ว่าง: ${s.drivers.join(', ')}` : 'ไม่ว่าง',
      onclick: () => { st.time = s.time; if (st.driver !== 'any' && !s.drivers.includes(st.driver)) st.driver = 'any'; st.key = newKey(); drawSlots(); drawDriver(); } }, s.time))));
  };
  const drawDriver = () => {
    const s = st.avail?.slots.find(x => x.time === st.time);
    mount(driverSel, select({ 'aria-label': 'คนขับ', onchange: e => { st.driver = e.target.value; st.key = newKey(); } },
      [['any', 'ให้ระบบเลือกคนที่ว่าง'], ...cat.drivers.filter(d => !s || s.drivers.includes(d.driver_id)).map(d => [d.driver_id, `${d.driver_id} · ${d.display_name}`])], st.driver));
  };
  const loadSlots = async () => {
    st.avail = null; st.time = ''; drawSlots(); drawDriver();
    try { st.avail = await api(`/api/admin/availability?date=${st.date}&package=${st.pkg}&passengers=${st.pax}`); } catch (e) { err.textContent = e.message; }
    drawSlots();
  };
  const f = h('form', { id: 'nb-form', onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    const p = cat.packages.find(x => x.package_id === st.pkg);
    try {
      const r = await api('/api/admin/bookings', { method: 'POST', body: { idem_key: st.key, package_id: st.pkg, place_ids: st.places, date: st.date, time: st.time, driver: st.driver,
        passengers: st.pax, name: f.cname.value, phone: f.phone.value, email: f.email.value, pickup: f.pickup.value, note: f.note.value, lang: f.lang.value, quoted_price: p.price_thb } });
      dlg.close(); toast('สร้างการจอง ' + r.booking.booking_id + ' แล้ว'); after ? await after() : route(); openBooking(r.booking.booking_id, after);
    } catch (x) { err.textContent = x.message; }
  } },
    h('div.grid3',
      field('แพ็กเกจ', select({ onchange: e => { st.pkg = e.target.value; st.key = newKey(); loadSlots(); } }, cat.packages.map(p => [p.package_id, `${p.label} · ${baht(p.price_thb)} · ≤${p.max_places} ที่`]), st.pkg)),
      field('วันที่', input({ type: 'date', value: st.date, min: META.today, onchange: e => { st.date = e.target.value; st.key = newKey(); loadSlots(); } })),
      field('ผู้โดยสาร', select({ onchange: e => { st.pax = +e.target.value; st.key = newKey(); loadSlots(); } }, Array.from({ length: cat.max_passengers }, (_, i) => [i + 1, `${i + 1} คน`]), 1))),
    h('div.fld', h('span', 'สถานที่ (เรียงตามลำดับที่กด)'), placesBox),
    h('div.fld', h('span', 'เวลารับ'), slotBox),
    field('คนขับ', driverSel),
    h('div.grid2', field('ชื่อลูกค้า', input({ name: 'cname', required: true, maxlength: 80 })), field('เบอร์โทร', input({ name: 'phone', type: 'tel', required: true, maxlength: 24 }))),
    h('div.grid2', field('อีเมล', input({ name: 'email', type: 'email', maxlength: 120 }), '(ไม่บังคับ)'), field('ภาษาลูกค้า', select({ name: 'lang' }, [['th', 'ไทย'], ['en', 'English']], 'th'))),
    field('จุดรับ', input({ name: 'pickup', required: true, maxlength: 200 })),
    field('หมายเหตุ', h('textarea.in', { name: 'note', maxlength: 500 }), '(ไม่บังคับ)'),
    err);
  drawPlaces(); loadSlots();
  const dlg = dialog('สร้างการจอง', 'ลูกค้าโทรหรือ walk-in · ตรวจคิวเหมือนหน้าเว็บ ไม่มีการกันคิวหมดเวลา', f, [h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'ยกเลิก'), h('button.btn.pri', { type: 'submit', form: 'nb-form' }, 'บันทึกการจอง')], true);
}

/* ---------- งานของฉัน (driver) ---------- */
async function viewJobs() {
  const r = await api('/api/admin/my-jobs');
  const act = async (id, s) => { try { await api(`/api/admin/bookings/${id}/status`, { method: 'POST', body: { booking_status: s } }); toast('บันทึกแล้ว'); viewJobs().catch(fail); } catch (e) { fail(e); } };
  const byDay = {};
  for (const j of r.jobs) (byDay[j.date] ||= []).push(j);
  mount(main, pageHead('งานของฉัน', r.driver_id ? `คนขับ ${r.driver_id} · ตั้งแต่วันนี้` : 'บัญชีนี้ยังไม่ได้ผูกกับคนขับ'),
    !r.jobs.length ? h('p.empty', 'ยังไม่มีงาน') : Object.entries(byDay).map(([day, jobs]) => h('section', { style: { marginBottom: '18px' } }, h('h2', { style: { margin: '0 0 10px' } }, thDateLong(day)),
      h('div.jobs', jobs.map(j => h('article.job',
        h('div.job-h', h('div', h('div.job-time', `${j.time}–${j.end_time}`), h('div.mute', `${j.booking_id} · ${j.package_label} · รถ ${j.vehicle_id}`)), badgeB(j.booking_status)),
        h('dl.kv', h('dt', 'ลูกค้า'), h('dd', `${j.customer_name} · ${j.passengers} คน`), h('dt', 'โทร'), h('dd', h('a', { href: 'tel:' + j.phone }, j.phone)), h('dt', 'จุดรับ'), h('dd', j.pickup),
          h('dt', 'สถานที่'), h('dd', j.place_names || j.place_ids), j.note ? [h('dt', 'หมายเหตุ'), h('dd', j.note)] : null),
        h('div.actions',
          j.booking_status === 'confirmed' && j.start_ms - Date.now() <= 2 * 3600e3 ? [h('button.btn.pri', { onclick: () => act(j.booking_id, 'in_progress') }, 'เริ่มทริป'), h('button.btn.danger', { onclick: () => act(j.booking_id, 'no_show') }, 'ลูกค้าไม่มา')] : null,
          j.booking_status === 'confirmed' && j.start_ms - Date.now() > 2 * 3600e3 ? h('span.small.mute', 'กดเริ่มทริปได้ตั้งแต่ 2 ชั่วโมงก่อนเวลารับ') : null,
          j.booking_status === 'in_progress' ? h('button.btn.ok', { onclick: () => act(j.booking_id, 'completed') }, 'จบทริป') : null,
          j.booking_status === 'pending' ? h('span.small.mute', 'รอทีมงานยืนยันการจอง') : null)))))));
}

/* ---------- ข้อมูลหลัก ---------- */
const CAT = {
  packages: { title: 'แพ็กเกจ', key: 'package_id', cols: [['package_id', 'รหัส'], ['label', 'ชื่อ'], ['label_en', 'ชื่ออังกฤษ'], ['hours', 'ชั่วโมง'], ['max_places', 'สถานที่สูงสุด'], ['price_thb', 'ราคา (บาท)'], ['sort', 'ลำดับ']] },
  fleet: { title: 'รถ', key: 'vehicle_id', cols: [['vehicle_id', 'รหัสรถ'], ['seats', 'ที่นั่ง'], ['label', 'ชื่อรถ'], ['plate', 'ทะเบียน']] },
  drivers: { title: 'คนขับ', key: 'driver_id', cols: [['driver_id', 'รหัส'], ['display_name', 'ชื่อที่แสดง'], ['display_name_en', 'ชื่ออังกฤษ'], ['phone', 'เบอร์โทร'], ['languages', 'ภาษา']] },
  places: { title: 'สถานที่', key: 'place_id', cols: [['place_id', 'รหัส'], ['name_th', 'ชื่อไทย'], ['name_en', 'ชื่ออังกฤษ'], ['area', 'พื้นที่'], ['sort', 'ลำดับ']] }
};
let catTab = 'packages';
async function viewCatalog() {
  const data = await api('/api/admin/catalog');
  const k = CAT[catTab], rows = data[catTab], edit = can('catalog:edit');
  const NUM = ['hours', 'max_places', 'price_thb', 'seats', 'sort'];
  mount(main, pageHead('ข้อมูลหลัก', 'ตรงกับแท็บในชีต KIDDEE: Packages · Fleet · Drivers · Places — ปิดใช้งานแทนการลบ เพราะการจองเดิมอ้างอิงอยู่',
    edit ? h('button.btn.pri', { onclick: () => catDialog(catTab, null) }, icon('plus'), 'เพิ่ม' + k.title) : null),
    h('div.tabs', { role: 'tablist', style: { marginBottom: '14px' } }, Object.entries(CAT).map(([t, c]) => h('button', { role: 'tab', 'aria-selected': String(t === catTab), onclick: () => { catTab = t; viewCatalog().catch(fail); } }, `${c.title} (${data[t].length})`))),
    catTab === 'packages' ? h('p.small.mute', { style: { margin: '0 0 10px' } }, 'ราคาในชีตยังว่าง: ราคาที่เห็นเป็นตัวอย่าง DEV แก้ที่นี่ได้ทันที (หน้าเว็บตรวจราคาใหม่ทุกครั้งก่อนจอง)') : null,
    h('section.card', h('div.table-wrap', h('table', h('thead', h('tr', k.cols.map(([, t]) => h('th', { class: NUM.includes(t) ? 'r' : '' }, t)), catTab === 'drivers' ? h('th', 'บัญชี') : null, h('th', 'สถานะ'), edit ? h('th') : null)),
      h('tbody', rows.map(r => h('tr', k.cols.map(([c]) => h('td', { class: NUM.includes(c) ? 'r num' : '' }, c === 'price_thb' ? baht(r[c]) : String(r[c] ?? ''))),
        catTab === 'drivers' ? h('td', r.username || h('span.mute', '-')) : null,
        h('td', r.active ? h('span.badge.ok', 'ใช้งาน') : h('span.badge', 'ปิด')),
        edit ? h('td.r', h('button.btn.sm', { onclick: () => catDialog(catTab, r) }, 'แก้ไข')) : null)))))));
}
function catDialog(kind, row) {
  const k = CAT[kind], err = h('p.err', { role: 'alert' });
  const NUM = ['hours', 'max_places', 'price_thb', 'seats', 'sort'];
  const f = h('form', { id: 'cat-form', onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    const body = Object.fromEntries(k.cols.map(([c]) => [c, NUM.includes(c) ? Number(f[c].value) : f[c].value])); body.active = f.active.checked;
    try { await api('/api/admin/catalog/' + kind, { method: 'POST', body }); dlg.close(); toast('บันทึกแล้ว'); viewCatalog().catch(fail); } catch (x) { err.textContent = x.message; }
  } }, k.cols.map(([c, t]) => field(t, input({ name: c, value: row ? row[c] : (c === 'sort' ? 0 : ''), type: NUM.includes(c) ? 'number' : 'text', readonly: !!row && c === k.key,
      required: ['package_id', 'vehicle_id', 'driver_id', 'place_id', 'label', 'hours', 'max_places', 'price_thb', 'seats', 'display_name', 'name_th', 'name_en'].includes(c), min: NUM.includes(c) ? 0 : null }),
      c === k.key && row ? '(รหัสเปลี่ยนไม่ได้)' : c === k.key ? '(A-Z 0-9 เช่น EV04)' : null)),
    h('label.check', h('input', { type: 'checkbox', name: 'active', checked: row ? !!row.active : true }), 'ใช้งาน (แสดงให้ลูกค้าเลือก / ใช้จัดคิว)'), err);
  const dlg = dialog((row ? 'แก้ไข' : 'เพิ่ม') + k.title, row ? row[k.key] : '', f, [h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'ยกเลิก'), h('button.btn.pri', { type: 'submit', form: 'cat-form' }, 'บันทึก')]);
}

/* ---------- ผู้ใช้ ---------- */
async function viewUsers() {
  const [users, cat] = await Promise.all([api('/api/admin/users'), api('/api/admin/catalog')]);
  const showPw = (title, pw) => dialog(title, 'แจ้งรหัสนี้กับเจ้าของบัญชีโดยตรง ระบบจะให้ตั้งรหัสใหม่ตอนเข้าสู่ระบบครั้งแรก รหัสนี้จะไม่แสดงอีก',
    h('div', h('p.secret', pw)), [h('button.btn.pri', { type: 'button', onclick: e => e.target.closest('dialog').close() }, 'จดแล้ว')]);
  const add = () => {
    const err = h('p.err', { role: 'alert' });
    const drvWrap = h('div', { hidden: true }, field('ผูกกับคนขับ', select({ name: 'driver_id' }, cat.drivers.filter(d => !d.user_id).map(d => [d.driver_id, `${d.driver_id} · ${d.display_name}`]))));
    const f = h('form', { id: 'u-form', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      try { const r = await api('/api/admin/users', { method: 'POST', body: { username: f.username.value, name: f.uname.value, role: f.role.value, driver_id: f.driver_id?.value } });
        dlg.close(); viewUsers().catch(fail); showPw('บัญชี ' + r.username + ' พร้อมใช้', r.password); } catch (x) { err.textContent = x.message; }
    } },
      field('ชื่อผู้ใช้', input({ name: 'username', required: true, pattern: '[a-z0-9._-]{3,40}', autocapitalize: 'none' }), '(a-z 0-9 . _ -)'), field('ชื่อ-นามสกุล', input({ name: 'uname', maxlength: 80 })),
      field('บทบาท', select({ name: 'role', onchange: e => { drvWrap.hidden = e.target.value !== 'driver'; } }, Object.entries(META.role_label), 'dispatcher')), drvWrap,
      h('p.small.mute', 'เจ้าของ: ทุกอย่าง · จัดคิว: การจองและการชำระ ไม่เห็นผู้ใช้/ตั้งค่า · คนขับ: เห็นเฉพาะงานตัวเอง ไม่เห็นราคา'), err);
    const dlg = dialog('เพิ่มผู้ใช้', 'ระบบสร้างรหัสใช้ครั้งเดียวให้', f, [h('button.btn', { type: 'button', onclick: () => dlg.close() }, 'ยกเลิก'), h('button.btn.pri', { type: 'submit', form: 'u-form' }, 'สร้างบัญชี')]);
  };
  const upd = async (u, body, msg) => { try { const r = await api('/api/admin/users/' + u.id, { method: 'POST', body }); toast(msg); viewUsers().catch(fail); if (r.password) showPw('รหัสใหม่ของ ' + u.username, r.password); } catch (e) { fail(e); } };
  mount(main, pageHead('ผู้ใช้และสิทธิ์', 'หนึ่งคนหนึ่งบัญชี · รหัสเก็บแบบ scrypt · ผิด 5 ครั้งล็อก 15 นาที', h('button.btn.pri', { onclick: add }, icon('plus'), 'เพิ่มผู้ใช้')),
    h('section.card', h('div.table-wrap', h('table.stack', h('thead', h('tr', ['ชื่อผู้ใช้', 'ชื่อ', 'บทบาท', 'เข้าสู่ระบบล่าสุด', 'สถานะ', ''].map(t => h('th', t)))),
      h('tbody', users.map(u => h('tr', h('td', h('b', u.username)), h('td', u.name || '-'), h('td', META.role_label[u.role], u.driver_id ? h('span.mute', ' · ' + u.driver_id) : null),
        h('td.num.hide-sm', u.last_login ? atText(u.last_login) : '-'),
        h('td', !u.active ? h('span.badge', 'ปิด') : u.locked_until > Date.now() ? h('span.badge.bad', 'ล็อกชั่วคราว') : u.must_change ? h('span.badge.warn', 'รอตั้งรหัส') : h('span.badge.ok', 'ใช้งาน')),
        h('td.r', h('div.actions', { style: { justifyContent: 'flex-end' } }, h('button.btn.sm', { onclick: () => upd(u, { reset: true }, 'ตั้งรหัสใหม่แล้ว') }, 'ตั้งรหัสใหม่'),
          u.username !== ME.user.username ? h('button.btn.sm', { class: u.active ? 'danger' : '', onclick: () => upd(u, { active: !u.active }, u.active ? 'ปิดบัญชีแล้ว' : 'เปิดบัญชีแล้ว') }, u.active ? 'ปิดบัญชี' : 'เปิดใช้') : null)))))))));
}

/* ---------- บันทึกการใช้งาน ---------- */
async function viewAudit() {
  const rows = await api('/api/admin/audit?limit=400');
  mount(main, pageHead('บันทึกการใช้งาน', 'ทุกการเปลี่ยนแปลง: ใคร ทำอะไร เมื่อไร (ไม่เก็บ IP ตรง ๆ)'),
    h('section.card', h('div.table-wrap', h('table.stack', h('thead', h('tr', ['เวลา', 'ผู้ใช้', 'การกระทำ', 'รายการ', 'รายละเอียด'].map(t => h('th', t)))),
      h('tbody', rows.map(r => h('tr', h('td.num', atText(r.at)), h('td', r.username), h('td', r.action),
        h('td', r.entity === 'booking' ? h('a', { href: '#/bookings/' + r.entity_id }, r.entity_id) : `${r.entity} ${r.entity_id}`), h('td.small.mute.hide-sm', r.detail))))))));
}

/* ---------- ตั้งค่า ---------- */
async function viewSettings() {
  const s = await api('/api/admin/settings');
  const err = h('p.err', { role: 'alert' });
  const F = (k, label, props = {}, opt) => field(label, input({ name: k, value: s[k], ...props }), opt);
  const f = h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    const body = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, v])); body.require_paid_to_confirm = f.require_paid_to_confirm.checked;
    try { await api('/api/admin/settings', { method: 'POST', body }); toast('บันทึกการตั้งค่าแล้ว'); } catch (x) { err.textContent = x.message; }
  } },
    h('div.row',
      h('section.card', h('div.card-h', h('h2', 'บริษัทและการติดต่อ')), h('div.card-b',
        F('company_name', 'ชื่อที่แสดง'), h('div.grid2', F('company_phone', 'เบอร์โทร'), F('company_line', 'LINE')), F('company_email', 'อีเมล', { type: 'email' }))),
      h('section.card', h('div.card-h', h('div', h('h2', 'กติกาการจอง'), h('p', 'ใช้ทั้งหน้าเว็บและหลังบ้าน เวลาไทย'))), h('div.card-b',
        h('div.grid2', F('open_time', 'รับรอบแรก', { type: 'time', step: 1800 }), F('close_time', 'ส่งกลับไม่เกิน', { type: 'time', step: 1800 })),
        h('div.grid2', F('slot_minutes', 'ช่วงเวลาเริ่ม (นาที)', { type: 'number', min: 15, max: 120 }), F('buffer_minutes', 'พักรถ/ชาร์จหลังทริป (นาที)', { type: 'number', min: 0, max: 240 })),
        h('div.grid2', F('lead_minutes', 'จองล่วงหน้าอย่างน้อย (นาที)', { type: 'number', min: 0 }), F('max_days_ahead', 'จองล่วงหน้าได้ถึง (วัน)', { type: 'number', min: 1, max: 365 })),
        F('hold_minutes', 'กันคิวรอชำระ (นาที)', { type: 'number', min: 5 }),
        h('label.check', h('input', { type: 'checkbox', name: 'require_paid_to_confirm', checked: s.require_paid_to_confirm === '1' }), 'ยืนยันการจองได้เมื่อชำระแล้วเท่านั้น')))),
    h('section.card', h('div.card-h', h('div', h('h2', 'ข้อความการชำระเงิน'), h('p', 'แสดงในหน้าการจองของลูกค้า'))), h('div.card-b',
      field('ภาษาไทย', h('textarea.in', { name: 'payment_note_th', maxlength: 600 }, s.payment_note_th)), field('English', h('textarea.in', { name: 'payment_note_en', maxlength: 600 }, s.payment_note_en)))),
    err, h('div.actions', { style: { marginTop: '14px' } }, h('button.btn.pri', { type: 'submit' }, 'บันทึกการตั้งค่า')));
  mount(main, pageHead('ตั้งค่า', 'เฉพาะเจ้าของ · ทุกการแก้ไขบันทึกในบันทึกการใช้งาน'), f);
}

/* ---------- dialog helper (native <dialog>: focus trap and Esc for free) ---------- */
function dialog(title, sub, content, footer, drawer = false) {
  const d = h('dialog', { class: drawer ? 'drawer' : '', 'aria-label': title },
    h('div.dlg-h', h('div', h('h2', title), sub ? h('p', sub) : null), h('button.btn.icon.ghost', { type: 'button', 'aria-label': 'ปิด', onclick: () => d.close() }, icon('x'))),
    h('div.dlg-b', content), footer ? h('div.dlg-f', footer) : null);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  document.body.append(d); d.showModal();
  return d;
}

start();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
