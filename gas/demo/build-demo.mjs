// Builds the try-it-yourself demo of the team web app: the real src/App.html + the real src/*.gs running on an
// in-memory company sheet with sample data (test/fakegas.js + test/seed.js), all in the browser. Nothing is sent anywhere.
// Run (needs esbuild, buffer and @noble/hashes from npm; the main project stays dependency-free):
//   cd gas/demo && npm i --no-save esbuild@0.24.2 buffer@6.0.3 @noble/hashes@1.6.1 && node build-demo.mjs
// Output: five standalone pages in out/ and the shared launcher in out/system/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { LINKS, ROLE_LINKS } from '../../docs/manual-roles/links.mjs';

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
  const tokenKey = 'ini-demo-token-' + (cfg.page || 'site');
  if (cfg.who.length) {
    const original = "const TOKEN_KEY = 'ini-token';";
    if (!html.includes(original)) throw new Error('Cannot isolate the sign-in for ' + cfg.page);
    html = html.replace(original, 'const TOKEN_KEY = ' + JSON.stringify(tokenKey) + ';');
  }
  const head = /<head>([\s\S]*?)<\/head>/i.exec(html)[1].replace(/<meta charset[^>]*>\s*/i, '').replace(/<meta name="viewport"[^>]*>\s*/i, '').replace(/<title>[\s\S]*?<\/title>/i, '');
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)[1];
  return '<title>' + title + '</title>\n<meta name="claude:viewport-fit-sides" content="cover">\n' + head.trim() + '\n' + boot({ ...cfg, tokenKey }) + body;
};
const STAFF = [['tech2', 'ช่าง (ลูกน้อง)'], ['tech', 'หัวหน้าช่าง'], ['stock', 'คลังสินค้า'], ['sales', 'ฝ่ายขาย']];
const EXEC = [['owner', 'เจ้าของ'], ['manager', 'ผู้จัดการ'], ['tech', 'หัวหน้าช่าง'], ['tech2', 'ช่าง']];
const ALL = [['owner', 'เจ้าของ'], ['manager', 'ผู้จัดการ'], ['sales', 'ฝ่ายขาย'], ['stock', 'คลังสินค้า'], ['tech', 'หัวหน้าช่าง'], ['tech2', 'ช่าง (ลูกน้อง)']];
const copy = (f, dir) => fs.copyFileSync(path.join(f === 'demo-boot.js' ? HERE : OUT, f), path.join(dir, f));

// 3a. one page per app, each published on its own (its own sample company)
function teamApp(backofficeUrl) {
  const app = read('App.html'), link = "web + '?page=backoffice'";
  if (!app.includes(link)) throw new Error('Cannot find the team app link to the back office');
  return app.replace(link, JSON.stringify(backofficeUrl));
}
const standaloneApp = teamApp(LINKS.back);
fs.writeFileSync(path.join(OUT, 'staff.html'), contentPage(standaloneApp, { page: 'staff', who: STAFF }, 'แอปพนักงาน IN IDEA'));
fs.writeFileSync(path.join(OUT, 'exec.html'), contentPage(standaloneApp, { page: 'exec', who: EXEC }, 'แอปผู้บริหาร IN IDEA'));
fs.writeFileSync(path.join(OUT, 'dashboard.html'), contentPage(standaloneApp, { page: 'dashboard', who: ALL }, 'แดชบอร์ดกลาง IN IDEA'));
fs.writeFileSync(path.join(OUT, 'site.html'), contentPage(read('Site.html'), { page: '', who: [] }, 'IN IDEA NETWORK หน้าเว็บลูกค้า'));
fs.writeFileSync(path.join(OUT, 'backoffice.html'), contentPage(read('Admin.html'), { page: 'backoffice', who: ALL }, 'หลังบ้าน IN IDEA'));
copy('demo-boot.js', OUT);

// 3b. the whole system: one launcher + five pages sharing one company (same origin → same IndexedDB)
const SYS = path.join(OUT, 'system');
fs.mkdirSync(SYS, { recursive: true });
const docs = path.resolve(HERE, '../../docs');
const localPages = new Map([
  [LINKS.system, 'index.html'], [LINKS.staff, 'staff.html'], [LINKS.exec, 'exec.html'],
  [LINKS.dash, 'dashboard.html'], [LINKS.site, 'site.html'], [LINKS.back, 'backoffice.html'],
  [LINKS.full, 'manuals/index.html'],
  ...Object.entries(ROLE_LINKS).map(([role, url]) => [url, 'manuals/' + role + '.html'])
]);
function writeGuide(source, destination) {
  const page = fs.readFileSync(source, 'utf8').replace(/href="(https:\/\/claude\.ai\/artifact\/[^"#?]+)([^"]*)"/g, (_, url, suffix) => {
    if (!localPages.has(url)) throw new Error('Missing demo page for ' + url + ' in ' + source);
    return 'href="' + path.posix.relative(path.posix.dirname(destination), localPages.get(url)) + suffix + '"';
  });
  // These guides are HTML fragments in the artifact viewer. Include the document metadata for ordinary browsers.
  const head = '<!doctype html>\n<html lang="th">\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n';
  fs.writeFileSync(path.join(SYS, destination), head + page + '\n</html>\n');
}
fs.cpSync(path.join(docs, 'manual-app', 'shots'), path.join(SYS, 'manuals', 'shots'), { recursive: true });
writeGuide(path.join(HERE, 'hub.html'), 'index.html');
writeGuide(path.join(docs, 'manual-app', 'index.html'), 'manuals/index.html');
for (const role of Object.keys(ROLE_LINKS)) {
  writeGuide(path.join(docs, 'manual-roles', role + '.html'), 'manuals/' + role + '.html');
}
const app = teamApp('backoffice.html');
const home = { home: 'index.html' };
fs.writeFileSync(path.join(SYS, 'staff.html'), fullPage(app, Object.assign({ page: 'staff', who: STAFF }, home), 'แอปพนักงาน · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'exec.html'), fullPage(app, Object.assign({ page: 'exec', who: EXEC }, home), 'แอปผู้บริหาร · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'dashboard.html'), fullPage(app, Object.assign({ page: 'dashboard', who: ALL }, home), 'แดชบอร์ดกลาง · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'backoffice.html'), fullPage(read('Admin.html'), Object.assign({ page: 'backoffice', who: ALL }, home), 'หลังบ้าน · IN IDEA'));
fs.writeFileSync(path.join(SYS, 'site.html'), fullPage(read('Site.html'), Object.assign({ page: '', who: [] }, home), 'IN IDEA NETWORK · หน้าเว็บลูกค้า'));
copy('gas-demo.js', SYS); copy('demo-boot.js', SYS);
const list = d => fs.readdirSync(d).filter(f => fs.statSync(path.join(d, f)).isFile()).map(f => f + ' ' + Math.round(fs.statSync(path.join(d, f)).size / 1024) + ' KB').join(', ');
console.log('demo built:', list(OUT), '\nsystem:', list(SYS));
