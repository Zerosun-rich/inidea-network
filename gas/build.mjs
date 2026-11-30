#!/usr/bin/env node
/**
 * Build src/Site.html and src/Admin.html for Apps Script from the new system's front end (../inidea/public).
 * Same screens as the Node version, bundled into one file each (Apps Script serves HTML files, not folders):
 *  - ES modules → one classic script; api() → google.script.run (publicSite / publicSurvey / api with a signed token in localStorage)
 *  - team routes /api/admin/… → /api/v2/… (src/V2.gs); permission names of the sheet version are given the new screens' names
 *  - CSS inlined, pictures as data: URIs, fonts from Google Fonts (same families as the self-hosted ones)
 *  - what a page inside Apps Script's frame cannot do is swapped: quotation print page → preview in a dialog + PDF in Drive,
 *    CSV export → link to the company sheet (it IS the database here), service worker → none
 * Every patch must match exactly once, so a change in ../inidea/public fails the build instead of shipping silently.
 * Usage: node build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.resolve(HERE, '../inidea/public'), OUT = path.resolve(HERE, 'src');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8').replace(/^﻿/, '');
const FONTS = 'https://fonts.googleapis.com/css2?family=Anuphan:wght@600;700&family=Inter:wght@400;500;600;700&family=Noto+Sans+Thai:wght@400;500;600;700&display=swap';
const IMG = name => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(PUB, 'assets/img', name)).toString('base64');
// the 4 services as the Node server sends them (inidea/src/domain/site.js) — read from the source, not copied by hand
const siteSrc = fs.readFileSync(path.resolve(HERE, '../inidea/src/domain/site.js'), 'utf8');
const SERVICE_INFO = JSON.stringify(Function('return ' + /export const SERVICE_INFO = (\[[\s\S]*?\n\]);/.exec(siteSrc)[1])());

/* ---------- patches: [file, find, replace] — each find must occur exactly once ---------- */
const PATCHES = [
  /* dom.js: one server call for everything */
  ['assets/dom.js', { from: '/** JSON API. Team requests send the session\'s CSRF token; errors come back in Thai and English. */', to: '\nexport const baht' },
    `/** Server calls through google.script.run: the public site uses publicSite / publicSurvey, the team uses api(method, path, body, token). */
const TOKEN_KEY = 'ini2-token';
let memToken = '';
const tokenGet = () => { try { return localStorage.getItem(TOKEN_KEY) || memToken; } catch { return memToken; } };
const tokenSet = t => { memToken = t || ''; try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* private mode: this tab only */ } };
export const setCsrf = () => {};
const err = (msg, status, extra) => Object.assign(new Error(msg), { status }, extra || {});
export async function api(path, { method = 'GET', body } = {}) {
  let r;
  if (path === '/api/public/site') {
    try { r = await gasCall('publicSite'); } catch { throw err('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', 0); }
    const c = r.company || {};
    return { company: { name: c.company_name, phone: c.company_phone, email: c.company_email, line: c.company_line, service_area: c.service_area, address: '' },
      services: SERVICE_INFO, portfolio: r.portfolio || [] };
  }
  if (path === '/api/public/survey') {
    try { r = await gasCall('publicSurvey', body); } catch { throw err('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', 0); }
    if (!r || r.error || !r.id) throw err((r && r.error) || 'ส่งไม่สำเร็จ กรุณาลองใหม่', 400);
    return r;
  }
  try { r = await gasCall('api', method, path.replace(/^\\/api\\/admin\\//, '/api/v2/'), body === undefined ? null : body, tokenGet()); }
  catch { throw err('เชื่อมต่อไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', 0); }
  const status = (r && r.status) || 500, data = (r && r.data) || {};
  if (data.token) tokenSet(data.token);
  if (path === '/api/auth/logout' || status === 401) tokenSet('');
  if (status !== 200) throw err(data.error || 'เกิดข้อผิดพลาด (' + status + ')', status, { mustChange: data.must_change });
  return data;
}
`],

  /* admin: the sheet version's permission names → the names the new screens check */
  ['assets/admin.js', "    ME = m; setCsrf(m.csrf);",
    `    const alias = { 'dash:view': 'dash', 'users:manage': 'users:edit', 'export:sheet': 'export', 'settings:edit': 'master:edit', 'team:lead': 'req:approve' }; // a หัวหน้า approves their ลูกทีม's (the server checks which)
    m.perms = m.perms.concat(m.perms.map(p => alias[p]).filter(Boolean));
    ME = m; setCsrf(m.csrf);`],
  ['assets/admin.js', "    if (m.signed_in === false) return m.setup ? setupView() : loginView();", "    if (m.signed_in === false) return loginView();"],
  ['assets/admin.js', "h('nav.nav', h('a', { href: '/', target: '_blank', rel: 'noopener' }, icon('globe'), h('span', 'หน้าเว็บลูกค้า'))),",
    "h('nav.nav', h('a', { href: WEB_URL, target: '_blank', rel: 'noopener' }, icon('globe'), h('span', 'หน้าเว็บลูกค้า')), META.sheet_url ? h('a', { href: META.sheet_url, target: '_blank', rel: 'noopener' }, icon('db'), h('span', 'เปิดชีตบริษัท')) : null),"],
  /* CSV links: the sheet is the database here */
  ['assets/admin.js', "can('export') ? h('a.btn', { href: '/api/admin/export/_คำขอสำรวจ.csv' }, icon('download'), 'CSV') : null",
    "META.sheet_url ? h('a.btn', { href: META.sheet_url, target: '_blank', rel: 'noopener' }, icon('db'), 'ดูในชีต') : null"],
  ['assets/admin.js', "can('export') ? h('a.btn', { href: '/api/admin/export/ทะเบียนราคา.csv' }, icon('download'), 'CSV') : null,",
    "META.sheet_url ? h('a.btn', { href: META.sheet_url, target: '_blank', rel: 'noopener' }, icon('db'), 'ดูในชีต') : null,"],
  ['assets/admin.js', "can('export') ? h('a.btn', { href: '/api/admin/export/สินค้า.csv' }, icon('download'), 'CSV') : null,",
    "META.sheet_url ? h('a.btn', { href: META.sheet_url, target: '_blank', rel: 'noopener' }, icon('db'), 'ดูในชีต') : null,"],
  ['assets/admin.js', { from: 'VIEWS.export = async () => {', to: '\nVIEWS.settings' },
    `VIEWS.export = async () => {
  const tabs = await get('/export');
  mount(main, pageHead('ชีตบริษัท', 'ระบบเขียนลงชีต "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา" ทันทีที่กดบันทึก ไม่ต้องส่งออก',
    META.sheet_url ? h('a.btn.pri', { href: META.sheet_url, target: '_blank', rel: 'noopener' }, icon('db'), 'เปิดชีต') : null),
    h('section.card', table(['แท็บ', 'คอลัมน์', 'แถวข้อมูล'], tabs.map(t => ({ cells: [h('td', h('b', t.tab)), h('td.num', String(t.columns)), h('td.num', String(t.rows))] })), { cls: '' })),
    h('p.small.mute', 'ห้ามย้าย ลบ หรือแทรกคอลัมน์ในแท็บเหล่านี้ (เพิ่มคอลัมน์ทางขวาสุดได้) · คอลัมน์สูตรชีตคำนวณเอง · แท็บที่ขึ้นต้นด้วย _ ระบบใช้เอง · ชีตมีต้นทุนและข้อมูลลูกค้า อย่าแชร์ให้คนนอก'));
};`],
  ['assets/admin.js', "['export', 'ส่งออกเข้าชีต', 'download', 'export']", "['export', 'ชีตบริษัท', 'db', 'export']"],
  /* quotation: preview in a dialog, PDF saved in Drive (no separate print page inside Apps Script) */
  ['assets/admin.js', "id ? h('a.btn', { href: `/admin/quotes/${q.id}/print`, target: '_blank', rel: 'noopener' }, icon('printer'), 'ดูตัวอย่าง / PDF') : null,",
    "id ? h('button.btn', { onclick: () => quotePreview(q) }, icon('printer'), 'ดูตัวอย่าง / PDF') : null,"],
  ['assets/admin.js', '/* ---------- ใบเบิก ---------- */',
    `function quotePreview(q) {
  const frame = h('iframe', { title: 'ตัวอย่างใบเสนอราคา ' + q.id, style: { width: '100%', height: '70vh', border: '1px solid var(--line)', borderRadius: '8px', background: '#fff' } });
  const links = h('div.actions');
  const show = (url, fresh) => mount(links, h('a.btn.sm', { href: url, target: '_blank', rel: 'noopener', class: fresh ? 'pri' : '' }, icon('file'), fresh ? 'เปิด PDF' : 'เปิด PDF ล่าสุด'), h('span.small.mute', 'ใครมีลิงก์เปิดดูได้ ส่งให้ลูกค้ารายนี้เท่านั้น'));
  if (q.pdf_link) show(q.pdf_link, false);
  const mk = can('quotes:edit') ? h('button.btn.pri', { onclick: async e => { e.target.disabled = true; try { const r = await post('/quotes/' + q.id + '/pdf', {}); show(r.url, true); toast('สร้าง PDF ใน Drive แล้ว'); } catch (x) { fail(x); } e.target.disabled = false; } }, icon('file'), 'สร้าง PDF ใน Drive') : null;
  const pr = h('button.btn', { onclick: () => { const w = window.open('', '_blank'); if (!w || !frame.srcdoc) { toast('เบราว์เซอร์บล็อกหน้าต่างใหม่ ใช้ "สร้าง PDF ใน Drive"', true); return; }
    w.document.open(); w.document.write(frame.srcdoc.replace('</body>', '<scr' + 'ipt>window.onload=function(){setTimeout(function(){window.print()},400)}</scr' + 'ipt></body>')); w.document.close(); } }, icon('printer'), 'พิมพ์ / บันทึก PDF');
  dialog('ตัวอย่าง ' + q.id, 'ตรวจก่อนส่ง · PDF เก็บในโฟลเดอร์ IN IDEA NETWORK/ใบเสนอราคา ของ Google Drive และลิงก์อยู่ในทะเบียนราคา', h('div', links, frame), [pr, mk].filter(Boolean), true);
  get('/quotes/' + q.id + '/print').then(r => { frame.srcdoc = r.html; }).catch(fail);
}

/* ---------- ใบเบิก ---------- */`],
  /* no service worker inside Apps Script */
  ['assets/admin.js', "if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});", ''],
  ['assets/site.js', "if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});", ''],
  /* site: Drive pictures have a second address if the first is refused */
  ['assets/site.js', "h('article.work', h('img', { src: p.image, alt: p.title, loading: 'lazy', width: 800, height: 600 }),",
    "h('article.work', shot(p),"],
  ['assets/site.js', 'function renderWork() {',
    `const shot = p => { const i = h('img', { src: p.image, alt: p.title, loading: 'lazy', width: 800, height: 600 });
  i.addEventListener('error', () => { if (p.image2 && i.getAttribute('src') !== p.image2) i.setAttribute('src', p.image2); });
  return i; };
function renderWork() {`]
];

/* shared by both pages: the google.script.run bridge, and links that must leave Apps Script's frame */
const PRELUDE = `'use strict';
const WEB_URL = '%%WEB_URL%%';
const SERVICE_INFO = ${SERVICE_INFO};
function gasCall(fn, ...args) {
  return new Promise((ok, bad) => {
    if (!window.google || !google.script || !google.script.run) { bad(new Error('offline')); return; }
    google.script.run.withSuccessHandler(ok).withFailureHandler(bad)[fn](...args);
  });
}
document.addEventListener('click', e => {
  const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
  if (!a) return;
  const href = a.getAttribute('href') || '';
  if (/^(tel|mailto|sms):/i.test(href)) a.setAttribute('target', '_top');
  else if (/^https?:/i.test(href) && !a.getAttribute('target')) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); }
}, true);
`;

const used = new Set();
function patch(file, src) {
  PATCHES.forEach(([f, find, rep], i) => {
    if (f !== file) return;
    if (typeof find === 'string') {
      const n = src.split(find).length - 1;
      if (n !== 1) throw new Error(`patch ${i} (${file}): expected 1 match, found ${n}\n${find.slice(0, 140)}`);
      src = src.replace(find, () => rep);
    } else {
      const a = src.indexOf(find.from); if (a < 0 || src.indexOf(find.from, a + 1) >= 0) throw new Error(`patch ${i} (${file}): start must match once\n${find.from}`);
      const b = src.indexOf(find.to, a); if (b < 0) throw new Error(`patch ${i} (${file}): end not found\n${find.to}`);
      src = src.slice(0, a) + rep + src.slice(b);
    }
    used.add(i);
  });
  return src;
}
/** dom.js + page script → one classic script: drop import lines and export keywords (both files share one scope). */
const js = file => patch(file, read(file)).replace(/^import [^;]+;\n/gm, '').replace(/^export (async function|function|const|let|class)/gm, '$1')
  .replace(/\/assets\/img\/([a-z0-9-]+\.svg)/g, (_, n) => IMG(n)); // pictures named inside the scripts too
const css = file => patch(file, read(file)).replace(/url\(\/assets\/img\/([a-z0-9-]+\.svg)\)/g, (_, n) => `url(${IMG(n)})`);
function page(htmlFile, cssFile, jsFile, extraHead = '') {
  let html = read(htmlFile);
  const body = /<body>([\s\S]*)<\/body>/.exec(html)[1].replace(/src="\/assets\/img\/([a-z0-9-]+\.svg)"/g, (_, n) => `src="${IMG(n)}"`)
    .replace('href="/admin"', 'href="%%WEB_URL%%?page=admin" target="_top"').replace('<a class="logo" href="/">', '<a class="logo" href="%%WEB_URL%%" target="_top">');
  const title = /<title>([^<]*)<\/title>/.exec(html)[1];
  const script = PRELUDE + '\n' + js('assets/dom.js') + '\n{ // the page module: its own scope, like a separate ES module\n' + js(jsFile) + '\n}';
  if (/<\/script/i.test(script.replace(/'<scr' \+ 'ipt>|<\/scr' \+ 'ipt>/g, ''))) throw new Error('a literal </script> inside the bundle would end it early');
  return `<!doctype html>
<html lang="th">
<head>
<base target="_self">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="${FONTS}">
${extraHead}<style>
${css(cssFile)}
</style>
</head>
<body>${body}<script>
(function () {
${script}
})();
</script>
</body>
</html>
`;
}
fs.writeFileSync(path.join(OUT, 'Site.html'), page('index.html', 'assets/site.css', 'assets/site.js'));
fs.writeFileSync(path.join(OUT, 'Admin.html'), page('admin/index.html', 'assets/admin.css', 'assets/admin.js'));
const missing = PATCHES.map((_, i) => i).filter(i => !used.has(i));
if (missing.length) throw new Error('patches never applied: ' + missing.join(', '));
for (const f of ['Site.html', 'Admin.html']) console.log(f, Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB');
