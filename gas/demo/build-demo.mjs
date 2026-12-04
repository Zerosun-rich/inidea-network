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

// 3. pages. Every page loads gas-demo.js + demo-boot.js (shared google.script.run, saved company, account picker) before its own code.
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
const boot = cfg => '<script src="gas-demo.js"></script>\n<script>window.__INI_DEMO = ' + JSON.stringify(cfg) + ';</script>\n<script src="demo-boot.js"></script>\n';
/** A whole document (served as its own page): the boot scripts go first in <head>. */
const fullPage = (html, cfg, title) => {
  let out = html.replace(/<head>/i, '<head>\n' + boot(cfg));
  if (title) out = out.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + title + '</title>');
  if (!/<title>/i.test(out)) out = out.replace(/<head>/i, '<head>\n<title>' + (title || 'IN IDEA') + '</title>');
  return out;
};
/** Content only (the published main page; the viewer adds doctype/head/body around it). */
const contentPage = (html, cfg, title) => {
  const head = /<head>([\s\S]*?)<\/head>/i.exec(html)[1].replace(/<meta charset[^>]*>\s*/i, '').replace(/<meta name="viewport"[^>]*>\s*/i, '').replace(/<title>[\s\S]*?<\/title>/i, '');
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)[1];
  return '<title>' + title + '</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n' + head.trim() + '\n' + boot(cfg) + body;
};
const STAFF = [['tech2', 'ช่าง (ลูกน้อง)'], ['tech', 'หัวหน้าช่าง'], ['stock', 'คลังสินค้า'], ['sales', 'ฝ่ายขาย']];
const EXEC = [['owner', 'เจ้าของ'], ['manager', 'ผู้จัดการ'], ['tech', 'หัวหน้าช่าง'], ['tech2', 'ช่าง']];
const ALL = [['owner', 'เจ้าของ'], ['manager', 'ผู้จัดการ'], ['sales', 'ฝ่ายขาย'], ['stock', 'คลังสินค้า'], ['tech', 'หัวหน้าช่าง'], ['tech2', 'ช่าง (ลูกน้อง)']];
const copy = (f, dir) => fs.copyFileSync(path.join(f === 'demo-boot.js' ? HERE : OUT, f), path.join(dir, f));

// 3a. one page per app, each published on its own (its own sample company)
const app = read('App.html');
fs.writeFileSync(path.join(OUT, 'staff.html'), contentPage(app, { page: 'staff', who: STAFF }, 'แอปพนักงาน IN IDEA'));
fs.writeFileSync(path.join(OUT, 'exec.html'), contentPage(app, { page: 'exec', who: EXEC }, 'แอปผู้บริหาร IN IDEA'));
fs.writeFileSync(path.join(OUT, 'dashboard.html'), contentPage(app, { page: 'dashboard', who: ALL }, 'แดชบอร์ดกลาง IN IDEA'));
fs.writeFileSync(path.join(OUT, 'site.html'), contentPage(read('Site.html'), { page: '', who: [] }, 'IN IDEA NETWORK หน้าเว็บลูกค้า'));
fs.writeFileSync(path.join(OUT, 'backoffice.html'), contentPage(read('Admin.html'), { page: 'backoffice', who: ALL }, 'หลังบ้าน IN IDEA'));
copy('demo-boot.js', OUT);

// 3b. the whole system: one launcher + five pages sharing one company (same origin → same IndexedDB)
const SYS = path.join(OUT, 'system');
fs.mkdirSync(SYS, { recursive: true });
fs.copyFileSync(path.join(HERE, 'hub.html'), path.join(SYS, 'index.html'));
const home = { home: 'index.html' };
fs.writeFileSync(path.join(SYS, 'staff.html'), fullPage(app, Object.assign({ page: 'staff', who: STAFF }, home), 'แอปพนักงาน · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'exec.html'), fullPage(app, Object.assign({ page: 'exec', who: EXEC }, home), 'แอปผู้บริหาร · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'dashboard.html'), fullPage(app, Object.assign({ page: 'dashboard', who: ALL }, home), 'แดชบอร์ดกลาง · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'backoffice.html'), fullPage(read('Admin.html'), Object.assign({ page: 'backoffice', who: ALL }, home), 'หลังบ้าน · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'site.html'), fullPage(read('Site.html'), Object.assign({ page: '', who: [] }, home), 'IN IDEA NETWORK · หน้าเว็บลูกค้า'));
copy('gas-demo.js', SYS); copy('demo-boot.js', SYS);
const list = d => fs.readdirSync(d).filter(f => fs.statSync(path.join(d, f)).isFile()).map(f => f + ' ' + Math.round(fs.statSync(path.join(d, f)).size / 1024) + ' KB').join(', ');
console.log('demo built:', list(OUT), '\nsystem:', list(SYS));
