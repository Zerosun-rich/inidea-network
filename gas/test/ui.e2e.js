// The bundled Site.html / Admin.html in a real browser, with google.script.run wired to the Apps Script code
// running on the fake company sheet. Same two jobs as the Node version's browser test.
// Run: node test/ui.e2e.js   (screenshots: test/shots/)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const assert = require('assert/strict');
const { chromium, devices } = require('playwright');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');

const SRC = path.join(__dirname, '..', 'src'), SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0;
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + extra : '')); passed++; console.log('PASS', name); };

const g = createFakeGas({ quiet: true });
seedDemo(g);
const balance = id => g.call('getProduct_', id).balance;
const pages = { '/': 'Site.html', '/admin': 'Admin.html' };
const server = http.createServer((req, res) => {
  const f = pages[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(SRC, f)));
});
// google.script.run as Apps Script provides it: chainable handlers, arguments copied, async
const BRIDGE = `window.google = { script: { run: (function mk(ok, bad) { return new Proxy({}, { get(_, k) {
  if (k === 'withSuccessHandler') return f => mk(f, bad);
  if (k === 'withFailureHandler') return f => mk(ok, f);
  return (...args) => { window.__gas(k, JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => bad && bad(e)); };
} }); })() } };`;

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  const errors = [];
  async function page(opts = {}) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, ...opts });
    await ctx.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort()); // Google Fonts / Drive images: offline here
    await ctx.exposeFunction('__gas', (fn, args) => {
      if (!['api', 'publicSite', 'publicSurvey'].includes(fn)) throw new Error('not callable from the page: ' + fn);
      return g.call(fn, ...args);
    });
    await ctx.addInitScript(BRIDGE);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) errors.push(m.text()); });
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
  const desk = { viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };
  try {
    /* customer site */
    {
      const { p, ctx } = await page();
      await p.goto(BASE + '/');
      await p.waitForFunction(() => document.querySelector('#contactList') && document.querySelector('#contactList').children.length > 0);
      ok('customer page: 4 services and one main action', (await p.locator('.tile').count()) === 4 && (await p.locator('a.btn-primary', { hasText: 'ขอสำรวจหน้างาน' }).count()) >= 1);
      ok('company contact comes from the sheet settings', (await p.textContent('#contactList')).includes('080-000-0000'));
      ok('brand link stays inside the page', (await p.getAttribute('.nav .brand', 'href')) === '#top');
      await p.click('[data-pick="cctv"]');
      await p.waitForTimeout(500);
      ok('"ขอสำรวจงานนี้" ticks that service', await p.isChecked('input[name=services][value=cctv]'));
      await p.click('#surveyForm button[type=submit]');
      ok('form explains what is missing', /กรุณา|เบอร์โทร|ยินยอม/.test(await p.textContent('#formMsg')));
      await p.fill('input[name=name]', 'คุณทดสอบ UI'); await p.fill('input[name=phone]', '081-234-5678'); await p.fill('input[name=area]', 'อ.เกาะสมุย');
      await p.fill('textarea[name=detail]', 'กล้อง 6 จุด รอบร้าน'); await p.check('input[name=consent]');
      await p.waitForTimeout(2600);
      await p.click('#surveyForm button[type=submit]');
      await p.waitForSelector('#done:not([hidden])');
      const sr = (await p.textContent('#doneId')).trim();
      ok('survey request saved in the sheet with a number', /^SR-\d{4}-\d{4}$/.test(sr) && g.call('listLeads_', '').some(l => l.id === sr && l.name === 'คุณทดสอบ UI'), sr);
      ok('public data has no stock, price or cost', !/cost|price|balance|stock|ต้นทุน/i.test(JSON.stringify(g.call('publicSite'))));
      const tel = p.locator('#contactList a[href^="tel:"]');
      await tel.dispatchEvent('click');
      ok('phone links leave Apps Script\'s frame (target _top)', (await tel.getAttribute('target')) === '_top');
      await p.screenshot({ path: path.join(SHOTS, 'site-done-phone.png') });
      await p.goto(BASE + '/'); await p.waitForTimeout(400);
      await p.screenshot({ path: path.join(SHOTS, 'site-top-phone.png') });
      await ctx.close();
    }
    /* job 1: technician asks for LAN cable → manager approves → stock keeper issues */
    const before = balance('LAN-0001');
    let reqId;
    {
      const { p, ctx } = await signIn('tech');
      ok('technician menu has no quotations or costs', !(await p.locator('.bottom a', { hasText: 'ใบเสนอ' }).count()) && !(await p.innerText('.app')).includes('ต้นทุน')); // page text, not the bundled script
      await go(p, '#/reqs/new');
      await p.selectOption('form select >> nth=0', 'P-0001');
      await p.fill('.picker input', 'Cat6 UTP'); await p.click('.pick >> nth=0');
      await p.fill('.line input[type=number]', '305');
      await p.screenshot({ path: path.join(SHOTS, 'req-new-tech-phone.png'), fullPage: true });
      await p.click('button[type=submit]');
      await p.waitForFunction(() => /^#\/reqs\/RQ-/.test(location.hash));
      reqId = (await p.evaluate(() => location.hash)).split('/').pop();
      await p.waitForSelector('.page-h .badge');
      ok('requisition sent and waiting for approval', (await p.textContent('.page-h')).includes('รออนุมัติ'), reqId);
      ok('asking does not move stock', balance('LAN-0001') === before);
      ok('requisition is a row in the hidden tab _ใบเบิก', g.call('getRequisition_', reqId).lines[0].qty === 305);
      const token = await p.evaluate(() => localStorage.getItem('ini-token'));
      ok('technician API has no prices or costs', !/cost_ref|price_ref|unit_cost/.test(JSON.stringify(g.call('api', 'GET', '/api/admin/products', null, token))));
      await p.reload(); await p.waitForSelector('.app .page-h h1');
      ok('signed in again after reload (token kept on the device)', true);
      await ctx.close();
    }
    {
      const { p, ctx } = await signIn('manager', desk);
      ok('manager dashboard shows the requisition waiting', (await p.textContent('.main')).includes(reqId));
      await go(p, '#/reqs/' + reqId);
      await p.click('button:has-text("อนุมัติ") >> nth=0');
      await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'อนุมัติ');
      ok('manager approved', g.call('getRequisition_', reqId).status === 'อนุมัติ');
      await p.screenshot({ path: path.join(SHOTS, 'req-approved-desk.png'), fullPage: true });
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
      const sheetRow = g.call('listMovements_', { doc: reqId })[0];
      ok('รับเบิก has the เบิกออก row against the job', sheetRow && sheetRow.type === 'เบิกออก' && sheetRow.qty === 305 && sheetRow.project_id === 'P-0001');
      await go(p, '#/stock/LAN-0001');
      ok('product history shows the issue against the job', (await p.textContent('.main')).includes(reqId));
      await ctx.close();
    }
    /* job 2: sales issues a CCTV quotation */
    {
      const { p, ctx } = await signIn('sales', desk);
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
      await p.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'TEXTAREA');
      await p.locator('.line textarea').last().fill('ค่าแรงติดตั้งกล้องและตั้งค่าดูผ่านมือถือ');
      await p.locator('.line').last().locator('input[type=number]').nth(0).fill('6');
      await p.locator('.line').last().locator('input[type=number]').nth(1).fill('800');
      ok('labour line shows 6 × 800 = 4,800.00 before saving', (await p.locator('.line').last().locator('.field b.mono').textContent()) === '4,800.00');
      // leaving with unsaved lines asks first (the app's own dialog, not window.confirm)
      await p.evaluate(() => { location.hash = '#/quotes'; });
      await p.waitForSelector('.sheet:has-text("ออกจากใบเสนอราคา?")');
      await p.click('.sheet button:has-text("ยกเลิก")');
      await p.waitForTimeout(200);
      ok('unsaved quotation: stay on the page when the dialog is cancelled', (await p.evaluate(() => location.hash)) === '#/quotes/' + qid && (await p.locator('.line').count()) === 3);
      await p.click('button:has-text("บันทึก") >> nth=0');
      await p.waitForFunction(() => !document.querySelector('.page-h .badge.warn'));
      const q = g.call('getQuote_', qid, null);
      ok('quotation totals: 6×2,390 + 5,900 + 6×800, VAT 7%', q.subtotal === 25040 && q.net === 26792.8, JSON.stringify([q.subtotal, q.net]));
      const sheetQ = g.ss.getSheetByName('ทะเบียนราคา').getRange(2, 1, 5, 8).getValues().find(r => r[0] === qid);
      ok('the sheet\'s own formulas give the same totals', sheetQ[5] === 25040 && sheetQ[7] === 26792.8, JSON.stringify(sheetQ));
      ok('sales never sees the margin card', !(await p.textContent('.main')).includes('กำไรขั้นต้น'));
      await p.click('button:has-text("ดูตัวอย่าง")');
      const frame = p.frameLocator('iframe.preview');
      await frame.locator('text=ใบเสนอราคา').first().waitFor();
      ok('preview shows the quotation with the amount in Thai words', (await frame.locator('body').textContent()).includes('สองหมื่นหกพันเจ็ดร้อยเก้าสิบสองบาทแปดสิบสตางค์'));
      await p.click('.sheet button:has-text("สร้าง PDF")');
      await p.waitForSelector('.sheet a:has-text("เปิด PDF")');
      const pdfHref = await p.getAttribute('.sheet a:has-text("เปิด PDF")', 'href');
      ok('PDF saved in Drive and its link kept in ทะเบียนราคา', /drive\.google\.com\/file\/d\//.test(pdfHref) && g.call('getQuote_', qid, null).pdf_link === pdfHref);
      await p.screenshot({ path: path.join(SHOTS, 'quote-preview-desk.png') });
      const [printTab] = await Promise.all([ctx.waitForEvent('page'), p.click('.sheet button:has-text("พิมพ์ / บันทึก PDF")')]);
      await printTab.waitForLoadState();
      ok('print page opens in its own tab with the quotation', (await printTab.textContent('body')).includes(qid) && (await printTab.textContent('body')).includes('26,792.80'));
      await printTab.close();
      await p.keyboard.press('Escape');
      await p.click('button:has-text("ส่งให้ลูกค้าแล้ว")');
      await p.click('.sheet button:has-text("ยืนยันส่งแล้ว")');
      await p.waitForFunction(() => document.querySelector('.page-h')?.textContent.includes('รอลูกค้าตอบ'));
      await go(p, '#/');
      ok('dashboard lists it under quotations waiting for the customer', (await p.textContent('.main')).includes(qid));
      await go(p, '#/quotes/' + qid);
      await p.click('button:has-text("ลูกค้าอนุมัติ")'); await p.click('.sheet button:has-text("ลูกค้าอนุมัติ")');
      await p.waitForFunction(() => document.querySelector('.page-h')?.textContent.includes('ลูกค้าอนุมัติ'));
      ok('customer accepted → project waits for installation', g.call('getProject_', 'P-0002').status === 'รอติดตั้ง');
      await go(p, '#/leads');
      ok('the survey request from the website reached sales', (await p.textContent('.main')).includes('คุณทดสอบ UI'));
      await p.screenshot({ path: path.join(SHOTS, 'leads-desk.png') });
      await ctx.close();
    }
    /* people pages: ภาพรวมผู้บริหาร, ทีมของฉัน (the head approves from it), งานของฉัน */
    {
      const { p, ctx } = await signIn('owner', desk);
      await go(p, '#/exec');
      const t = await p.textContent('.main');
      ok('overview: sales this month, team table, late job', ['ยอดขายเดือนนี้', 'ทีมช่างต้น', 'ยังไม่อยู่ในทีม', 'P-0001', 'เกิน 2 วัน'].every(x => t.includes(x)), t.slice(0, 160));
      ok('overview chart: 6 months, hover shows the value', (await p.locator('.cc-col').count()) === 6 && await (async () => { await p.locator('.cc-col').last().hover(); return !(await p.locator('.cc-tip').isHidden()); })());
      await p.screenshot({ path: path.join(SHOTS, 'exec-desk.png'), fullPage: true });
      await p.click('text=ทีมช่างต้น');
      await p.waitForFunction(() => /^#\/team\/E-/.test(location.hash) && !document.querySelector('.main .loading'));
      ok('executive opens one team', (await p.textContent('.main')).includes('ช่างเอก'));
      await ctx.close();
    }
    {
      const { p, ctx } = await signIn('tech');
      ok('head: ทีมของฉัน in the bottom bar', (await p.locator('.bottom a', { hasText: 'ทีมของฉัน' }).count()) === 1);
      await go(p, '#/myteam');
      ok('ทีมของฉัน: ลูกทีม\'s request waiting, no money', (await p.textContent('.main')).includes('รอคุณอนุมัติ') && !/฿/.test(await p.textContent('.main')));
      await p.screenshot({ path: path.join(SHOTS, 'myteam-phone.png'), fullPage: true });
      await p.click('.li.approve button:has-text("อนุมัติ")');
      await p.waitForFunction(() => !document.querySelector('.li.approve'));
      ok('head approved from ทีมของฉัน (written to _ใบเบิก)', g.call('listRequisitions_', { status: 'อนุมัติ' }).some(r => r.requester_username === 'tech2'));
      await ctx.close();
    }
    {
      const { p, ctx } = await signIn('tech2');
      await go(p, '#/mywork');
      const t = await p.textContent('.main');
      ok('งานของฉัน: late job, approved request, my head', t.includes('P-0001') && t.includes('อนุมัติ') && t.includes('หัวหน้าของฉัน'));
      await p.screenshot({ path: path.join(SHOTS, 'mywork-phone.png'), fullPage: true });
      await ctx.close();
    }
    /* อุปกรณ์ติดตั้ง: the technician records cameras by S/N on the phone; sales looks one up from the S/N */
    {
      const { p, ctx } = await signIn('tech');
      await go(p, '#/installs');
      ok('อุปกรณ์ติดตั้ง page is empty at first', (await p.textContent('.main')).includes('ยังไม่มีอุปกรณ์ที่บันทึก'));
      await p.click('.page-h button:has-text("บันทึก S/N")');
      await p.selectOption('.sheet select >> nth=0', 'P-0001');
      await p.fill('.sheet .picker input', 'Dome');
      await p.click('.sheet .pick >> nth=0');
      await p.fill('.sheet textarea', 'DM4-0001\nDM4-0002');
      ok('two S/N lines counted', (await p.textContent('.sheet')).includes('2 เครื่อง'));
      await p.fill('.sheet input[placeholder^="เช่น"]', 'ประตูหน้า');
      await p.selectOption('.sheet select >> nth=2', '24');
      await p.fill('.sheet input[type=date] >> nth=0', g.call('bkkDate_')); // the fake sheet's clock, not the browser's
      await p.screenshot({ path: path.join(SHOTS, 'installs-add-phone.png'), fullPage: true });
      await p.click('.sheet button:has-text("บันทึกอุปกรณ์")');
      await p.waitForSelector('.toast:has-text("2 เครื่อง")');
      await p.waitForFunction(() => document.querySelectorAll('.main tbody tr').length === 2);
      const rows = g.call('listInstalls_', { project: 'P-0001' });
      ok('two rows in the company tab อุปกรณ์ติดตั้ง, 2-year warranty', rows.length === 2 && rows[0].warranty === 'ในประกัน' && rows[0].tech_name.includes('ช่างต้น') && rows[0].warranty_end.slice(0, 4) === '2028', JSON.stringify(rows[0]));
      await ctx.close();
    }
    {
      const { p, ctx } = await signIn('sales', desk);
      await go(p, '#/installs');
      await p.fill('.toolbar input[type=search]', 'dm4-0002');
      await p.waitForFunction(() => document.querySelectorAll('.main tbody tr').length === 1);
      await p.click('.main tbody tr');
      const t = await p.textContent('.sheet');
      ok('sales finds the camera by S/N: customer, spot, warranty (read only)', t.includes('ประตูหน้า') && t.includes('ในประกัน') && !(await p.locator('.sheet select').count()));
      await p.waitForTimeout(300); await p.screenshot({ path: path.join(SHOTS, 'installs-lookup-desk.png') });
      await p.keyboard.press('Escape');
      await go(p, '#/projects/P-0001');
      ok('project page lists the installed devices', (await p.textContent('.main')).includes('DM4-0001'));
      await ctx.close();
    }
    /* owner: the company sheet page, sign out */
    {
      const { p, ctx } = await signIn('owner');
      await go(p, '#/export');
      ok('sheet page links to the company sheet', (await p.getAttribute('a:has-text("เปิดชีต")', 'href')) === 'https://docs.google.com/spreadsheets/d/FAKE/edit');
      await p.screenshot({ path: path.join(SHOTS, 'sheet-owner-phone.png') });
      await p.click('.bottom button:has-text("เมนู")');
      await p.click('.sheet button:has-text("ออกจากระบบ")');
      await p.waitForSelector('input[name=username]');
      ok('sign out forgets the token on this device', (await p.evaluate(() => localStorage.getItem('ini-token'))) === null);
      await ctx.close();
    }
    ok('no browser errors on any page', errors.length === 0, errors.slice(0, 3).join(' | '));
    console.log(`\n${passed} checks passed · screenshots in test/shots/`);
  } finally {
    await browser.close(); server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
