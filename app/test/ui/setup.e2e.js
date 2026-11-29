// Browser test of going live: first-run owner setup, pairing with the company sheet, installable staff app.
// Run: node --disable-warning=ExperimentalWarning test/ui/setup.e2e.js   (screenshots go to test/ui/shots/)
import { createRequire } from 'node:module';
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db.js';
import { createApp } from '../../src/app.js';
import { createBridge } from '../../src/sheets/bridge.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const { createFakeGas } = require('../../../gas/test/fakegas.js');
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
let passed = 0;
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + extra : '')); passed++; console.log('PASS', name); };

const CODE = 'S3tup-Code-From-Render-Dashboard-0123456789ab', EXEC = 'https://script.google.com/macros/s/AKfycbTESTtestTESTtestTESTtest0123456789/exec';
const g = createFakeGas({ quiet: true, execUrl: EXEC });
g.setNow(Date.now()); // the sheet checks that pushes are recent: same clock as this server
g.asEditor(); g.run('iniMenuSetup'); g.run('iniMenuLink'); g.asVisitor();
const pairCode = /var code="([A-Z0-9-]+)"/.exec(g.ui.dialogs.at(-1).html)[1];
const fetchImpl = async (url, o) => {
  if (url !== EXEC) throw new Error('unexpected ' + url);
  const text = g.run('doPost', { postData: { contents: o.body } }).getContent();
  return { status: 200, ok: true, text: async () => text };
};
const db = openDb(':memory:');
const bridge = createBridge({ db, fetchImpl, log: { error: console.error }, delayMs: 50, publicUrl: 'https://inidea-network.onrender.com' });
const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../../public', import.meta.url)), log: { log() {}, error: console.error }, bridge, setupCode: CODE }));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();
const errors = [];
try {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(BASE + '/admin');
  await p.waitForSelector('input[name=setup]');
  ok('first visit on an empty server shows the setup screen', (await p.textContent('h1')).includes('ตั้งค่าครั้งแรก'));
  await p.screenshot({ path: SHOTS + 'setup-phone.png' });
  await p.fill('input[name=setup]', 'wrong-code');
  await p.fill('input[name=username]', 'owner');
  const pw = p.locator('input[type=password]');
  await pw.nth(0).fill('Samui-Network-2569!'); await pw.nth(1).fill('Samui-Network-2569!');
  await p.click('button[type=submit]');
  await p.waitForFunction(() => /INI_SETUP_CODE/.test(document.querySelector('.err')?.textContent || ''));
  ok('a wrong code is explained', true);
  errors.length = 0; // the browser logs that refused request (403) on purpose
  await p.fill('input[name=setup]', CODE);
  const [resp] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/api/setup')), p.click('button[type=submit]')]);
  if (resp.status() !== 200) console.log('setup answered', resp.status(), await resp.text());
  try { await p.waitForSelector('.app .page-h h1', { timeout: 8000 }); } catch (e) { console.log('page now:', (await p.textContent('body')).slice(0, 400), errors); throw e; }
  ok('owner account made and signed in', (await p.textContent('.app')).includes('owner'));
  // pair with the company sheet
  await p.evaluate(() => { location.hash = '#/export'; });
  await p.waitForSelector('input[placeholder^="https://script.google.com"]');
  await p.fill('input[placeholder^="https://script.google.com"]', EXEC + '#' + pairCode);
  await p.click('button:has-text("เชื่อมชีต")');
  await p.waitForFunction(() => document.querySelector('.main')?.textContent.includes('เชื่อมกับชีตบริษัทแล้ว'));
  ok('sheet linked and the first push succeeded', (await p.textContent('.main')).includes('ทำงานอยู่') && bridge.status().last_error === '');
  ok('the sheet received the five systems of หมวดระบบ', g.tab('หมวดระบบ').getRange(2, 1, 5, 1).getValues().map(r => r[0]).join() === 'CCTV,FIBER,LAN,NET,SMART');
  await p.screenshot({ path: SHOTS + 'sheet-linked-phone.png' });
  // a change in the app reaches the sheet a moment later
  await p.evaluate(() => { location.hash = '#/customers'; });
  await p.waitForSelector('button:has-text("เพิ่มลูกค้า")');
  await p.click('button:has-text("เพิ่มลูกค้า")');
  await p.fill('.sheet input >> nth=0', 'ร้านทดสอบเชื่อมชีต (ตัวอย่าง)');
  await p.click('.sheet button:has-text("เพิ่มลูกค้า")');
  await p.waitForFunction(() => document.querySelector('.main')?.textContent.includes('ร้านทดสอบเชื่อมชีต'));
  const t0 = Date.now();
  while (Date.now() - t0 < 5000 && g.tab('ลูกค้า').getRange(2, 2).getValues()[0][0] !== 'ร้านทดสอบเชื่อมชีต (ตัวอย่าง)') await new Promise(r => setTimeout(r, 100));
  ok('a new customer appears in the sheet within seconds', g.tab('ลูกค้า').getRange(2, 2).getValues()[0][0] === 'ร้านทดสอบเชื่อมชีต (ตัวอย่าง)');
  // installable: manifest + service worker active
  await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.getRegistration('/admin').then(r => !!(r && (r.active || r.installing || r.waiting))), null, { timeout: 10000 });
  ok('staff app installable (service worker registered for /admin)', true);
  ok('no browser errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`\n${passed} checks passed · screenshots in test/ui/shots/`);
} finally {
  await browser.close(); server.close(); db.close();
}
