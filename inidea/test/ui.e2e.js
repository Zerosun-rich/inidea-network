// Browser checks (Playwright + Chromium) on a fresh in-memory database with DEV data.
// Two scenarios from the brief: (1) a technician requisitions LAN cable for a job site, on a phone; (2) sales issues a CCTV quotation.
// Plus the customer site (services, survey request) and every back-office page for each role. Run: npm run test:ui (screenshots in test/shots/)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDev } from '../data/dev.js';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const shots = fileURLToPath(new URL('./shots/', import.meta.url)); mkdirSync(shots, { recursive: true });
process.env.DEV_PASSWORD = 'Dev-pass-2026!x';
const db = openDb(); const { ids } = seedDev(db);
const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error: console.error } }));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const problems = []; let passed = 0;
const check = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { problems.push(name + ': ' + e.message.split('\n')[0]); console.log('  ✗', name, '-', e.message.split('\n')[0]); } };
const page = async opts => { const c = await browser.newContext(opts); const p = await c.newPage(); p.on('pageerror', e => problems.push('page error: ' + e.message)); return [c, p]; };
const noSideScroll = async (p, where) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'sideways scroll on ' + where);
const login = async (p, u) => { await p.goto(BASE + '/admin'); await p.fill('[name=username]', u); await p.fill('[name=password]', process.env.DEV_PASSWORD); await p.click('button[type=submit]'); await p.waitForSelector('.side'); };
const stockOf = id => db.prepare("SELECT COALESCE(SUM(CASE WHEN type='รับเข้า' THEN qty ELSE -qty END),0) AS b FROM movements WHERE product_id=?").get(id).b;

console.log('Customer site');
await check('desktop: 4 service tabs, survey request → reference number', async () => {
  const [c, p] = await page({ viewport: { width: 1366, height: 900 } });
  await p.goto(BASE + '/'); await p.waitForSelector('#svc-tabs button');
  assert.equal(await p.locator('#svc-tabs button').count(), 4);
  await p.screenshot({ path: shots + 'site-desk.png' });
  await p.click('#svc-tabs button >> nth=1'); assert.match(await p.textContent('#svc-panel h3'), /CCTV/);
  await p.click('#svc-panel .btn-pri'); await p.waitForTimeout(400);
  await p.fill('[name=name]', 'ลูกค้า UI'); await p.fill('[name=phone]', '081-234-5678'); await p.fill('[name=area]', 'บางนา กรุงเทพฯ'); await p.check('[name=consent]');
  await p.waitForTimeout(2600); // the form refuses anything sent in under 2.5 s (bots)
  await p.click('#survey-form button[type=submit]'); await p.waitForSelector('.done');
  assert.match(await p.textContent('.done .ref'), /^SR-\d{4}-\d{4}$/);
  assert.equal(db.prepare("SELECT services FROM leads WHERE name='ลูกค้า UI'").get().services, 'cctv');
  await p.screenshot({ path: shots + 'site-survey-done.png' });
  await noSideScroll(p, 'site'); await c.close();
});
await check('phone: no prices or stock anywhere on the public site', async () => {
  const [c, p] = await page({ ...devices['Pixel 7'] });
  await p.goto(BASE + '/'); await p.waitForSelector('#svc-tabs button');
  await p.screenshot({ path: shots + 'site-phone.png', fullPage: true });
  assert.doesNotMatch(await p.textContent('body'), /฿|ราคาขาย|ต้นทุน|คงเหลือ/);
  await noSideScroll(p, 'site phone'); await c.close();
});

console.log('Scenario 1: technician requisitions LAN cable (phone)');
let reqId = '';
const cable = ids.products[0], before = stockOf(cable);
await check('tech on a phone: ขอเบิก สาย LAN 150 m for เลขงาน ' + ids.J1, async () => {
  const [c, p] = await page({ ...devices['Pixel 7'] });
  await login(p, 'tech');
  assert.ok(await p.isVisible('.bottomnav'), 'bottom tab bar on phones');
  await p.screenshot({ path: shots + 'tech-dash.png', fullPage: true });
  await p.goto(BASE + '/admin#/reqs/new'); await p.waitForSelector('form .lines');
  await p.selectOption('select[aria-label="โครงการ"]', ids.J1);
  await p.selectOption('select[aria-label="สินค้า"] >> nth=0', cable);
  await p.fill('input[aria-label="จำนวน"] >> nth=0', '150');
  await p.screenshot({ path: shots + 'tech-req-form.png', fullPage: true });
  await p.click('form button[type=submit]'); await p.waitForSelector('dialog[open]');
  reqId = (await p.textContent('dialog[open] h2')).trim();
  assert.match(reqId, /^RQ-\d{4}-\d{4}$/);
  assert.match(await p.textContent('dialog[open]'), /อนุมัติใบเบิกของตัวเองไม่ได้/);
  assert.doesNotMatch(await p.textContent('dialog[open]'), /฿/);
  await p.screenshot({ path: shots + 'tech-req-sent.png' });
  assert.equal(stockOf(cable), before, 'asking does not move stock');
  await noSideScroll(p, 'tech'); await c.close();
});
await check('manager approves on the dashboard; stock keeper hands over → stock drops by 150 m', async () => {
  let [c, p] = await page({ viewport: { width: 1280, height: 900 } });
  await login(p, 'manager');
  await p.click(`.list-i:has-text("${reqId}")`); await p.waitForSelector('dialog[open] .btn.ok');
  await p.click('dialog[open] .btn.ok'); await p.waitForFunction(() => /อนุมัติแล้ว/.test(document.querySelector('#toast').textContent));
  assert.equal(stockOf(cable), before, 'approval does not move stock');
  await c.close();
  [c, p] = await page({ viewport: { width: 1280, height: 900 } });
  await login(p, 'stock');
  await p.goto(BASE + '/admin#/reqs/' + reqId); await p.waitForSelector('dialog[open] .btn.pri');
  await p.screenshot({ path: shots + 'stock-issue.png' });
  await p.click('dialog[open] .btn.pri'); await p.waitForFunction(() => /ตัดสต็อก/.test(document.querySelector('#toast').textContent));
  assert.equal(stockOf(cable), before - 150);
  assert.equal(db.prepare('SELECT status FROM requisitions WHERE id=?').get(reqId).status, 'จ่ายแล้ว');
  assert.equal(db.prepare("SELECT doc_no FROM movements WHERE type='เบิกออก' ORDER BY rowid DESC").get().doc_no, reqId, 'the movement carries the requisition number');
  await c.close();
});

console.log('Scenario 2: sales issues a CCTV quotation');
let quoteId = '';
await check('sales: CCTV quote with 4 cameras, NVR and labour → preview → sent → approved', async () => {
  const [c, p] = await page({ viewport: { width: 1366, height: 900 } });
  await login(p, 'sales');
  await p.goto(`${BASE}/admin#/quotes/new/${ids.C2}/${ids.J2}`); await p.waitForSelector('.lines tbody tr');
  const cam = ids.products[4], nvr = ids.products[5];
  await p.selectOption('.lines tbody tr >> nth=0 >> select[aria-label="สินค้า"]', cam);
  await p.fill('.lines tbody tr >> nth=0 >> input[aria-label="จำนวน"]', '4');
  await p.click('button:has-text("อุปกรณ์")');
  await p.selectOption('.lines tbody tr >> nth=1 >> select[aria-label="สินค้า"]', nvr);
  await p.click('button:has-text("ค่าแรง / บริการ")');
  await p.fill('.lines tbody tr >> nth=2 >> input[aria-label="จำนวน"]', '4');
  await p.fill('.lines tbody tr >> nth=2 >> input[aria-label="ราคาต่อหน่วย"]', '800');
  assert.match(await p.textContent('.totals'), /20,822\.20/); // (4×2,590 + 5,900 + 4×800) × 1.07
  await p.screenshot({ path: shots + 'sales-quote-edit.png', fullPage: true });
  await p.click('.page-head .btn.pri'); await p.waitForFunction(() => /#\/quotes\/QT-/.test(location.hash));
  quoteId = decodeURIComponent(await p.evaluate(() => location.hash.split('/')[2]));
  const [pv] = await Promise.all([p.waitForEvent('popup'), p.click('a:has-text("ดูตัวอย่าง / PDF")')]);
  await pv.waitForSelector('.page'); assert.match(await pv.textContent('.page'), /ร่าง — ยังไม่ได้ส่งลูกค้า/);
  assert.match(await pv.textContent('.sum'), /สองหมื่นแปดร้อยยี่สิบสองบาทยี่สิบสตางค์/);
  await pv.screenshot({ path: shots + 'sales-quote-print.png', fullPage: true }); await pv.close();
  await p.click('button:has-text("ส่งให้ลูกค้าแล้ว")'); await p.waitForSelector('button:has-text("ลูกค้าอนุมัติ")');
  await p.click('button:has-text("ลูกค้าอนุมัติ")'); await p.waitForSelector('.steps-mini .on:has-text("อนุมัติ")');
  const q = db.prepare('SELECT status, net FROM quotes WHERE id=?').get(quoteId);
  assert.deepEqual([q.status, q.net], ['อนุมัติ', 20822.2]);
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(ids.J2).status, 'รอติดตั้ง', 'approved quote moves the job to รอติดตั้ง');
  await c.close();
});

console.log('Every page, every role');
const ROLES = { owner: 14, manager: 13, sales: 8, stock: 5, tech: 5 };
for (const [role, n] of Object.entries(ROLES)) await check(`${role}: ${n} menu items open without errors`, async () => {
  const [c, p] = await page({ viewport: { width: 1280, height: 860 } });
  await login(p, role);
  const keys = await p.locator('.side .nav a[data-k]').evaluateAll(as => as.map(a => a.dataset.k));
  assert.equal(keys.length, n, keys.join(','));
  for (const k of keys) { await p.goto(BASE + '/admin#/' + k); await p.waitForSelector('#main .page-head h1'); }
  if (role === 'owner') {
    await p.goto(BASE + '/admin#/leads'); await p.click('.tabs button:has-text("ใหม่")'); await p.click(`tr.click:has-text("ลูกค้า UI")`);
    await p.click('button:has-text("สร้างลูกค้าและโครงการ")'); await p.waitForFunction(() => /#\/projects\/P-/.test(location.hash));
    await p.waitForSelector('dialog[open]'); await p.screenshot({ path: shots + 'owner-project.png' });
  }
  if (role === 'stock' || role === 'tech') { await p.goto(BASE + '/admin#/stock'); await p.waitForSelector('table'); assert.doesNotMatch(await p.textContent('#main'), role === 'tech' ? /ราคาขาย|มูลค่าทุน/ : /ราคาขาย/); }
  if (role === 'owner') { await p.goto(BASE + '/admin#/dash'); await p.waitForSelector('.kpi'); await p.screenshot({ path: shots + 'owner-dash.png', fullPage: true }); }
  await c.close();
});

await browser.close(); server.close();
console.log(`\n${passed} passed, ${problems.length} problem(s)`);
if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
