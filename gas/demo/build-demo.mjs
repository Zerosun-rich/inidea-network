// Builds the try-it-yourself demo of the team web app: the real src/App.html + the real src/*.gs running on an
// in-memory company sheet with sample data (test/fakegas.js + test/seed.js), all in the browser. Nothing is sent anywhere.
// Run (needs esbuild, buffer and @noble/hashes from npm; the main project stays dependency-free):
//   cd gas/demo && npm i --no-save esbuild@0.24.2 buffer@6.0.3 @noble/hashes@1.6.1 && node build-demo.mjs
// Output: gas/demo/out/{staff,exec}.html + gas-demo.js (published as two pages: แอปพนักงาน and แอปผู้บริหาร).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(HERE, '..', 'src'), OUT = path.join(HERE, 'out');
const require = createRequire(path.join(process.env.DEMO_DEPS || HERE, 'package.json'));
const esbuild = require('esbuild');
fs.mkdirSync(OUT, { recursive: true });

// 1. the Apps Script sources, embedded
const sources = {};
fs.readdirSync(SRC).filter(f => f.endsWith('.gs')).sort().forEach(f => { sources[f] = fs.readFileSync(path.join(SRC, f), 'utf8'); });
fs.writeFileSync(path.join(HERE, 'shims', 'gas-sources.json'), JSON.stringify(sources));

// 2. one browser bundle: fake sheet + seed + sources
const shim = n => path.join(HERE, 'shims', n);
await esbuild.build({
  entryPoints: [path.join(HERE, 'entry.js')], bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true,
  outfile: path.join(OUT, 'gas-demo.js'), legalComments: 'none',
  alias: { vm: shim('vm.js'), crypto: shim('crypto.js'), fs: shim('fs.js'), path: shim('path.js') },
  inject: [shim('buffer.js')], define: { __dirname: '"/gas/test"' },
  nodePaths: [path.join(process.env.DEMO_DEPS || HERE, 'node_modules')], logLevel: 'warning'
});

// 3. the page: App.html's own content, plus the demo's google.script.run and an account picker on the sign-in screen
const app = fs.readFileSync(path.join(SRC, 'App.html'), 'utf8');
const head = /<head>([\s\S]*?)<\/head>/.exec(app)[1].replace(/<meta charset[^>]*>\s*/, '').replace(/<meta name="viewport"[^>]*>\s*/, '');
const body = /<body>([\s\S]*)<\/body>/.exec(app)[1];
const firstScript = body.indexOf('<script>');
const MODES = {
  staff: { title: 'แอปพนักงาน IN IDEA', page: 'staff', who: [['tech2', 'ช่าง (ลูกน้อง)'], ['tech', 'หัวหน้าช่าง'], ['stock', 'คลังสินค้า'], ['sales', 'ฝ่ายขาย']] },
  exec: { title: 'แอปผู้บริหาร IN IDEA', page: 'exec', who: [['owner', 'เจ้าของ'], ['manager', 'ผู้จัดการ'], ['tech', 'หัวหน้าช่าง'], ['tech2', 'ช่าง']] }
};
const BAR = '<div class="demo-bar" role="note"><b>ตัวอย่างทดลองใช้</b><span>ข้อมูลสมมติ ไม่ส่งไปชีตจริง · รีโหลด = เริ่มใหม่</span></div>\n';
for (const [mode, m] of Object.entries(MODES)) {
  const demo = `
<style>
.demo-bar { background: #111318; color: #fff; font-size: 12.5px; line-height: 1.35; padding: 6px max(16px, env(safe-area-inset-left, 0px)); padding-top: max(7px, env(safe-area-inset-top, 0px)); display: flex; gap: 10px; align-items: center; flex-wrap: wrap; row-gap: 0; }
.demo-bar b { color: #ffd84a; }
.demo-bar a { color: #9cc2ff; }
.demo-who { margin-top: 18px; border-top: 1px solid var(--line); padding-top: 14px; }
.demo-who p { margin: 0 0 8px; font-size: 13px; color: var(--ink-3); }
.demo-who .grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.demo-who button { min-height: 44px; border-radius: 10px; border: 1px solid var(--line-strong); background: var(--surface-2); font-weight: 600; cursor: pointer; }
</style>
<script src="gas-demo.js"></script>
<script>
(function () {
  'use strict';
  var D = window.__iniDemo, g = D.createFakeGas({ quiet: true, now: Date.now() });
  D.seedDemo(g);
  // today's quests from the head (ช่างต้น) so the staff app opens with work on it
  g.eval('(' + function () {
    memoReset_();
    const u = find_('users', 'username', 'tech'), head = { userId: Number(u.id), username: 'tech', employeeId: u.employee_id, employeeName: 'ช่างต้น (ตัวอย่าง)', isHead: true, role: 'tech',
      perms: new Set(ROLE_PERMS.tech.concat(['team:lead'])) };
    const me = find_('users', 'username', 'tech2').employee_id, day = bkkDate_();
    createTasks_(head, { date: day, employees: [me], priority: 'ด่วน', project_id: 'P-0001', save_template: true, title: 'เช็กของบนรถช่างก่อนออกงาน', detail: '1. นับหัว RJ45 และสาย LAN ให้ตรงใบเบิก\\n2. ถ่ายรูปชั้นวางของส่งในอัปเดตงาน' });
    createTasks_(head, { date: day, employees: [me], save_template: true, title: 'เดินสาย LAN ชั้น 2 ฝั่งทิศเหนือ', detail: 'ร้อยท่อ 12 จุด ติดป้ายหมายเลขทุกเส้น' });
    createTasks_(head, { date: day, employees: [me, head.employeeId], title: 'ส่งรูปหน้างานก่อน 16:00', detail: 'ถ่ายรูปจุดที่เดินสายเสร็จวันนี้', need_photo: true });
  }.toString() + ')()');
  // a finished quest with photos (the head's own), so รูปเควสทุกทีม has something to show
  (function () {
    var pic = function (bg, fg, label) { var c = document.createElement('canvas'); c.width = 960; c.height = 720; var x = c.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, 960, 720); x.fillStyle = fg; x.fillRect(120, 160, 720, 400); x.fillStyle = '#fff'; x.font = 'bold 54px sans-serif'; x.fillText(label, 150, 380); return c.toDataURL('image/jpeg', 0.8); };
    var shots = [pic('#123a5c', '#2f6fd6', 'ตู้ Rack ชั้น 1'), pic('#0b3b2e', '#12805c', 'Patch panel 24 จุด')].map(function (u) { return { image: u, thumb: u }; });
    g.eval('(' + function (shots) {
      memoReset_();
      const u = find_('users', 'username', 'tech'), head = { userId: Number(u.id), username: 'tech', employeeId: u.employee_id, employeeName: 'ช่างต้น (ตัวอย่าง)', isHead: true, role: 'tech', perms: new Set(ROLE_PERMS.tech.concat(['team:lead'])) };
      const t = rows_('tasks').find(x => x.employee_id === u.employee_id && x.title === 'ส่งรูปหน้างานก่อน 16:00');
      setTask_(head, t.id, { status: 'เสร็จ', note: 'ส่งรูปจุดที่เดินสายเสร็จแล้ว', photos: shots });
    }.toString() + ')(' + JSON.stringify(shots) + ')');
  })();
  try { localStorage.removeItem('ini-token'); } catch (e) { /* private mode */ }
  var call = function (fn, args) {
    return new Promise(function (ok, bad) {
      setTimeout(function () {                                   // about as long as Apps Script takes on a small sheet
        try { if (fn !== 'api') throw new Error('not callable'); g.setNow(Date.now()); ok(g.call.apply(null, [fn].concat(args))); }
        catch (e) { console.warn(e); bad(e); }
      }, 220);
    });
  };
  var mk = function (ok, bad) { return new Proxy({}, { get: function (_, k) {
    if (k === 'withSuccessHandler') return function (f) { return mk(f, bad); };
    if (k === 'withFailureHandler') return function (f) { return mk(ok, f); };
    return function () { var args = JSON.parse(JSON.stringify(Array.prototype.slice.call(arguments))); call(k, args).then(function (r) { if (ok) ok(r); }, function (e) { if (bad) bad(e); }); };
  } }); };
  window.google = { script: { run: mk(null, null), url: { getLocation: function (cb) { setTimeout(function () { cb({ parameter: { page: ${JSON.stringify(m.page)} }, hash: '' }); }, 0); } } } };
  // on the sign-in screen: one tap per sample account
  var WHO = ${JSON.stringify(m.who)}, PW = ${JSON.stringify('Demo-INI-2569')};
  new MutationObserver(function () {
    var form = document.querySelector('.auth form'), user = document.querySelector('.auth input[name=username]');
    if (!form || !user || form.querySelector('.demo-who')) return;
    var box = document.createElement('div'); box.className = 'demo-who';
    var p = document.createElement('p'); p.textContent = 'ทดลองเข้าเป็น (บัญชีตัวอย่าง รหัส ' + PW + ') · เปลี่ยนคน: บัญชี → ออกจากระบบ'; box.appendChild(p);
    var grid = document.createElement('div'); grid.className = 'grid2'; box.appendChild(grid);
    WHO.forEach(function (w) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = w[1]; b.setAttribute('data-demo-user', w[0]);
      b.addEventListener('click', function () { user.value = w[0]; form.querySelector('input[name=password]').value = PW; form.requestSubmit(); });
      grid.appendChild(b);
    });
    form.appendChild(box);
  }).observe(document.getElementById('root') || document.body, { childList: true, subtree: true });
})();
</script>
`;
  const page = `<title>${m.title}</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n${head.replace(/<title>[\s\S]*?<\/title>/, '').trim()}\n` +
    BAR + body.slice(0, firstScript) + demo + body.slice(firstScript);
  fs.writeFileSync(path.join(OUT, mode + '.html'), page);
}
console.log('demo built:', fs.readdirSync(OUT).map(f => f + ' ' + Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB').join(', '));
