// Customer site: services (tabs), real work photos, and the one form "ขอสำรวจหน้างาน". Gets only public data from the server.
import { h, $, mount, api } from './dom.js';

const IMG = { cabling: '/assets/img/svc-cabling.svg', cctv: '/assets/img/svc-cctv.svg', wifi: '/assets/img/svc-wifi.svg', smart: '/assets/img/svc-smart.svg' };
let data = null, current = 'cabling', filter = '';
const opened = Date.now();

function renderServices() {
  mount($('#svc-tabs'), data.services.map(s => h('button', { type: 'button', role: 'tab', id: 'tab-' + s.key, 'aria-selected': String(s.key === current), 'aria-controls': 'svc-panel',
    onclick: () => { current = s.key; renderServices(); } }, h('b', s.title), h('span', s.short))));
  const s = data.services.find(x => x.key === current);
  mount($('#svc-panel'), h('img', { src: IMG[s.key], alt: s.title, width: 640, height: 440 }),
    h('div', h('h3', s.title), h('p', s.short), h('ul.ticks', s.points.map(p => h('li', p))),
      h('a.btn.btn-pri', { href: '#survey', onclick: () => { const box = $(`#svc-pick input[value="${s.key}"]`); if (box) box.checked = true; } }, 'ขอสำรวจงาน' + s.title.split(' ')[0])));
  $('#svc-panel').setAttribute('aria-labelledby', 'tab-' + s.key);
}
function renderWork() {
  const list = data.portfolio.filter(p => !filter || p.service === filter);
  const name = k => data.services.find(s => s.key === k)?.title || k;
  mount($('#work-filter'), [['', 'ทั้งหมด'], ...data.services.map(s => [s.key, s.title])].map(([k, t]) =>
    h('button', { type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; renderWork(); } }, t)));
  $('#work-filter').hidden = !data.portfolio.length;
  mount($('#work-grid'), list.length ? list.map(p => h('article.work', h('img', { src: p.image, alt: p.title, loading: 'lazy', width: 800, height: 600 }),
      h('div', h('b', p.title), h('small', [name(p.service), p.place].filter(Boolean).join(' · ')), p.caption ? h('p.fine', p.caption) : null)))
    : h('div.work-empty', data.services.map(s => h('figure', h('img', { src: IMG[s.key], alt: '' }), h('figcaption', s.title))),
      h('p', data.portfolio.length ? 'ยังไม่มีผลงานในหมวดนี้' : 'รูปผลงานจริงจะแสดงที่นี่เมื่อทีมงานเพิ่มจากหลังบ้าน')));
}
function renderContact() {
  const c = data.company;
  mount($('#contact-list'), c.phone ? h('a', { href: 'tel:' + c.phone.replace(/[^\d+]/g, '') }, 'โทร ' + c.phone) : null, c.line ? h('span', 'LINE: ' + c.line) : null,
    c.email ? h('a', { href: 'mailto:' + c.email }, c.email) : null, c.address ? h('span.fine', c.address) : null);
  if (c.service_area) { const n = $('#area-note'); n.textContent = 'พื้นที่ให้บริการ: ' + c.service_area; n.hidden = false; }
}
function renderPick() {
  mount($('#svc-pick'), data.services.map(s => h('label.pick', h('input', { type: 'checkbox', name: 'services', value: s.key }), s.title)));
}

const form = $('#survey-form');
form.addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#sv-err'); err.textContent = '';
  for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
  const f = Object.fromEntries(['name', 'phone', 'line_id', 'email', 'area', 'address', 'detail', 'preferred_date', 'website'].map(k => [k, form[k].value.trim()]));
  const services = [...form.querySelectorAll('input[name=services]:checked')].map(i => i.value);
  const bad = (name, msg) => { if (form[name]) form[name].setAttribute('aria-invalid', 'true'); err.textContent = msg; form[name]?.focus?.(); };
  if (!services.length) return bad('', 'กรุณาเลือกบริการอย่างน้อย 1 อย่าง');
  if (!f.name) return bad('name', 'กรุณากรอกชื่อผู้ติดต่อ');
  if (!/^(0\d{8,9}|\+66\d{8,9})$/.test(f.phone.replace(/[\s-]/g, ''))) return bad('phone', 'กรุณากรอกเบอร์โทรให้ถูกต้อง เช่น 081-234-5678');
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return bad('email', 'อีเมลไม่ถูกต้อง');
  if (!f.area) return bad('area', 'กรุณาระบุพื้นที่');
  if (!form.consent.checked) return bad('consent', 'กรุณายินยอมให้ติดต่อกลับก่อนส่ง');
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'กำลังส่ง…';
  try {
    const r = await api('/api/public/survey', { method: 'POST', body: { ...f, services, consent: true, elapsed: Date.now() - opened } });
    mount(form, h('div.done', { role: 'status' }, h('div.big', '✓'), h('h3', 'ได้รับคำขอแล้ว'), h('p', 'เลขที่คำขอ'), h('p.ref', r.id),
      h('p', 'ทีมงานจะโทรกลับที่เบอร์ ' + f.phone + ' เพื่อนัดวันสำรวจ')));
  } catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'ส่งคำขอสำรวจ'; }
});

(async () => {
  try { data = await api('/api/public/site'); }
  catch { data = { company: {}, services: [], portfolio: [] }; mount($('#svc-panel'), h('p', 'โหลดข้อมูลไม่สำเร็จ กรุณารีเฟรชหน้านี้')); return; }
  renderServices(); renderWork(); renderContact(); renderPick();
  if (location.hash === '#survey') $('#survey').scrollIntoView();
})();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
