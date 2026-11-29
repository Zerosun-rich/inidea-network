// Browser test of both DEV scenarios through the real pages (needs Playwright: npm i -D playwright && npx playwright install chromium).
// Run: node --disable-warning=ExperimentalWarning test/ui/ui.e2e.js   (screenshots go to test/ui/shots/)
import { createRequire } from 'node:module';
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { openDb } from '../../src/db.js';
import { createApp } from '../../src/app.js';
import { seedDemo, DEMO_PASSWORD } from '../../data/sample.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const SHOTS = fileURLToPath(new URL('./shots/', import.meta.url));
mkdirSync(SHOTS, { recursive: true });
let passed = 0;
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + extra : '')); passed++; console.log('PASS', name); };

const db = openDb(':memory:');
seedDemo(db);
const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../../public', import.meta.url)), log: { log() {}, error: console.error } }));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();
const errors = [];
async function page(opts = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  return { p, ctx };
}
async function signIn(user, opts) {
  const s = await page(opts);
  await s.p.goto(BASE + '/admin');
  await s.p.fill('input[name=username]', user); await s.p.fill('input[name=password]', DEMO_PASSWORD);
  await s.p.click('button[type=submit]');
  await s.p.waitForSelector('.app .page-h h1');
  return s;
}
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h && !document.querySelector('.main .loading'), hash); await p.waitForTimeout(150); };
const balance = id => { const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN type='รับเข้า' THEN qty ELSE -qty END),0) AS b FROM movements WHERE product_id=?`).get(id); return r.b; };

try {
  /* customer: the site and the survey request */
  {
    const { p, ctx } = await page();
    await p.goto(BASE + '/', { waitUntil: 'networkidle' });
    ok('customer page: 4 services and one main action', (await p.locator('.tile').count()) === 4 && (await p.locator('a.btn-primary', { hasText: 'ขอสำรวจหน้างาน' }).count()) >= 1);
    await p.click('[data-pick="cctv"]');
    await p.waitForTimeout(500);
    ok('"ขอสำรวจงานนี้" ticks that service in the form', await p.isChecked('input[name=services][value=cctv]'));
    await p.click('#surveyForm button[type=submit]');
    ok('form explains what is missing', /กรุณา|เบอร์โทร|ยินยอม/.test(await p.textContent('#formMsg')));
    await p.fill('input[name=name]', 'คุณทดสอบ UI'); await p.fill('input[name=phone]', '081-234-5678'); await p.fill('input[name=area]', 'อ.เกาะสมุย');
    await p.fill('textarea[name=detail]', 'กล้อง 6 จุด รอบร้าน'); await p.check('input[name=consent]');
    await p.waitForTimeout(2600); // a person needs a moment; the server rejects forms sent faster than 2.5 s
    await p.click('#surveyForm button[type=submit]');
    await p.waitForSelector('#done:not([hidden])');
    const sr = (await p.textContent('#doneId')).trim();
    ok('survey request saved with a number', /^SR-\d{4}-\d{4}$/.test(sr), sr);
    const pub = await (await fetch(BASE + '/api/public/site')).text();
    ok('public data has no stock, price or cost', !/cost|price|balance|stock|ต้นทุน/i.test(pub));
    await p.screenshot({ path: SHOTS + 'site-done-phone.png', fullPage: false });
    await ctx.close();
  }
  /* scenario 1: technician asks for LAN cable → manager approves → stock keeper issues */
  const before = balance('LAN-0001');
  let reqId;
  {
    const { p, ctx } = await signIn('tech');
    ok('technician menu has no quotations or costs', !(await p.locator('.bottom a', { hasText: 'ใบเสนอ' }).count()) && !(await p.content()).includes('ต้นทุน'));
    await go(p, '#/reqs/new');
    await p.selectOption('form select >> nth=0', 'P-0001');
    await p.fill('.picker input', 'Cat6 UTP'); await p.click('.pick >> nth=0');
    await p.fill('.line input[type=number]', '305');
    await p.screenshot({ path: SHOTS + 'req-new-tech-phone.png', fullPage: true });
    await p.click('button[type=submit]');
    await p.waitForFunction(() => /^#\/reqs\/RQ-/.test(location.hash));
    reqId = (await p.evaluate(() => location.hash)).split('/').pop();
    await p.waitForSelector('.page-h .badge');
    ok('requisition sent and waiting for approval', (await p.textContent('.page-h')).includes('รออนุมัติ'), reqId);
    ok('asking does not move stock', balance('LAN-0001') === before);
    const stockPage = await (await ctx.request.get(BASE + '/api/admin/products')).text();
    ok('technician API has no prices or costs', !/cost_ref|price_ref|unit_cost/.test(stockPage));
    await ctx.close();
  }
  {
    const { p, ctx } = await signIn('manager', { viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
    ok('manager dashboard shows the requisition waiting', (await p.textContent('.main')).includes(reqId));
    await go(p, '#/reqs/' + reqId);
    await p.click('button:has-text("อนุมัติ") >> nth=0');
    await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'อนุมัติ');
    ok('manager approved', true);
    await p.screenshot({ path: SHOTS + 'req-approved-desk.png', fullPage: true });
    await ctx.close();
  }
  {
    const { p, ctx } = await signIn('stock');
    await go(p, '#/reqs/' + reqId);
    await p.click('button:has-text("จ่ายของ")');
    await p.waitForSelector('.sheet input[type=number]');
    ok('issue form proposes the requested 305 m', (await p.inputValue('.sheet input[type=number]')) === '305');
    await p.click('.sheet button:has-text("ยืนยันจ่ายของ")');
    await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'จ่ายแล้ว');
    ok('stock deducted only when handed over: 305 m less', balance('LAN-0001') === before - 305, before + ' → ' + balance('LAN-0001'));
    await go(p, '#/stock/LAN-0001');
    ok('product history shows the issue against the job', (await p.textContent('.main')).includes(reqId));
    await ctx.close();
  }
  /* scenario 2: sales issues a CCTV quotation */
  {
    const { p, ctx } = await signIn('sales', { viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
    await go(p, '#/quotes');
    await p.click('button:has-text("สร้างใบเสนอราคา")');
    await p.selectOption('.sheet select >> nth=0', 'C-0002');
    await p.selectOption('.sheet select >> nth=1', 'P-0002');
    await p.click('.sheet button:has-text("สร้างและเริ่มใส่รายการ")');
    await p.waitForFunction(() => /^#\/quotes\/QT-/.test(location.hash));
    const qid = (await p.evaluate(() => location.hash)).split('/').pop();
    await p.waitForSelector('.picker input');
    for (const name of ['Dome 4MP', 'NVR 8']) { await p.fill('.picker input', name); await p.click('.pick >> nth=0'); }
    await p.locator('.line input[type=number]').nth(0).fill('6');
    await p.click('button:has-text("ค่าแรง / บริการ")');
    await p.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'TEXTAREA'); // the editor moves the cursor to the new line
    await p.locator('.line textarea').last().fill('ค่าแรงติดตั้งกล้องและตั้งค่าดูผ่านมือถือ');
    await p.locator('.line').last().locator('input[type=number]').nth(0).fill('6');
    await p.locator('.line').last().locator('input[type=number]').nth(1).fill('800');
    ok('labour line shows 6 × 800 = 4,800.00 before saving', (await p.locator('.line').last().locator('.field b.mono').textContent()) === '4,800.00');
    await p.click('button:has-text("บันทึก") >> nth=0');
    await p.waitForFunction(() => !document.querySelector('.page-h .badge.warn'));
    const q = db.prepare('SELECT subtotal, net FROM quotes WHERE id=?').get(qid);
    ok('quotation totals: 6×2,390 + 5,900 + 6×800, VAT 7%', q.subtotal === 25040 && q.net === 26792.8, JSON.stringify(q));
    ok('sales never sees the margin card', !(await p.textContent('.main')).includes('กำไรขั้นต้น'));
    await p.click('button:has-text("ดูตัวอย่าง")');
    const frame = p.frameLocator('iframe.preview');
    await frame.locator('h1').waitFor();
    ok('preview shows the A4 quotation with the amount in Thai words', (await frame.locator('.words').textContent()).includes('สองหมื่นหกพันเจ็ดร้อยเก้าสิบสองบาทแปดสิบสตางค์'));
    await p.screenshot({ path: SHOTS + 'quote-preview-desk.png' });
    await p.keyboard.press('Escape');
    await p.click('button:has-text("ส่งให้ลูกค้าแล้ว")');
    await p.click('.sheet button:has-text("ยืนยันส่งแล้ว")');
    await p.waitForFunction(() => document.querySelector('.page-h')?.textContent.includes('รอลูกค้าตอบ'));
    await go(p, '#/');
    ok('dashboard lists it under quotations waiting for the customer', (await p.textContent('.main')).includes(qid));
    await go(p, '#/quotes/' + qid);
    await p.click('button:has-text("ลูกค้าอนุมัติ")'); await p.click('.sheet button:has-text("ลูกค้าอนุมัติ")');
    await p.waitForFunction(() => document.querySelector('.page-h')?.textContent.includes('ลูกค้าอนุมัติ'));
    ok('customer accepted → project waits for installation', db.prepare("SELECT status FROM projects WHERE id='P-0002'").get().status === 'รอติดตั้ง');
    await go(p, '#/leads');
    ok('the survey request from the website reached sales', (await p.textContent('.main')).includes('คุณทดสอบ UI'));
    await ctx.close();
  }
  ok('no browser errors on any page', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`\n${passed} checks passed · screenshots in test/ui/shots/`);
} finally {
  await browser.close(); server.close(); db.close();
}
