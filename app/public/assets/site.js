// Customer site: company contact + real-work photos from /api/public/site, and the survey request form.
import { icon } from './icons.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const LABEL = { cabling: 'LAN / ไฟเบอร์', cctv: 'CCTV', wifi: 'Wi‑Fi', smart: 'Smart' };
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};
const svg = name => { const t = document.createElement('template'); t.innerHTML = icon(name); return t.content.firstChild; };

/* menu on phones */
const nav = $('.nav'), toggle = $('.nav-toggle');
toggle.addEventListener('click', () => { const open = nav.classList.toggle('open'); toggle.setAttribute('aria-expanded', open); toggle.replaceChildren(svg(open ? 'x' : 'menu')); });
$$('.nav-links a').forEach(a => a.addEventListener('click', () => { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); toggle.replaceChildren(svg('menu')); }));
$('#year').textContent = String(new Date().getFullYear());

/* company details + photos */
let photos = [];
function contactItems(c) {
  const out = [];
  if (c.company_phone) out.push(el('li', {}, el('a', { href: 'tel:' + c.company_phone.replace(/[^0-9+]/g, '') }, svg('phone'), c.company_phone.replace(/^(\d{3})(\d{3})(\d{3,4})$/, '$1-$2-$3'))));
  if (c.company_line) out.push(el('li', {}, el('span', {}, svg('message-circle'), 'LINE ' + c.company_line)));
  if (c.company_email) out.push(el('li', {}, el('a', { href: 'mailto:' + c.company_email }, svg('mail'), c.company_email)));
  if (c.service_area) out.push(el('li', {}, el('span', {}, svg('map-pin'), c.service_area)));
  return out;
}
function renderGallery(filter = '') {
  const list = photos.filter(p => !filter || p.service === filter);
  $('#gallery').replaceChildren(...list.map(p => el('figure', { class: 'shot' },
    el('img', { src: p.image, alt: p.title, loading: 'lazy', width: 800, height: 600 }),
    el('figcaption', {}, el('b', {}, p.title), [LABEL[p.service], p.place].filter(Boolean).join(' · ')))));
  $('#emptyWork').hidden = list.length > 0;
}
$$('.chips button').forEach(b => b.addEventListener('click', () => {
  $$('.chips button').forEach(x => x.setAttribute('aria-selected', String(x === b)));
  renderGallery(b.dataset.filter);
}));
fetch('/api/public/site', { headers: { accept: 'application/json' } }).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(d => {
  photos = d.portfolio || [];
  renderGallery();
  $('#contactList').replaceChildren(...contactItems(d.company));
  $('#footContact').replaceChildren(...contactItems(d.company));
  if (d.company.service_area) $('#footArea').textContent = 'ให้บริการ ' + d.company.service_area;
}).catch(() => { $('#emptyWork').hidden = false; });

/* "ขอสำรวจงานนี้" → tick that service and go to the form */
const form = $('#surveyForm');
$$('[data-pick]').forEach(b => b.addEventListener('click', () => {
  const box = form.querySelector(`input[name="services"][value="${b.dataset.pick}"]`);
  if (box) box.checked = true;
  $('#survey').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  setTimeout(() => form.querySelector('input[name="name"]').focus({ preventScroll: true }), 450);
}));

/* hide the sticky button while the form is on screen */
const cta = $('#mobileCta');
new IntersectionObserver(es => es.forEach(e => cta.classList.toggle('hide', e.isIntersecting)), { threshold: 0.15 }).observe($('#survey'));

/* the form */
const opened = Date.now();
const msg = $('#formMsg');
const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
form.preferred_date.min = today;
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');
let token = newToken();
function check() {
  const bad = [];
  const mark = (input, ok) => { input.setAttribute('aria-invalid', String(!ok)); if (!ok) bad.push(input); };
  if (!$$('input[name="services"]:checked').length) bad.push(form.querySelector('input[name="services"]'));
  mark(form.name, form.name.value.trim().length > 0);
  mark(form.phone, /^0\d{8,9}$/.test(form.phone.value.replace(/[\s-]/g, '').replace(/^\+66/, '0')));
  mark(form.area, form.area.value.trim().length > 0);
  if (!form.consent.checked) bad.push(form.consent);
  return bad;
}
form.addEventListener('submit', async e => {
  e.preventDefault();
  msg.textContent = '';
  const bad = check();
  if (bad.length) {
    const first = bad[0];
    msg.textContent = first.name === 'services' ? 'เลือกงานที่ต้องการอย่างน้อย 1 อย่าง' : first.name === 'phone' ? 'กรุณากรอกเบอร์โทรให้ถูกต้อง (เช่น 081-234-5678)'
      : first.name === 'consent' ? 'กรุณายินยอมให้ติดต่อกลับก่อนส่งคำขอ' : 'กรุณากรอกข้อมูลที่จำเป็นให้ครบ';
    first.focus();
    return;
  }
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  try {
    const body = {
      services: $$('input[name="services"]:checked').map(x => x.value), name: form.name.value, phone: form.phone.value, area: form.area.value,
      line_id: form.line_id.value, detail: form.detail.value, address: form.address.value, preferred_date: form.preferred_date.value,
      consent: form.consent.checked, website: form.website.value, elapsed: Date.now() - opened, token
    };
    const r = await fetch('/api/public/survey', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'ส่งไม่สำเร็จ กรุณาลองใหม่');
    $('#doneId').textContent = d.id;
    $('#doneNote').textContent = 'ทีมงานจะโทรกลับที่เบอร์ ' + form.phone.value + ' เพื่อนัดวันสำรวจ';
    form.hidden = true; $('#done').hidden = false; $('#done').focus();
  } catch (err) {
    msg.textContent = err.message || 'ส่งไม่สำเร็จ กรุณาลองใหม่';
  } finally { btn.disabled = false; }
});
$('#again').addEventListener('click', () => { form.reset(); token = newToken(); form.hidden = false; $('#done').hidden = true; form.name.focus(); });
