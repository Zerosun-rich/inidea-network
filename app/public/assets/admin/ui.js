// Back-office UI kit (shadcn-style): element builder, formatting, badges, tables that turn into cards on phones,
// sheets (bottom on phones, right side on desktop), confirm, toast, pickers. No innerHTML with data — text only.
import { ICONS } from '../icons.js';

export const $ = (s, root = document) => root.querySelector(s);
export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') Object.assign(e.style, v);           // CSSOM, allowed by the CSP (no style attributes)
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' && 'value' in e) e.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') e[k] = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(9)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', ('ic ' + cls).trim());
  // the icon set is our own static file (lucide), never user data
  s.innerHTML = ICONS[name] || '';
  return s;
}

/* ---------- formatting ---------- */
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const money = n => r2(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const baht = n => '฿' + r2(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
export const qty = n => Number(n).toLocaleString('th-TH', { maximumFractionDigits: 3 });
const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const dateTh = ymd => { if (!ymd) return '—'; const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number); return d + ' ' + MON[m - 1] + ' ' + String(y + 543).slice(2); };
export const bkk = iso => iso ? new Date(Date.parse(iso) + 7 * 3600_000).toISOString() : '';
export const dt = iso => iso ? dateTh(bkk(iso).slice(0, 10)) + ' ' + bkk(iso).slice(11, 16) : '—';
export const today = () => bkk(new Date().toISOString()).slice(0, 10);
export function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'เมื่อสักครู่'; if (s < 3600) return Math.floor(s / 60) + ' นาทีที่แล้ว'; if (s < 86400) return Math.floor(s / 3600) + ' ชม.ที่แล้ว';
  const d = Math.floor(s / 86400); return d === 1 ? 'เมื่อวาน' : d + ' วันที่แล้ว';
}
export const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');

/* ---------- status badges ---------- */
const TONE = {
  'รออนุมัติ': 'warn', 'อนุมัติ': 'info', 'จ่ายแล้ว': 'ok', 'ไม่อนุมัติ': 'err', 'ยกเลิก': 'muted',
  'ร่าง': 'muted', 'ส่งแล้ว': 'warn',
  'ปกติ': 'ok', 'ถึงจุดสั่งซื้อ': 'warn', 'ติดลบ': 'err',
  'สำรวจ': 'muted', 'เสนอราคา': 'info', 'รอติดตั้ง': 'warn', 'กำลังติดตั้ง': 'info', 'ส่งมอบ': 'ok',
  'ใหม่': 'info', 'ติดต่อแล้ว': 'warn', 'นัดสำรวจ': 'warn', 'เป็นโครงการ': 'ok', 'ปิด': 'muted',
  'รับเข้า': 'ok', 'เบิกออก': 'err', 'ใช้งาน': 'ok', 'พ้นสภาพ': 'muted',
  'ติดตั้งแล้ว': 'info', 'ส่งมอบแล้ว': 'ok', 'ส่งเคลม': 'warn', 'ถอดคืน': 'muted', 'ในประกัน': 'ok', 'ใกล้หมดประกัน': 'warn', 'หมดประกัน': 'err'
};
const LABEL = { 'ส่งแล้ว': 'รอลูกค้าตอบ', 'อนุมัติ:quote': 'ลูกค้าอนุมัติ' };
export const badge = (text, tone) => h('span', { class: 'badge ' + (tone || TONE[text] || 'muted') }, text);
export const quoteBadge = s => badge(s === 'ส่งแล้ว' ? LABEL['ส่งแล้ว'] : s === 'อนุมัติ' ? LABEL['อนุมัติ:quote'] : s, s === 'อนุมัติ' ? 'ok' : TONE[s]);
export const SERVICE = { cabling: 'LAN/ไฟเบอร์', cctv: 'CCTV', wifi: 'Wi‑Fi', smart: 'Smart' };
export const ROLE = { owner: 'เจ้าของ', admin: 'ผู้จัดการ', sales: 'ฝ่ายขาย', stock: 'คลังสินค้า', tech: 'ช่าง' };

/* ---------- building blocks ---------- */
export const btn = (label, { kind = 'primary', ic, onclick, type = 'button', disabled, size = '', title, href } = {}) =>
  h(href ? 'a' : 'button', { class: `btn ${kind} ${size}`.trim(), type: href ? null : type, onclick, disabled, title, href, 'aria-label': !label && title ? title : null }, ic ? icon(ic) : null, label ? h('span', null, label) : null);
export const card = (title, body, { action, cls = '', sub } = {}) =>
  h('section', { class: 'card ' + cls }, title ? h('header', { class: 'card-h' }, h('div', null, h('h2', null, title), sub ? h('p', { class: 'sub' }, sub) : null), action || null) : null, h('div', { class: 'card-b' }, body));
export const kpi = ({ label, value, sub, ic, href, tone = '' }) =>
  h(href ? 'a' : 'div', { class: 'kpi ' + tone, href }, h('div', { class: 'kpi-top' }, h('span', null, label), ic ? icon(ic) : null), h('div', { class: 'kpi-v' }, value), sub ? h('div', { class: 'kpi-s' }, sub) : null);
export const empty = (ic, title, text, action) => h('div', { class: 'empty' }, icon(ic), h('b', null, title), text ? h('p', null, text) : null, action || null);
export const pageHead = (title, sub, ...actions) => h('div', { class: 'page-h' }, h('div', null, h('h1', null, title), sub ? h('p', null, sub) : null), actions.length ? h('div', { class: 'page-a' }, actions) : null);
export function field(label, control, { hint, req, wide } = {}) {
  const id = control.id || (control.id = 'f' + Math.random().toString(36).slice(2, 9));
  return h('div', { class: 'field' + (wide ? ' wide' : '') }, h('label', { for: id }, label, req ? h('i', { class: 'req', 'aria-hidden': 'true' }, ' *') : null), control, hint ? h('small', null, hint) : null);
}
export const input = (attrs = {}) => h('input', { class: 'in', autocomplete: 'off', ...attrs });
export const textarea = (attrs = {}) => h('textarea', { class: 'in', rows: 3, ...attrs });
export function select(options, value, attrs = {}) {
  const s = h('select', { class: 'in', ...attrs });
  for (const o of options) {
    const [v, l, extra] = Array.isArray(o) ? o : [o, o];
    s.append(h('option', { value: v, selected: String(v) === String(value ?? ''), ...(extra || {}) }, l));
  }
  return s;
}
export function tabs(items, active, onChange) {
  return h('div', { class: 'tabs', role: 'tablist' }, items.map(([key, label, count]) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(key === active), onclick: () => onChange(key) }, label, count != null ? h('span', { class: 'count' }, count) : null)));
}

/** Table on wide screens, stacked cards on phones (labels from the column titles). */
export function table(cols, rows, { onRow, emptyText = 'ไม่มีข้อมูล', rowClass } = {}) {
  if (!rows.length) return h('div', { class: 'tbl-empty' }, emptyText);
  return h('div', { class: 'tbl-wrap' }, h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, cols.map(c => h('th', { class: c.cls || '', scope: 'col' }, c.title)))),
    h('tbody', null, rows.map(r => h('tr', { class: (onRow ? 'click ' : '') + (rowClass ? rowClass(r) : ''), tabindex: onRow ? 0 : null,
      onclick: onRow ? e => { if (!e.target.closest('a,button,input,select,label')) onRow(r); } : null,
      onkeydown: onRow ? e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRow(r); } : null },
    cols.map(c => { const v = c.get(r); return h('td', { class: c.cls || '', 'data-label': c.title }, v == null || v === '' ? '—' : v); }))))));
}

/* ---------- toast, sheet, confirm ---------- */
export function toast(msg, tone = 'ok') {
  let box = $('#toasts');
  if (!box) { box = h('div', { id: 'toasts', class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: 'toast ' + tone }, icon(tone === 'err' ? 'circle-x' : tone === 'warn' ? 'triangle-alert' : 'circle-check'), h('span', null, msg));
  box.append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, tone === 'err' ? 6000 : 3200);
}
let sheetOpen = null;
/** A panel for forms: slides up on phones, from the right on desktop. Returns { el, close, body }. */
export function sheet(title, body, { actions = [], wide = false, onClose } = {}) {
  if (sheetOpen) sheetOpen.close();
  const prev = document.activeElement;
  const close = () => { wrap.classList.add('out'); document.removeEventListener('keydown', key); setTimeout(() => wrap.remove(), 180); sheetOpen = null; if (onClose) onClose(); if (prev && prev.focus) prev.focus(); };
  const key = e => { if (e.key === 'Escape') close(); };
  const panel = h('div', { class: 'sheet' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'sheet-h' }, h('h2', null, title), btn('', { kind: 'ghost', ic: 'x', title: 'ปิด', onclick: () => close() })),
    h('div', { class: 'sheet-b' }, body), actions.length ? h('footer', { class: 'sheet-f' }, actions) : null);
  const wrap = h('div', { class: 'overlay', onclick: e => { if (e.target === wrap) close(); } }, panel);
  document.body.append(wrap); document.addEventListener('keydown', key);
  // first field, unless the person already tapped into the panel (never pull focus away from where they type)
  setTimeout(() => { if (panel.contains(document.activeElement)) return; const f = panel.querySelector('input:not([type=hidden]),select,textarea,button.primary'); (f || panel).focus(); }, 30);
  sheetOpen = { close, el: panel };
  return { el: panel, close, body: panel.querySelector('.sheet-b') };
}
export function confirmBox(title, text, { ok = 'ยืนยัน', kind = 'primary', input: withInput } = {}) {
  return new Promise(res => {
    const box = withInput ? textarea({ rows: 3, placeholder: withInput }) : null;
    let done = false;
    const s = sheet(title, h('div', { class: 'stack' }, text ? h('p', { class: 'muted' }, text) : null, box), {
      actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }),
        btn(ok, { kind, onclick: () => { if (withInput && !box.value.trim()) { box.focus(); box.setAttribute('aria-invalid', 'true'); return; } done = true; s.close(); res(withInput ? box.value.trim() : true); } })],
      onClose: () => { if (!done) res(false); }
    });
  });
}
/** Run an async action with the button busy; shows the server's message on failure. */
export async function busy(button, fn) {
  if (button) button.disabled = true;
  try { return await fn(); }
  catch (e) { toast(e.message || 'เกิดข้อผิดพลาด', 'err'); return undefined; }
  finally { if (button) button.disabled = false; }
}

/** Search-as-you-type product picker (name, id, brand) showing stock where it matters. */
export function productPicker(products, { onPick, placeholder = 'ค้นหาสินค้า ชื่อ / รหัส', stockAt, showPrice } = {}) {
  const box = input({ type: 'search', placeholder, 'aria-label': placeholder, role: 'combobox', 'aria-expanded': 'false' });
  const list = h('div', { class: 'pick-list', role: 'listbox', hidden: true });
  let hits = [], active = -1;
  const render = () => {
    const q = box.value.trim().toLowerCase();
    hits = products.filter(p => !q || (p.id + ' ' + p.name).toLowerCase().includes(q)).slice(0, 30);
    list.replaceChildren(...hits.map((p, i) => h('button', { type: 'button', role: 'option', class: 'pick' + (i === active ? ' on' : ''), onmousedown: e => e.preventDefault(), onclick: () => choose(p) },
      h('span', { class: 'pick-n' }, p.name), h('span', { class: 'pick-m' }, p.id,
        stockAt ? ' · มี ' + qty(stockAt(p)) + ' ' + p.unit : '', showPrice && p.price_ref != null ? ' · ' + baht(p.price_ref) : ''))));
    if (!hits.length) list.append(h('div', { class: 'pick-none' }, 'ไม่พบสินค้า'));
    list.hidden = false; box.setAttribute('aria-expanded', 'true');
  };
  const choose = p => { onPick(p); box.value = ''; list.hidden = true; active = -1; box.setAttribute('aria-expanded', 'false'); };
  box.addEventListener('input', () => { active = -1; render(); });
  box.addEventListener('focus', render);
  box.addEventListener('blur', () => setTimeout(() => { list.hidden = true; box.setAttribute('aria-expanded', 'false'); }, 120));
  box.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { active = Math.min(hits.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && hits[Math.max(0, active)]) { choose(hits[Math.max(0, active)]); e.preventDefault(); }
    else if (e.key === 'Escape') list.hidden = true;
  });
  return h('div', { class: 'picker' }, icon('search'), box, list);
}
