#!/usr/bin/env node
/**
 * Build src/Site.html and src/Admin.html for Apps Script from the Node version's front end (../app/public).
 * The pages are the same code, bundled into one file each (Apps Script serves HTML files, not folders):
 *  - ES modules → one classic script (each module in its own function scope, imports become lookups)
 *  - fetch('/api/…') → google.script.run.api(method, path, body, token); the sign-in token lives in localStorage
 *  - CSS inlined, pictures as data: URIs, fonts from Google Fonts (same families as the self-hosted ones)
 *  - things a page inside Apps Script's frame cannot do are swapped: print route → srcdoc preview + PDF in Drive,
 *    CSV export → link to the company sheet, window.confirm → the app's own dialog
 * Every patch must match exactly once, so a change in ../app/public fails the build instead of shipping silently.
 * Usage: node build.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const PUB = path.resolve(HERE, '../app/public');
const OUT = path.resolve(HERE, 'src');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8').replace(/^﻿/, '');
const FONTS = 'https://fonts.googleapis.com/css2?family=Anuphan:wght@600;700&family=IBM+Plex+Sans+Thai:wght@400;500;600;700&display=swap';

/* ---------- patches: [file, find, replace] — each find must occur exactly once ---------- */
const PATCHES = [
  ['assets/admin/app.js', "import * as dashboard from './views/dashboard.js';", "import * as dashboard from './views/dashboard.js';\nimport * as cfo from './views/cfo.js';"],
  ['assets/admin/app.js', 'const NAV = [', "const NAV = [\n  {key:'cfo',href:'#/cfo',label:'CFO และประเมินงาน',ic:'layout-dashboard',perm:'exec:view'},"],
  ['assets/admin/app.js', 'const ROUTES = [', String.raw`const ROUTES = [
  [/^#\/cfo$/, cfo.view, 'exec:view', 'cfo'],`],
  ['assets/admin/views/dashboard.js', "import { createDialog as newQuote } from './quotes.js';", "import { createDialog as newQuote } from './quotes.js';\nimport { overview } from './cfo.js';"],
  ['assets/admin/views/dashboard.js', 'const panels = [low];', "const panels = [low]; if (can('exec:view')) panels.unshift(await overview(ctx));"],
  ['assets/admin/app.js', "import * as crmV from './views/crm.js';", "import * as crmV from './views/crm.js';\nimport * as survey from './views/survey.js';"],
  ['assets/admin/app.js', 'const NAV = [', "const NAV = [\n  { key: 'survey', href: '#/survey', label: 'ใบสำรวจและ BOQ', ic: 'folder-kanban', perm: 'projects:pick' },"],
  ['assets/admin/app.js', 'const ROUTES = [', String.raw`const ROUTES = [
  [/^#\/survey(?:\/([\w-]+))?$/, survey.view, 'projects:pick', 'survey'],`],
  ['assets/admin/views/crm.js', "pageHead(p.name, p.id + ' · ' + p.customer_name, badge(p.status),",
    "pageHead(p.name, p.id + ' · ' + p.customer_name, badge(p.status), btn('ใบสำรวจและ BOQ', { href: '#/survey/' + p.id }),"],
  /* admin shell: server calls through google.script.run, token kept on the device */
  ['assets/admin/app.js', "import { h, $, icon, btn, field, input, toast, sheet, busy, ROLE } from './ui.js';",
    "import { h, $, icon, btn, field, input, toast, sheet, busy, confirmBox, ROLE } from './ui.js';"],
  ['assets/admin/app.js', { from: '/* ---------- API: JSON, CSRF header on changes, sign-in again on 401 ---------- */', to: 'const setMe = d => { state.me = d.user; state.perms = new Set(d.perms); state.csrf = d.csrf; };' },
    `/* ---------- API: google.script.run → api(method, path, body, token); sign in again on 401 ---------- */
export class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
const TOKEN_KEY = 'ini-token';
function tokenGet() { try { return localStorage.getItem(TOKEN_KEY) || state.token || ''; } catch { return state.token || ''; } }
function tokenSet(t) { state.token = t || ''; try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* private mode: this tab only */ } }
export async function api(method, path, body) {
  let r;
  let timer;
  try {
    const request = gasCall('api', method, path, body === undefined ? null : body, tokenGet());
    if (path === '/api/auth/me') {
      const timeout = new Promise((_, reject) => { timer = setTimeout(reject, 20000); });
      r = await Promise.race([request, timeout]);
    } else {
      r = await request;
    }
  }
  catch { throw new ApiError('เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่', 0); }
  finally { clearTimeout(timer); }
  const status = (r && r.status) || 500, data = r ? r.data : null;
  if (status === 401 && !path.startsWith('/api/auth/login')) { tokenSet(''); const was = !!state.me; state.me = null; showLogin(was ? 'หมดเวลาใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง' : ''); throw new ApiError('กรุณาเข้าสู่ระบบ', 401); }
  if (status === 403 && data && data.must_change) { showPassword(true); throw new ApiError(data.error, 403); }
  if (status !== 200) throw new ApiError((data && data.error) || 'เกิดข้อผิดพลาด (' + status + ')', status);
  return data;
}
const setMe = d => { state.me = d.user; state.perms = new Set(d.perms); state.csrf = d.csrf; if (d.token) tokenSet(d.token); };`],
  ['assets/admin/app.js', "state.me = null; location.hash = ''; showLogin('ออกจากระบบแล้ว'); }",
    "tokenSet(''); state.me = null; location.hash = ''; showLogin('ออกจากระบบแล้ว'); }"],
  ['assets/admin/app.js', "const d = await api('GET', '/api/auth/me'); if (!d.user) { if (d.setup) showSetup(); else showLogin(); return; }",
    "if (!tokenGet()) { showLogin(); return; } const d = await api('GET', '/api/auth/me'); if (!d.user) { tokenSet(''); showLogin(); return; }"],
  ['assets/admin/app.js', "if (e.status !== 401 && e.status !== 403) showLogin(e.message);",
    "if (document.querySelector('#app > .loading')) showLogin(e.message);"],
  ['assets/admin/app.js', `    if (!window.confirm('ใบเสนอราคายังไม่ได้บันทึก — ออกจากหน้านี้โดยไม่บันทึก?')) { history.replaceState(null, '', lastHash); return; }`,
    `    history.replaceState(null, '', lastHash);
    if (!(await confirmBox('ออกจากใบเสนอราคา?', 'ใบเสนอราคายังไม่ได้บันทึก — ออกจากหน้านี้โดยไม่บันทึก?', { ok: 'ออกโดยไม่บันทึก', kind: 'danger' }))) return;
    history.replaceState(null, '', hash);`],

  /* quotation: preview from the server as srcdoc, PDF saved in Drive */
  ['assets/admin/views/quotes.js', 'if (draft && dirty) { await busy(null, save); } preview(id); } }));',
    'if (draft && dirty) { await busy(null, save); } preview(ctx, id, q); } }));'],
  ['assets/admin/views/quotes.js', { from: 'function preview(id) {', to: "}).el.querySelector('.sheet-f a').setAttribute('target', '_blank');\n}" },
    `function preview(ctx, id, q) {
  const frame = h('iframe', { class: 'preview', title: 'ตัวอย่างใบเสนอราคา ' + id });
  const links = h('div', { class: 'row' });
  const showLink = (url, fresh, shared) => links.replaceChildren(btn(fresh ? 'เปิด PDF' : 'เปิด PDF ล่าสุด', { kind: fresh ? 'primary' : 'outline', size: 'sm', ic: 'external-link', href: url }),
    h('small', { class: 'muted' }, shared === false ? 'ไฟล์เปิดได้เฉพาะเจ้าของ Drive (บัญชีนี้แชร์ไฟล์แบบมีลิงก์ไม่ได้)' : 'ใครมีลิงก์เปิดดูได้ — ส่งให้ลูกค้ารายนี้เท่านั้น'));
  if (q.pdf_link) showLink(q.pdf_link, false);
  const mk = ctx.can('quotes:edit') ? btn('สร้าง PDF', { ic: 'file-text', onclick: () => busy(mk, async () => {
    const r = await ctx.api('POST', '/api/admin/quotes/' + encodeURIComponent(id) + '/pdf', {});
    q.pdf_link = r.url; showLink(r.url, true, r.shared); toast('สร้าง PDF แล้ว');
  }) }) : null;
  // the browser's own print → "Save as PDF" gives the sharpest A4 (fonts and layout exactly as on screen)
  const pr = btn('พิมพ์ / บันทึก PDF', { kind: 'outline', ic: 'printer', onclick: () => {
    if (!frame.srcdoc) { toast('รอตัวอย่างโหลดเสร็จก่อน', 'warn'); return; }
    if (window.INIApp && window.INIApp.printHtml) { window.INIApp.printHtml(frame.srcdoc, id); return; } // the Android app prints A4 itself
    const w = window.open('', '_blank');
    if (w) { w.document.open(); w.document.write(frame.srcdoc.replace('</body>', '<script>window.onload=function(){setTimeout(function(){window.print()},400)}<\\/script></body>')); w.document.close(); return; }
    try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { toast('เบราว์เซอร์บล็อกหน้าต่างใหม่ — ใช้ "สร้าง PDF"', 'warn'); }
  } });
  sheet('ตัวอย่าง ' + id, h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'ตรวจความถูกต้องก่อนส่ง — "สร้าง PDF" บันทึกไฟล์ในโฟลเดอร์ IN IDEA NETWORK/ใบเสนอราคา ของ Google Drive และเก็บลิงก์ไว้ในทะเบียนราคา'), links, frame),
    { wide: true, actions: [pr, mk].filter(Boolean) });
  ctx.api('GET', '/api/admin/quotes/' + encodeURIComponent(id) + '/print').then(r => { frame.srcdoc = r.html; }).catch(e => toast(e.message, 'err'));
}`],

  /* the data already lives in the company sheet: show it instead of CSV export */
  ['assets/admin/views/settings.js', { from: '/* ---------- export to the company sheet ---------- */', to: null },
    `/* ---------- the company sheet (the system writes into it directly) ---------- */
export async function exportView(ctx) {
  ctx.title('ชีตบริษัท');
  const d = await ctx.api('GET', '/api/admin/export');
  return h('div', null, pageHead('ชีตบริษัท', 'ทุกครั้งที่กดบันทึก ระบบเขียนลงชีต "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา" ทันที — ไม่ต้องส่งออก',
    btn('เปิดชีต', { ic: 'external-link', href: d.sheet_url })),
    h('div', { class: 'grid side-r' },
      card('แท็บในชีต', table([{ title: 'แท็บ', get: t => t.tab }, { title: 'แถวข้อมูล', cls: 'r', get: t => t.rows }, { title: 'คอลัมน์', cls: 'r', get: t => t.columns }], d.tabs)),
      card('ข้อควรรู้', h('ol', { class: 'stack', style: { paddingLeft: '18px', margin: 0 } },
        h('li', null, 'ชีตเปิดได้เฉพาะบัญชี Google ที่เจ้าของแชร์ให้ ทีมงานใช้หลังบ้านนี้แทน'),
        h('li', null, 'คอลัมน์สูตร (รับเข้า เบิกออก คงเหลือ สถานะ ยอดรวม) ชีตคำนวณเองตามเดิม'),
        h('li', null, 'คอลัมน์ที่มีคำว่า "(ระบบ)" และแท็บที่ขึ้นต้นด้วย _ (ซ่อนอยู่) ระบบใช้งาน — อย่าแก้หรือลบ'),
        h('li', { class: 'muted' }, 'ชีตมีต้นทุนและข้อมูลลูกค้า — อย่าแชร์ให้ลูกค้าหรือคนนอกทีม')))));
}
`],

  /* customer site: company details and the survey form through google.script.run */
  ['assets/site.js', "fetch('/api/public/site', { headers: { accept: 'application/json' } }).then(r => r.ok ? r.json() : Promise.reject(r.status)).then(d => {",
    "gasCall('publicSite').then(d => {"],
  ['assets/site.js', `    const r = await fetch('/api/public/survey', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'ส่งไม่สำเร็จ กรุณาลองใหม่');`,
    `    let d;
    try { d = await gasCall('publicSurvey', body); } catch { throw new Error('เชื่อมต่อไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่'); }
    if (!d || d.error || !d.id) throw new Error((d && d.error) || 'ส่งไม่สำเร็จ กรุณาลองใหม่');`],
  ['assets/site.js', "    el('img', { src: p.image, alt: p.title, loading: 'lazy', width: 800, height: 600 }),",
    "    shot(p),"],
  ['assets/site.js', 'function renderGallery(filter = \'\') {',
    `const shot = p => { const i = el('img', { src: p.image, alt: p.title, loading: 'lazy', width: 800, height: 600 });
  i.addEventListener('error', () => { if (p.image2 && i.getAttribute('src') !== p.image2) i.setAttribute('src', p.image2); });
  return i; };
function renderGallery(filter = '') {`]
];

/* shared by both pages: server calls, and links that must leave Apps Script's frame */
const PRELUDE = `'use strict';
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
  else if (/^https?:/i.test(href)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); }
}, true);
`;

const used = new Set();
function patch(file, src) {
  PATCHES.forEach(([f, find, rep], i) => {
    if (f !== file) return;
    if (typeof find === 'string') {
      const n = src.split(find).length - 1;
      if (n !== 1) throw new Error(`patch ${i} (${file}): expected 1 match, found ${n}\n${find.slice(0, 120)}`);
      src = src.replace(find, () => rep);
    } else {
      const a = src.indexOf(find.from);
      if (a < 0 || src.indexOf(find.from, a + 1) >= 0) throw new Error(`patch ${i} (${file}): start marker not unique`);
      let b = src.length;
      if (find.to) { const t = src.indexOf(find.to, a); if (t < 0 || src.indexOf(find.to, t + 1) >= 0) throw new Error(`patch ${i} (${file}): end marker not unique`); b = t + find.to.length; }
      src = src.slice(0, a) + rep + src.slice(b);
    }
    used.add(i);
  });
  return src;
}

/* ---------- ES modules → one script ---------- */
function bundle(entry) {
  const done = new Map(), order = [], busy = new Set();
  const resolve = (from, rel) => path.posix.normalize(path.posix.join(path.posix.dirname(from), rel));
  (function visit(key) {
    if (done.has(key)) return;
    if (busy.has(key)) throw new Error('import cycle at ' + key);
    busy.add(key);
    let src = patch(key, read(key));
    const deps = [], names = [];
    src = src.replace(/^import\s+\*\s+as\s+([\w$]+)\s+from\s+'([^']+)';?[ \t]*$/gm, (m, ns, rel) => { const k = resolve(key, rel); deps.push(k); return `const ${ns} = __m[${JSON.stringify(k)}];`; });
    src = src.replace(/^import\s+\{([^}]+)\}\s+from\s+'([^']+)';?[ \t]*$/gm, (m, list, rel) => {
      const k = resolve(key, rel); deps.push(k);
      return `const { ${list.split(',').map(s => s.trim()).filter(Boolean).map(s => s.replace(/\s+as\s+/, ': ')).join(', ')} } = __m[${JSON.stringify(k)}];`;
    });
    if (/^\s*import[\s{*]/m.test(src)) throw new Error('import left in ' + key);
    src = src.replace(/^export\s+(async\s+function|function|class|const|let)\s+([\w$]+)/gm, (m, kw, name) => { names.push(name); return kw + ' ' + name; });
    if (/^export\s/m.test(src)) throw new Error('export left in ' + key);
    deps.forEach(visit);
    busy.delete(key);
    done.set(key, { src, names });
    order.push(key);
  })(entry);
  return 'const __m = {};\n' + order.map(k => `/* ---- ${k} ---- */\n__m[${JSON.stringify(k)}] = (() => {\n${done.get(k).src}\nreturn { ${done.get(k).names.join(', ')} };\n})();`).join('\n');
}

/* ---------- pictures as data: URIs ---------- */
function inlineImages(text) {
  return text.replace(/\/assets\/img\/([\w-]+\.svg)/g, (m, f) => 'data:image/svg+xml;base64,' + Buffer.from(read('assets/img/' + f)).toString('base64'));
}
function safeScript(js) { if (/<\/script/i.test(js)) throw new Error('"</script" inside a script'); return js; }
function safeStyle(css) { if (/<\/style/i.test(css)) throw new Error('"</style" inside a style'); return css; }

/* ---------- Admin.html ---------- */
const adminJs = inlineImages(PRELUDE + bundle('assets/admin/app.js'));
const admin = `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<style>
${safeStyle(read('assets/admin/admin.css'))}
</style>
</head>
<body>
<div id="app"><div class="loading">กำลังโหลด…</div></div>
<noscript><p class="loading">ระบบหลังบ้านต้องเปิด JavaScript</p></noscript>
<script>
${safeScript(adminJs)}
</script>
</body>
</html>
`;

/* ---------- Site.html ---------- */
let site = read('index.html');
const swap = (find, rep) => { const n = site.split(find).length - 1; if (n !== 1) throw new Error(`index.html: expected 1 "${find.slice(0, 60)}", found ${n}`); site = site.replace(find, () => rep); };
swap('<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">\n', '');
swap('<link rel="preload" href="/assets/fonts/plex-thai-400.woff2" as="font" type="font/woff2" crossorigin>\n', '');
swap('<link rel="preload" href="/assets/fonts/anuphan-thai-700.woff2" as="font" type="font/woff2" crossorigin>\n', '');
swap('<link rel="stylesheet" href="/assets/fonts.css">', `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="stylesheet" href="${FONTS}">`);
swap('<link rel="stylesheet" href="/assets/site.css">', '<style>\n' + safeStyle(read('assets/site.css')) + '\n</style>');
swap('<a class="brand" href="/" aria-label="IN IDEA NETWORK หน้าแรก">', '<a class="brand" href="#top" aria-label="IN IDEA NETWORK หน้าแรก">');
swap('<script type="module" src="/assets/site.js"></script>', '<script>\n' + safeScript(PRELUDE + bundle('assets/site.js')) + '\n</script>');
site = inlineImages(site);

/* every patch used, nothing left that points at the Node server */
const unused = PATCHES.map((p, i) => i).filter(i => !used.has(i));
if (unused.length) throw new Error('patches not applied: ' + unused.join(', '));
for (const [name, html] of [['Admin.html', admin], ['Site.html', site]]) {
  const left = html.match(/(?:src|href)["']?\s*[:=]\s*["'`]\/(?:assets|api|admin|media)\/[^"'`]*|url\(\/(?:assets|media)\/[^)]*/g);
  if (left) throw new Error(name + ' still points at the Node server: ' + [...new Set(left)].slice(0, 5).join(' '));
  if (/\bfetch\(/.test(html)) throw new Error(name + ' still uses fetch()');
  fs.writeFileSync(path.join(OUT, name), html);
  console.log(name, (Buffer.byteLength(html) / 1024).toFixed(1) + ' KB');
}
