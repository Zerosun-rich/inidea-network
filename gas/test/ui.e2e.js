// The bundled Site.html / Admin.html (new screens from ../inidea/public) in a real browser, with google.script.run wired
// to the Apps Script code running on the fake company sheet. The two jobs from the brief, the customer site, and every page per role.
// Run: node test/ui.e2e.js   (screenshots: test/shots/)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const assert = require('assert/strict');
const { chromium, devices } = require('playwright');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');

const SRC = path.join(__dirname, '..', 'src'), SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const g = createFakeGas({ quiet: true });
const ids = JSON.parse(seedDemo(g));
const sheetRows = tab => { const sh = g.ss.getSheetByName(tab), n = sh.getLastRow(); return n < 2 ? [] : sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues().filter(r => r[0] !== '' && r[0] != null); };
const balanceAt = (pid, loc) => g.call('balanceAt_', pid, loc);
const pages = { '/': 'Site.html', '/admin': 'Admin.html' };
const server = http.createServer((req, res) => {
  const f = pages[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(SRC, f), 'utf8').replace(/%%WEB_URL%%/g, 'https://script.google.com/macros/s/EXAMPLE/exec'));
});
const BRIDGE = `window.google = { script: { run: (function mk(ok, bad) { return new Proxy({}, { get(_, k) {
  if (k === 'withSuccessHandler') return f => mk(f, bad);
  if (k === 'withFailureHandler') return f => mk(ok, f);
  return (...args) => { window.__gas(k, JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => bad && bad(e)); };
} }); })() } };`;

let passed = 0; const problems = [];
const check = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { problems.push(name + ': ' + e.message.split('\n')[0]); console.log('  ✗', name, '-', e.message.split('\n')[0]); } };

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  async function page(opts = {}) {
    const ctx = await browser.newContext(opts.phone ? { ...devices['Pixel 7'], deviceScaleFactor: 1 } : { viewport: { width: 1280, height: 860 } });
    await ctx.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort()); // Google Fonts / Drive pictures: offline here
    await ctx.exposeFunction('__gas', (fn, args) => {
      if (!['api', 'publicSite', 'publicSurvey'].includes(fn)) throw new Error('not callable from the page: ' + fn);
      return g.call(fn, ...args);
    });
    await ctx.addInitScript(BRIDGE);
    const p = await ctx.newPage();
    p.on('pageerror', e => problems.push('page error: ' + e.message));
    return { ctx, p };
  }
  const login = async (u, opts) => {
    const s = await page(opts);
    await s.p.goto(BASE + '/admin'); await s.p.fill('[name=username]', u); await s.p.fill('[name=password]', DEMO_PASSWORD);
    await s.p.click('button[type=submit]'); await s.p.waitForSelector('.side');
    return s;
  };
  const noSideScroll = async p => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'page scrolls sideways');

  console.log('Customer site (Site.html)');
  await check('4 services from the bundle, company details from the sheet, survey request → _คำขอสำรวจ', async () => {
    const { ctx, p } = await page();
    await p.goto(BASE + '/'); await p.waitForSelector('#svc-tabs button');
    assert.equal(await p.locator('#svc-tabs button').count(), 4);
    assert.match(await p.textContent('#contact-list'), /0800000000/);
    await p.screenshot({ path: path.join(SHOTS, 'v2-site.png') });
    const before = sheetRows('_คำขอสำรวจ').length;
    await p.check('#svc-pick input[value=cctv]'); await p.fill('[name=name]', 'ลูกค้า UI (ตัวอย่าง)'); await p.fill('[name=phone]', '081-234-5678');
    await p.fill('[name=area]', 'เกาะสมุย'); await p.check('[name=consent]'); await p.waitForTimeout(2600);
    await p.click('#survey-form button[type=submit]'); await p.waitForSelector('.done');
    assert.match(await p.textContent('.done .ref'), /^SR-\d{4}-\d{4}$/);
    assert.equal(sheetRows('_คำขอสำรวจ').length, before + 1);
    assert.doesNotMatch(await p.innerText('body'), /฿|ต้นทุน|คงเหลือ/);
    await noSideScroll(p); await ctx.close();
  });

  console.log('Job 1: technician requisitions LAN cable (phone) → approve → hand over');
  let reqId = '';
  const cable = ids.ids[0], before = balanceAt(cable, ids.w1);
  await check('tech on a phone sends a requisition for ' + ids.p1, async () => {
    const { ctx, p } = await login('tech', { phone: true });
    assert.ok(await p.isVisible('.bottomnav'));
    await p.evaluate(() => { location.hash = '#/reqs/new'; }); await p.waitForSelector('form .lines');
    await p.selectOption('select[aria-label="โครงการ"]', ids.p1); await p.selectOption('select[aria-label="จุดเก็บ"]', ids.w1);
    await p.selectOption('select[aria-label="สินค้า"] >> nth=0', cable); await p.fill('input[aria-label="จำนวน"] >> nth=0', '150');
    await p.click('form button[type=submit]'); await p.waitForSelector('dialog[open]');
    reqId = (await p.textContent('dialog[open] h2')).trim();
    assert.match(reqId, /^RQ-\d{4}-\d{4}$/);
    assert.ok(sheetRows('_ใบเบิก').some(r => r[0] === reqId), 'written into _ใบเบิก');
    assert.equal(balanceAt(cable, ids.w1), before, 'asking does not move stock');
    await p.screenshot({ path: path.join(SHOTS, 'v2-tech-req.png') });
    await noSideScroll(p); await ctx.close();
  });
  await check('manager approves; stock keeper hands over → รับเบิก gets a เบิกออก row, stock drops 150 m', async () => {
    let { ctx, p } = await login('manager');
    await p.evaluate(id => { location.hash = '#/reqs/' + id; }, reqId); await p.waitForSelector('dialog[open] .btn.ok');
    await p.click('dialog[open] .btn.ok'); await p.waitForFunction(() => /อนุมัติแล้ว/.test(document.querySelector('#toast').textContent));
    await ctx.close();
    ({ ctx, p } = await login('stock'));
    await p.evaluate(id => { location.hash = '#/reqs/' + id; }, reqId); await p.waitForSelector('dialog[open] .btn.pri');
    await p.click('dialog[open] .btn.pri'); await p.waitForFunction(() => /ตัดสต็อก/.test(document.querySelector('#toast').textContent));
    assert.equal(balanceAt(cable, ids.w1), before - 150);
    assert.ok(sheetRows('รับเบิก').some(r => r[1] === reqId && r[5] === 'เบิกออก' && Number(r[6]) === 150));
    await ctx.close();
  });

  await check('a หัวหน้า (ช่างต้น) sees and approves the requisition of their ลูกทีม (ช่างเอก), not anyone else\'s', async () => {
    const { ctx, p } = await login('tech');
    const theirs = g.call('listRequisitions_', { status: 'รออนุมัติ' }).find(r => r.requester_username === 'tech2');
    await p.evaluate(id => { location.hash = '#/reqs/' + id; }, theirs.id); await p.waitForSelector('dialog[open] .btn.ok');
    await p.click('dialog[open] .btn.ok'); await p.waitForFunction(() => /อนุมัติแล้ว/.test(document.querySelector('#toast').textContent));
    assert.equal(g.call('getRequisition_', theirs.id).status, 'อนุมัติ');
    await ctx.close();
  });

  console.log('Job 2: sales issues a CCTV quotation');
  await check('sales: cameras + NVR + labour → saved in ทะเบียนราคา/รายการราคา → preview → sent → approved', async () => {
    const { ctx, p } = await login('sales');
    await p.evaluate(h => { location.hash = h; }, `#/quotes/new/${ids.c2}/${ids.p2}`); await p.waitForSelector('.lines tbody tr');
    await p.selectOption('.lines tbody tr >> nth=0 >> select[aria-label="สินค้า"]', ids.ids[5]);
    await p.fill('.lines tbody tr >> nth=0 >> input[aria-label="จำนวน"]', '4');
    await p.click('button:has-text("อุปกรณ์")'); await p.selectOption('.lines tbody tr >> nth=1 >> select[aria-label="สินค้า"]', ids.ids[6]);
    await p.click('button:has-text("ค่าแรง / บริการ")'); await p.fill('.lines tbody tr >> nth=2 >> input[aria-label="จำนวน"]', '4');
    await p.fill('.lines tbody tr >> nth=2 >> input[aria-label="ราคาต่อหน่วย"]', '800');
    assert.match(await p.textContent('.totals'), /20,822\.20/); // (4×2,590 + 5,900 + 4×800) × 1.07
    await p.click('.page-head .btn.pri'); await p.waitForFunction(() => /#\/quotes\/QT-/.test(location.hash));
    const qid = decodeURIComponent(await p.evaluate(() => location.hash.split('/')[2]));
    const head = sheetRows('ทะเบียนราคา').find(r => r[0] === qid);
    assert.ok(head, 'written into ทะเบียนราคา');
    assert.equal(sheetRows('รายการราคา').filter(r => r[0] === qid).length, 3);
    await p.click('button:has-text("ดูตัวอย่าง / PDF")'); await p.waitForSelector('dialog[open] iframe');
    await p.waitForFunction(() => (document.querySelector('dialog[open] iframe').srcdoc || '').includes('ใบเสนอราคา'));
    await p.click('dialog[open] button:has-text("สร้าง PDF ใน Drive")'); await p.waitForSelector('dialog[open] a:has-text("เปิด PDF")');
    await p.screenshot({ path: path.join(SHOTS, 'v2-quote-preview.png') });
    await p.keyboard.press('Escape');
    await p.click('button:has-text("ส่งให้ลูกค้าแล้ว")'); await p.waitForSelector('button:has-text("ลูกค้าอนุมัติ")');
    await p.click('button:has-text("ลูกค้าอนุมัติ")'); await p.waitForSelector('.steps-mini .on:has-text("อนุมัติ")');
    assert.equal(sheetRows('ทะเบียนราคา').find(r => r[0] === qid)[4], 'อนุมัติ');
    assert.equal(sheetRows('โครงการ').find(r => r[0] === ids.p2)[11], 'รอติดตั้ง');
    await ctx.close();
  });

  console.log('New in the sheet version: installed devices, categories');
  await check('tech records a device S/N → อุปกรณ์ติดตั้ง; owner adds a category → หมวดระบบ', async () => {
    let { ctx, p } = await login('tech');
    await p.evaluate(() => { location.hash = '#/installs'; }); await p.waitForSelector('.page-head .btn.pri'); await p.click('.page-head .btn.pri');
    await p.waitForSelector('dialog[open] form');
    await p.selectOption('dialog [name=project_id]', ids.p2); await p.selectOption('dialog [name=product_id]', ids.ids[5]);
    await p.fill('dialog [name=serial]', 'SN-UI-0001'); await p.fill('dialog [name=spot]', 'หน้าร้าน');
    await p.click('dialog button[type=submit]'); await p.waitForFunction(() => /บันทึกแล้ว I-/.test(document.querySelector('#toast').textContent));
    assert.ok(sheetRows('อุปกรณ์ติดตั้ง').some(r => String(r[3]) === 'SN-UI-0001' && r[1] === ids.p2));
    await ctx.close();
    ({ ctx, p } = await login('owner'));
    await p.evaluate(() => { location.hash = '#/master'; }); await p.waitForSelector('.tabs'); await p.click('.tabs button:has-text("หมวดระบบ")');
    await p.waitForSelector('table'); await p.click('.page-head .btn.pri'); await p.waitForSelector('dialog[open] form');
    await p.fill('dialog [name=code]', 'SOLAR'); await p.fill('dialog [name=name]', 'โซลาร์เซลล์ (ตัวอย่าง)');
    await p.click('dialog button[type=submit]'); await p.waitForFunction(() => /บันทึกแล้ว SOLAR/.test(document.querySelector('#toast').textContent));
    assert.ok(sheetRows('หมวดระบบ').some(r => r[0] === 'SOLAR'));
    await ctx.close();
  });

  console.log('Every page, every role');
  for (const role of ['owner', 'manager', 'sales', 'stock', 'tech']) await check(role + ': every menu item opens', async () => {
    const { ctx, p } = await login(role);
    const keys = await p.locator('.side .nav a[data-k]').evaluateAll(as => as.map(a => a.dataset.k));
    for (const k of keys) { await p.evaluate(h => { location.hash = h; }, '#/' + k); await p.waitForSelector('#main .page-head h1'); }
    assert.equal(await p.evaluate(() => [...document.images].filter(i => i.complete && !i.naturalWidth && !/googleusercontent|drive\.google/.test(i.src)).length), 0, 'broken picture');
    if (role === 'tech') { await p.evaluate(() => { location.hash = '#/stock'; }); await p.waitForSelector('table'); assert.doesNotMatch(await p.textContent('#main'), /ราคาขาย|มูลค่าทุน/); }
    if (role === 'owner') { await p.evaluate(() => { location.hash = '#/dash'; }); await p.waitForSelector('.kpi'); await p.screenshot({ path: path.join(SHOTS, 'v2-owner-dash.png'), fullPage: true }); }
    console.log('     ', keys.join(', '));
    await ctx.close();
  });

  await browser.close(); server.close();
  console.log(`\n${passed} passed, ${problems.length} problem(s)`);
  if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
})();
