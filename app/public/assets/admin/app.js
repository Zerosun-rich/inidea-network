// Back office shell: sign-in, password change, role-based navigation (sidebar on desktop, bottom bar on phones), hash router.
import { h, $, icon, btn, field, input, toast, sheet, busy, ROLE } from './ui.js';
import * as dashboard from './views/dashboard.js';
import * as reqs from './views/reqs.js';
import * as stockV from './views/stock.js';
import * as quotesV from './views/quotes.js';
import * as crmV from './views/crm.js';
import * as setV from './views/settings.js';
import * as people from './views/people.js';
import * as installsV from './views/installs.js';

const root = $('#app');
const state = { me: null, perms: new Set(), csrf: '', look: null, lookAt: 0, counts: {}, countsAt: 0 };

/* ---------- API: JSON, CSRF header on changes, sign-in again on 401 ---------- */
export class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
export async function api(method, path, body) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = state.csrf;
  let r;
  try { r = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', cache: 'no-store' }); }
  catch { throw new ApiError('เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่', 0); }
  const data = await r.json().catch(() => null);
  if (r.status === 401 && !path.startsWith('/api/auth/login')) { const was = !!state.me; state.me = null; showLogin(was ? 'หมดเวลาใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง' : ''); throw new ApiError('กรุณาเข้าสู่ระบบ', 401); }
  if (r.status === 403 && data && data.must_change) { showPassword(true); throw new ApiError(data.error, 403); }
  if (!r.ok) throw new ApiError((data && data.error) || 'เกิดข้อผิดพลาด (' + r.status + ')', r.status);
  return data;
}
const setMe = d => { state.me = d.user; state.perms = new Set(d.perms); state.csrf = d.csrf; };

/* ---------- context handed to every view ---------- */
export const ctx = {
  api, state,
  can: p => Array.isArray(p) ? p.some(x => state.perms.has(x)) : state.perms.has(p),
  async look(force = false) {
    if (force || !state.look || Date.now() - state.lookAt > 60_000) { state.look = await api('GET', '/api/admin/lookups'); state.lookAt = Date.now(); }
    return state.look;
  },
  dirty() { state.lookAt = 0; state.countsAt = 0; },
  go(hash) { if (location.hash === hash) route(); else location.hash = hash; },
  title(t) { document.title = t + ' · IN IDEA NETWORK'; const el = $('.topbar .title'); if (el) el.textContent = t; }
};

/* ---------- navigation by role ---------- */
const NAV = [
  { key: 'dash', href: '#/', label: 'หน้าแรก', ic: 'layout-dashboard', perm: 'dash:view' },
  { key: 'exec', href: '#/exec', label: 'ภาพรวมผู้บริหาร', short: 'ภาพรวม', ic: 'chart-column', perm: 'exec:view' },
  { key: 'myteam', href: '#/myteam', label: 'ทีมของฉัน', ic: 'users-round', perm: 'team:lead', count: 'team_pending' },
  { key: 'mywork', href: '#/mywork', label: 'งานของฉัน', ic: 'list-checks', perm: 'dash:view' },
  { key: 'leads', href: '#/leads', label: 'คำขอสำรวจ', short: 'คำขอ', ic: 'inbox', perm: 'leads:view', count: 'leads_new' },
  { key: 'projects', href: '#/projects', label: 'โครงการ', ic: 'folder-kanban', perm: 'crm:view' },
  { key: 'customers', href: '#/customers', label: 'ลูกค้า', ic: 'building-2', perm: 'crm:view' },
  { key: 'quotes', href: '#/quotes', label: 'ใบเสนอราคา', short: 'ใบเสนอ', ic: 'receipt', perm: 'quotes:view', count: 'quotes_waiting' },
  { key: 'reqs', href: '#/reqs', label: 'ใบเบิก', ic: 'clipboard-list', perm: ['req:create', 'req:approve', 'req:issue'], count: 'reqs' },
  { key: 'stock', href: '#/stock', label: 'สินค้า & สต็อก', short: 'สต็อก', ic: 'boxes', perm: 'stock:view' },
  { key: 'receive', href: '#/receive', label: 'รับของเข้า', short: 'รับเข้า', ic: 'package-plus', perm: 'stock:receive' },
  { key: 'installs', href: '#/installs', label: 'อุปกรณ์ติดตั้ง', short: 'S/N', ic: 'shield-check', perm: 'stock:view' },
  { sec: 'ร้านและทีม' },
  { key: 'portfolio', href: '#/portfolio', label: 'ผลงานหน้าเว็บ', ic: 'image', perm: 'portfolio:edit' },
  { key: 'team', href: '#/team', label: 'ทีมงาน & บัญชี', ic: 'users', perm: 'team:view' },
  { key: 'settings', href: '#/settings', label: 'ข้อมูลบริษัท', ic: 'settings', perm: 'settings:edit' },
  { key: 'audit', href: '#/audit', label: 'บันทึกการใช้งาน', ic: 'history', perm: 'audit:view' },
  { key: 'export', href: '#/export', label: 'ชีตบริษัท', ic: 'file-text', perm: 'export:sheet' }
];
const BOTTOM = { tech: ['dash', 'mywork', 'reqs', 'stock'], stock: ['dash', 'reqs', 'stock', 'receive'], sales: ['dash', 'mywork', 'leads', 'quotes'], admin: ['dash', 'exec', 'reqs', 'quotes'], owner: ['dash', 'exec', 'reqs', 'quotes'] };
// a หัวหน้า (not an executive) gets ทีมของฉัน second, then their role's two main pages
const bottomFor = () => { const b = BOTTOM[state.me.role] || BOTTOM.tech; return ctx.can('team:lead') && !ctx.can('exec:view') ? ['dash', 'myteam', ...b.filter(k => k !== 'dash' && k !== 'mywork').slice(0, 2)] : b; };
const allowed = () => NAV.filter(n => n.sec || ctx.can(n.perm)).filter((n, i, a) => !n.sec || (a[i + 1] && !a[i + 1].sec));

async function counts() {
  if (Date.now() - state.countsAt < 20_000) return state.counts;
  try {
    const d = await api('GET', '/api/admin/dashboard');
    const c = d.cards;
    state.counts = { leads_new: c.leads_new || 0, quotes_waiting: c.quotes_waiting || 0, team_pending: c.team_pending || 0,
      reqs: ctx.can('req:approve') ? c.req_pending : ctx.can('req:issue') ? c.req_to_issue : 0 };
    state.countsAt = Date.now(); state.dash = d;
  } catch { /* keep the old numbers */ }
  return state.counts;
}

/* ---------- screens before the app ---------- */
function authFrame(...kids) {
  root.replaceChildren(h('main', { class: 'auth' }, h('div', { class: 'card' }, h('div', { class: 'card-b' },
    h('div', { class: 'auth-brand' }, h('img', { src: '/assets/img/mark.svg', alt: '' }), 'IN IDEA NETWORK'), ...kids))));
}
function pwInput(attrs) {
  const i = input({ type: 'password', autocomplete: 'current-password', ...attrs });
  const b = btn('', { kind: 'ghost', ic: 'key-round', title: 'แสดงรหัสผ่าน', onclick: () => { i.type = i.type === 'password' ? 'text' : 'password'; } });
  b.classList.add('icon', 'sm');
  return [i, h('div', { class: 'pw' }, i, b)];
}
export function showLogin(message = '') {
  document.title = 'เข้าสู่ระบบ · IN IDEA NETWORK';
  const user = input({ name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true });
  const [pass, passBox] = pwInput({ name: 'password' });
  const err = h('p', { class: 'err', role: 'alert' }, message);
  const go = btn('เข้าสู่ระบบ', { type: 'submit', kind: 'primary', size: 'block' });
  authFrame(h('p', { class: 'muted' }, 'ระบบหลังบ้านสำหรับทีมงาน'),
    h('form', { onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      await busy(go, async () => {
        try { setMe(await api('POST', '/api/auth/login', { username: user.value, password: pass.value })); }
        catch (x) { err.textContent = x.message; pass.select(); return; }
        if (state.me.must_change) showPassword(true); else start();
      });
    } }, field('ชื่อผู้ใช้', user), field('รหัสผ่าน', passBox), err, go),
    h('p', { class: 'muted', style: { fontSize: '13px', marginTop: '14px' } }, 'ลืมรหัสผ่าน? ให้เจ้าของระบบกด "รีเซ็ตรหัส" ในหน้าทีมงาน'));
  setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) user.focus(); }, 30);
}
/** First start on the server: the owner makes their own account with the setup code from the hosting dashboard. */
function showSetup() {
  document.title = 'ตั้งค่าครั้งแรก · IN IDEA NETWORK';
  const code = input({ name: 'setup', autocomplete: 'off', spellcheck: 'false', required: true });
  const user = input({ name: 'username', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, value: 'owner' });
  const [p1, p1Box] = pwInput({ autocomplete: 'new-password' }), [p2, p2Box] = pwInput({ autocomplete: 'new-password' });
  const err = h('p', { class: 'err', role: 'alert' });
  const go = btn('สร้างบัญชีเจ้าของ', { type: 'submit', kind: 'primary', size: 'block' });
  authFrame(h('h1', { style: { fontSize: '20px', margin: '8px 0 4px' } }, 'ตั้งค่าครั้งแรก'),
    h('p', { class: 'muted', style: { marginBottom: '14px' } }, 'สร้างบัญชีเจ้าของระบบ — รหัสตั้งค่าอยู่ที่ Render → บริการนี้ → Environment → INI_SETUP_CODE'),
    h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      if (p1.value !== p2.value) { err.textContent = 'รหัสผ่านทั้งสองช่องไม่ตรงกัน'; return; }
      await busy(go, async () => {
        try { setMe(await api('POST', '/api/setup', { code: code.value, username: user.value, password: p1.value })); }
        catch (x) { err.textContent = x.message; return; }
        toast('สร้างบัญชีเจ้าของแล้ว'); start();
      });
    } }, field('รหัสตั้งค่า (INI_SETUP_CODE)', code), field('ชื่อผู้ใช้', user, { hint: 'a-z 0-9 . _ - อย่างน้อย 3 ตัว' }),
      field('รหัสผ่าน', p1Box, { hint: 'อย่างน้อย 10 ตัวอักษร ไม่มีชื่อผู้ใช้ และไม่ใช่รหัสที่เดาง่าย' }), field('พิมพ์รหัสผ่านอีกครั้ง', p2Box), err, go));
  setTimeout(() => code.focus(), 30);
}
export function showPassword(forced) {
  const [cur, curBox] = pwInput({ autocomplete: 'current-password' });
  const [n1, n1Box] = pwInput({ autocomplete: 'new-password' });
  const [n2, n2Box] = pwInput({ autocomplete: 'new-password' });
  const err = h('p', { class: 'err', role: 'alert' });
  const go = btn('บันทึกรหัสใหม่', { type: 'submit', size: 'block' });
  const form = h('form', { class: 'form', onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (n1.value !== n2.value) { err.textContent = 'รหัสใหม่ทั้งสองช่องไม่ตรงกัน'; return; }
    await busy(go, async () => {
      try { setMe(await api('POST', '/api/auth/password', { current: cur.value, next: n1.value })); }
      catch (x) { err.textContent = x.message; return; }
      toast('เปลี่ยนรหัสผ่านแล้ว'); if (forced) start(); else s && s.close();
    });
  } }, field(forced ? 'รหัสใช้ครั้งเดียวที่ได้รับ' : 'รหัสผ่านปัจจุบัน', curBox), field('รหัสใหม่', n1Box, { hint: 'อย่างน้อย 10 ตัวอักษร ไม่มีชื่อผู้ใช้ และไม่ใช่รหัสที่เดาง่าย' }), field('พิมพ์รหัสใหม่อีกครั้ง', n2Box), err, go);
  let s = null;
  if (forced) { authFrame(h('h1', { style: { fontSize: '20px', margin: '8px 0 4px' } }, 'ตั้งรหัสผ่านของคุณ'), h('p', { class: 'muted', style: { marginBottom: '14px' } }, 'ครั้งแรกที่เข้าใช้ ต้องเปลี่ยนจากรหัสใช้ครั้งเดียวเป็นรหัสของคุณเอง'), form); setTimeout(() => cur.focus(), 30); }
  else s = sheet('เปลี่ยนรหัสผ่าน', form);
}
async function logout() { try { await api('POST', '/api/auth/logout', {}); } catch { /* signed out anyway */ } state.me = null; location.hash = ''; showLogin('ออกจากระบบแล้ว'); }
const savedTheme = () => { try { return localStorage.getItem('ini-theme') || 'system'; } catch { return 'system'; } };
function theme(next) {
  const order = ['system', 'light', 'dark'], cur = savedTheme();
  const t = next || order[(order.indexOf(cur) + 1) % 3];
  try { t === 'system' ? localStorage.removeItem('ini-theme') : localStorage.setItem('ini-theme', t); } catch { /* private mode */ }
  if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
  return t;
}
const THEME_LABEL = { system: 'ธีม: ตามเครื่อง', light: 'ธีม: สว่าง', dark: 'ธีม: มืด' };

/* ---------- the shell ---------- */
const ROUTES = [
  [/^#?\/?$/, dashboard.view, 'dash:view', 'dash'],
  [/^#\/exec$/, people.exec, 'exec:view', 'exec'],
  [/^#\/team\/([\w-]+)$/, people.team, 'exec:view', 'exec'],
  [/^#\/myteam$/, ctx => people.team(ctx), 'team:lead', 'myteam'],
  [/^#\/mywork$/, people.mine, 'dash:view', 'mywork'],
  [/^#\/leads$/, crmV.leads, 'leads:view', 'leads'],
  [/^#\/projects$/, crmV.projects, 'crm:view', 'projects'],
  [/^#\/projects\/([\w-]+)$/, crmV.project, 'crm:view', 'projects'],
  [/^#\/customers$/, crmV.customers, 'crm:view', 'customers'],
  [/^#\/reqs$/, reqs.list, ['req:create', 'req:approve', 'req:issue'], 'reqs'],
  [/^#\/reqs\/new$/, reqs.create, 'req:create', 'reqs'],
  [/^#\/reqs\/([\w-]+)$/, reqs.detail, ['req:create', 'req:approve', 'req:issue'], 'reqs'],
  [/^#\/stock$/, stockV.list, 'stock:view', 'stock'],
  [/^#\/stock\/([\w-]+)$/, stockV.detail, 'stock:view', 'stock'],
  [/^#\/receive$/, stockV.receive, 'stock:receive', 'receive'],
  [/^#\/installs(?:\/(soon|claim|all))?$/, installsV.list, 'stock:view', 'installs'],
  [/^#\/quotes$/, quotesV.list, 'quotes:view', 'quotes'],
  [/^#\/quotes\/([\w-]+)$/, quotesV.editor, 'quotes:view', 'quotes'],
  [/^#\/portfolio$/, setV.portfolio, 'portfolio:edit', 'portfolio'],
  [/^#\/team$/, setV.team, 'team:view', 'team'],
  [/^#\/settings$/, setV.settings, 'settings:edit', 'settings'],
  [/^#\/audit$/, setV.audit, 'audit:view', 'audit'],
  [/^#\/export$/, setV.exportView, 'export:sheet', 'export']
];
let current = '', lastHash = '';
function menuSheet() {
  const s = sheet('เมนู', h('div', { class: 'stack' },
    h('nav', { class: 'nav-list', 'aria-label': 'เมนูทั้งหมด' }, allowed().map(n => n.sec ? h('div', { class: 'nav-sec' }, n.sec)
      : h('a', { href: n.href, onclick: () => s.close(), 'aria-current': current === n.key ? 'page' : null }, icon(n.ic), n.label))),
    meBlock(() => s.close())));
}
function meBlock(after = () => {}) {
  const tb = btn('', { kind: 'ghost', size: 'sm', ic: 'moon', title: THEME_LABEL[savedTheme()], onclick: () => { const t = THEME_LABEL[theme()]; tb.title = t; tb.setAttribute('aria-label', t); toast(t); } });
  return h('div', { class: 'me' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, (state.me.name || state.me.username).slice(0, 1)),
    h('div', { class: 'grow', style: { minWidth: 0 } }, h('b', null, state.me.name || state.me.username), h('small', null, ROLE[state.me.role] + (state.me.is_head ? ' · หัวหน้าทีม' : '') + ' · ' + state.me.username),
      h('div', { class: 'row', style: { marginTop: '6px', gap: '2px' } }, tb,
        btn('', { kind: 'ghost', size: 'sm', ic: 'key-round', title: 'เปลี่ยนรหัสผ่าน', onclick: () => { after(); showPassword(false); } }),
        btn('ออกจากระบบ', { kind: 'ghost', size: 'sm', ic: 'log-out', onclick: () => { after(); logout(); } }))));
}
function shell(navKey, c) {
  const items = allowed();
  const bottomKeys = bottomFor().filter(k => items.some(n => n.key === k));
  const dot = n => n.count && c[n.count] ? h('span', { class: 'dot' }, c[n.count] > 99 ? '99+' : c[n.count]) : null;
  const main = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  root.replaceChildren(h('div', { class: 'app' },
    h('aside', { class: 'side', 'aria-label': 'เมนูหลัก' },
      h('a', { class: 'brand', href: '#/' }, h('img', { src: '/assets/img/mark.svg', alt: '' }), h('span', null, 'IN IDEA ', h('b', null, 'NETWORK'))),
      h('nav', { class: 'nav-list' }, items.map(n => n.sec ? h('div', { class: 'nav-sec' }, n.sec) : h('a', { href: n.href, 'aria-current': navKey === n.key ? 'page' : null }, icon(n.ic), n.label, dot(n)))),
      meBlock()),
    h('div', { style: { minWidth: 0 } },
      h('header', { class: 'topbar' }, h('img', { class: 'brandmini', src: '/assets/img/mark.svg', alt: '' }), h('div', { class: 'title grow' }, ''),
        h('span', { class: 'muted', style: { fontSize: '13px' } }, ROLE[state.me.role])),
      main),
    h('nav', { class: 'bottom', 'aria-label': 'เมนูด่วน' },
      bottomKeys.map(k => { const n = items.find(x => x.key === k); return h('a', { href: n.href, 'aria-current': navKey === k ? 'page' : null }, icon(n.ic), n.short || n.label, dot(n)); }),
      h('button', { type: 'button', onclick: menuSheet }, icon('ellipsis'), 'เมนู'))));
  return main;
}
async function route() {
  if (!state.me) return;
  const hash = location.hash || '#/';
  // leaving a quotation with unsaved lines
  if (lastHash && hash !== lastHash && quotesV.isDirty()) {
    if (!window.confirm('ใบเสนอราคายังไม่ได้บันทึก — ออกจากหน้านี้โดยไม่บันทึก?')) { history.replaceState(null, '', lastHash); return; }
  }
  quotesV.clearGuard();
  lastHash = hash;
  const hit = ROUTES.find(([re]) => re.test(hash));
  if (!hit) { location.hash = '#/'; return; }
  const [re, view, perm, navKey] = hit;
  if (!ctx.can(perm)) { toast('ไม่มีสิทธิ์ใช้งานส่วนนี้', 'warn'); location.hash = '#/'; return; }
  current = navKey;
  const c = await counts();
  const main = shell(navKey, c);
  main.append(h('div', { class: 'loading' }, 'กำลังโหลด…'));
  const params = hash.match(re).slice(1);
  try {
    const out = await view(ctx, ...params);
    if (current === navKey && out) { main.replaceChildren(out); main.focus({ preventScroll: true }); window.scrollTo(0, 0); }
  } catch (e) {
    if (e.status === 401 || (e.status === 403 && /รหัสผ่าน/.test(e.message))) return;
    main.replaceChildren(h('div', { class: 'empty' }, icon('circle-alert'), h('b', null, 'เปิดหน้านี้ไม่สำเร็จ'), h('p', null, e.message), btn('ลองใหม่', { kind: 'outline', onclick: route })));
  }
}
function start() { window.removeEventListener('hashchange', route); window.addEventListener('hashchange', route); route(); }

theme(savedTheme());
if ('serviceWorker' in navigator && !(window.google && window.google.script) && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)))
  navigator.serviceWorker.register('/sw.js', { scope: '/admin' }).catch(() => { /* the app works without it */ });
(async () => {
  try { const d = await api('GET', '/api/auth/me'); if (!d.user) { if (d.setup) showSetup(); else showLogin(); return; } setMe(d); if (state.me.must_change) showPassword(true); else start(); }
  catch (e) { if (e.status !== 401 && e.status !== 403) showLogin(e.message); }
})();
