// Screenshots for the manual (คู่มือ): sample data only, phones at 2× and desktops at 1.5×, JPEG.
// Run: node --disable-warning=ExperimentalWarning test/ui/manual-shots.e2e.js <out dir>
import { createRequire } from 'node:module';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from '../../src/db.js';
import { createApp } from '../../src/app.js';
import { createBridge } from '../../src/sheets/bridge.js';
import { seedDemo, DEMO_PASSWORD, SYSTEM } from '../../data/sample.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { createFakeGas } = require('../../../gas/test/fakegas.js');
const OUT = process.argv[2];
const PUB = fileURLToPath(new URL('../../public', import.meta.url));
const listen = app => new Promise(r => { const s = http.createServer(app); s.listen(0, '127.0.0.1', () => r({ s, base: 'http://127.0.0.1:' + s.address().port })); });

const EXEC = 'https://script.google.com/macros/s/AKfycbTESTtestTESTtestTESTtest0123456789/exec';
const g = createFakeGas({ quiet: true, execUrl: EXEC }); g.setNow(Date.now());
g.asEditor(); g.run('iniMenuSetup'); g.run('iniMenuLink'); g.asVisitor();
const code = /var code="([A-Z0-9-]+)"/.exec(g.ui.dialogs.at(-1).html)[1];
const fetchImpl = async (url, o) => ({ status: 200, ok: true, text: async () => g.run('doPost', { postData: { contents: o.body } }).getContent() });

const db = openDb(':memory:'); seedDemo(db);
const bridge = createBridge({ db, fetchImpl, log: { error() {} }, delayMs: 50, publicUrl: 'https://inidea-network.onrender.com' });
await bridge.link(SYSTEM, EXEC + '#' + code);
const main = await listen(createApp({ db, publicDir: PUB, log: { log() {}, error() {} }, bridge }));
const fresh = await listen(createApp({ db: openDb(':memory:'), publicDir: PUB, log: { log() {}, error() {} }, setupCode: 'x'.repeat(40) }));

const browser = await chromium.launch();
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };
const shot = (p, name, opts = {}) => p.screenshot({ path: OUT + '/' + name + '.jpg', type: 'jpeg', quality: 82, ...opts });
async function page(kind, base = main.base) { const ctx = await browser.newContext(kind); const p = await ctx.newPage(); p.base = base; return { p, ctx }; }
async function signIn(user, kind) {
  const s = await page(kind);
  await s.p.goto(main.base + '/admin');
  await s.p.fill('input[name=username]', user); await s.p.fill('input[name=password]', DEMO_PASSWORD);
  await s.p.click('button[type=submit]'); await s.p.waitForSelector('.app .page-h h1'); await s.p.waitForTimeout(300);
  return s;
}
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h && !document.querySelector('.main .loading'), hash); await p.waitForTimeout(400); };
try {
  { // customer site
    const { p, ctx } = await page(PHONE);
    await p.goto(main.base + '/'); await p.waitForTimeout(600);
    await shot(p, 'site-hero');
    await p.click('[data-pick="cctv"]'); await p.waitForTimeout(700);
    await p.fill('input[name=name]', 'คุณตัวอย่าง'); await p.fill('input[name=phone]', '081-234-5678'); await p.fill('input[name=area]', 'อ.เกาะสมุย');
    await p.fill('textarea[name=detail]', 'กล้อง 6 จุด รอบร้าน (ตัวอย่าง)'); await p.check('input[name=consent]');
    await p.evaluate(() => document.querySelector('#survey').scrollIntoView()); await p.waitForTimeout(300);
    await shot(p, 'site-form');
    await ctx.close();
  }
  { // first start
    const { p, ctx } = await page(PHONE, fresh.base);
    await p.goto(fresh.base + '/admin'); await p.waitForSelector('input[name=setup]'); await p.waitForTimeout(300);
    await shot(p, 'setup');
    await ctx.close();
  }
  { const { p, ctx } = await signIn('owner', DESK); await shot(p, 'dash-owner'); await go(p, '#/team'); await shot(p, 'team'); await ctx.close(); }
  let reqId;
  { // technician on a phone
    const { p, ctx } = await signIn('tech', PHONE);
    await go(p, '#/reqs/new');
    await p.selectOption('form select >> nth=0', 'P-0001');
    await p.fill('.picker input', 'Cat6 UTP'); await p.click('.pick >> nth=0');
    await p.fill('.line input[type=number]', '120'); await p.waitForTimeout(200);
    await shot(p, 'req-new');
    await p.click('button[type=submit]'); await p.waitForFunction(() => /^#\/reqs\/RQ-/.test(location.hash)); await p.waitForSelector('.page-h .badge'); await p.waitForTimeout(300);
    reqId = (await p.evaluate(() => location.hash)).split('/').pop();
    await ctx.close();
  }
  { // manager approves on a computer
    const { p, ctx } = await signIn('manager', DESK);
    await go(p, '#/reqs/' + reqId); await shot(p, 'req-approve');
    await p.click('button:has-text("อนุมัติ") >> nth=0'); await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'อนุมัติ');
    await ctx.close();
  }
  { // stock keeper hands it over
    const { p, ctx } = await signIn('stock', PHONE);
    await go(p, '#/reqs/' + reqId); await p.click('button:has-text("จ่ายของ")'); await p.waitForSelector('.sheet input[type=number]'); await p.waitForTimeout(400);
    await shot(p, 'req-issue');
    await p.click('.sheet button:has-text("ยืนยันจ่ายของ")'); await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'จ่ายแล้ว');
    await go(p, '#/stock'); await shot(p, 'stock');
    await ctx.close();
  }
  { // sales: CCTV quotation
    const { p, ctx } = await signIn('sales', DESK);
    await go(p, '#/quotes'); await p.click('button:has-text("สร้างใบเสนอราคา")');
    await p.selectOption('.sheet select >> nth=0', 'C-0002'); await p.selectOption('.sheet select >> nth=1', 'P-0002');
    await p.click('.sheet button:has-text("สร้างและเริ่มใส่รายการ")'); await p.waitForFunction(() => /^#\/quotes\/QT-/.test(location.hash));
    await p.waitForSelector('.picker input');
    for (const name of ['Dome 4MP', 'NVR 8']) { await p.fill('.picker input', name); await p.click('.pick >> nth=0'); }
    await p.locator('.line input[type=number]').nth(0).fill('6');
    await p.click('button:has-text("ค่าแรง / บริการ")'); await p.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'TEXTAREA');
    await p.locator('.line textarea').last().fill('ค่าแรงติดตั้งกล้องและตั้งค่าดูผ่านมือถือ');
    await p.locator('.line').last().locator('input[type=number]').nth(0).fill('6'); await p.locator('.line').last().locator('input[type=number]').nth(1).fill('800');
    await p.click('button:has-text("บันทึก") >> nth=0'); await p.waitForFunction(() => !document.querySelector('.page-h .badge.warn')); await p.waitForTimeout(300);
    await shot(p, 'quote-edit');
    await p.click('button:has-text("ดูตัวอย่าง")'); await p.frameLocator('iframe.preview').locator('h1').waitFor(); await p.waitForTimeout(500);
    await shot(p, 'quote-preview');
    await ctx.close();
  }
  { const { p, ctx } = await signIn('owner', PHONE); await go(p, '#/export'); await shot(p, 'sheet-linked'); await go(p, '#/'); await shot(p, 'dash-phone'); await ctx.close(); }
  console.log('shots done');
} finally { await browser.close(); main.s.close(); fresh.s.close(); }
