// Go-live test of the team web app (App.html) — the first day of a real company, from an EMPTY sheet, in a real browser.
// Owner sets up (menu → first login → forced password change → empty screens), the team is added, then every role works
// through every screen, plus the things that go wrong: wrong password, lockout, bad form input, own approval, not enough
// stock, cancel, reject without reason, session ended elsewhere, connection lost, unknown document, HTML in names.
// Run: node test/golive.e2e.js   (screenshots: test/shots/golive-*)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const assert = require('assert/strict');
const { chromium, devices } = require('playwright');
const { createFakeGas } = require('./fakegas.js');

const SRC = path.join(__dirname, '..', 'src'), SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0;
const errors = [];
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + extra : '')); passed++; console.log('PASS', name); };

/* ---------- an empty company sheet, set up from the sheet menu like the owner does ---------- */
const g = createFakeGas({ quiet: true });
g.asEditor('owner@example.com');
g.run('iniMenuSetup');
const ONCE = /รหัสใช้ครั้งเดียว: (\S+)/.exec(g.ui.alerts[0][1])[1];
g.asVisitor();
const OWNER_PW = 'Ini-Boss-2569!xy'; // may not contain the user name
const api = (token, method, p, body) => g.call('api', method, p, body === undefined ? null : body, token || '');
const must = (r, what) => { assert.equal(r.status, 200, what + ' → ' + JSON.stringify(r.data)); return r.data; };

const server = http.createServer((req, res) => {
  if (req.url.split('?')[0] !== '/admin') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(path.join(SRC, 'App.html')));
});
const BRIDGE = `window.google = { script: { run: (function mk(ok, bad) { return new Proxy({}, { get(_, k) {
  if (k === 'withSuccessHandler') return f => mk(f, bad);
  if (k === 'withFailureHandler') return f => mk(ok, f);
  return (...args) => { window.__gas(k, JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => bad && bad(e)); };
} }); })() } };`;
const PHONE = { ...devices['iPhone 13'], deviceScaleFactor: 1 };
const DESK = { viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };

/** A real photo for the camera input: drawn on a canvas in the page (so the app's own resizing runs on it). */
async function photoFile(p, label) {
  const b64 = await p.evaluate(t => { const c = document.createElement('canvas'); c.width = 1200; c.height = 900; const g = c.getContext('2d');
    g.fillStyle = '#2f6fd6'; g.fillRect(0, 0, 1200, 900); g.fillStyle = '#fff'; g.font = 'bold 90px sans-serif'; g.fillText(t, 80, 480); return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }, label || 'IN IDEA');
  return { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}
async function attachPhoto(p, label) { const n = await p.locator('form .ph-grid .ph img').count(); await p.setInputFiles('#ph-camera', await photoFile(p, label)); await p.waitForFunction(k => document.querySelectorAll('form .ph-grid .ph img').length > k, n); }
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  const net = { down: false };                      // flip to simulate a lost connection
  async function open(label, opts, q) {
    const ctx = await browser.newContext(opts || PHONE);
    await ctx.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort());
    await ctx.exposeFunction('__gas', async (fn, args) => {
      if (fn !== 'api') throw new Error('not callable from the page: ' + fn);
      if (net.down) throw new Error('offline');
      if (net.delay) await new Promise(r => setTimeout(r, net.delay));
      return g.call(fn, ...args);
    });
    await ctx.addInitScript(BRIDGE);
    await ctx.clock.setFixedTime(new Date(g.eval('Date.now()') + 3600000));
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(label + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) errors.push(label + ': ' + m.text()); });
    await p.goto(BASE + '/admin' + (q || ''));
    await p.waitForSelector('input[name=username]');
    return { p, ctx };
  }
  const settle = p => p.waitForFunction(() => !document.querySelector('#main .loading')).then(() => p.waitForTimeout(120));
  const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h, hash); await settle(p); };
  const seen = new WeakMap(); // the newest message after the last one this test read
  const toast = async p => {
    const last = seen.get(p) || 0;
    const h = await p.waitForFunction(n => { const t = document.querySelector('.toast'); return t && Number(t.dataset.n) > n ? [Number(t.dataset.n), t.textContent] : null; }, last);
    const [n, text] = await h.jsonValue(); seen.set(p, n); return text;
  };
  const mainText = p => p.innerText('#main');
  const noSideScroll = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
  async function login(p, user, pw) {
    await p.fill('input[name=username]', user); await p.fill('input[name=password]', pw);
    await p.click('button[type=submit]');
  }
  async function signIn(label, user, pw, opts, q) {
    const s = await open(label, opts, q);
    await login(s.p, user, pw);
    await s.p.waitForSelector('.top .title b'); await settle(s.p);
    return s;
  }
  /** first sign-in with the one-time password: the app makes them choose their own */
  async function firstSignIn(label, user, once, pw, opts) {
    const s = await open(label, opts);
    await login(s.p, user, once);
    await s.p.waitForSelector('input[name=next]');
    await s.p.fill('input[name=current]', once); await s.p.fill('input[name=next]', pw); await s.p.fill('input[name=again]', pw);
    await s.p.click('form button[type=submit]');
    await s.p.waitForSelector('.top .title b'); await settle(s.p);
    return s;
  }
  try {
    /* ===== 1. owner, empty sheet ===== */
    let ownerTok;
    {
      const { p, ctx } = await open('owner', DESK);
      await login(p, 'owner', 'wrong-password');
      await p.waitForSelector('.auth .alert:not(.hidden)');
      ok('wrong password is refused with a message', /ไม่ถูกต้อง|ผิด/.test(await p.textContent('.auth .alert')));
      await login(p, 'owner', ONCE);
      await p.waitForSelector('input[name=next]');
      ok('one-time password → must choose a new one first', (await p.textContent('.auth h1')).includes('ตั้งรหัสผ่าน'));
      await p.fill('input[name=current]', ONCE); await p.fill('input[name=next]', OWNER_PW); await p.fill('input[name=again]', OWNER_PW + 'x');
      await p.click('form button[type=submit]');
      ok('the two new passwords must match', (await p.textContent('.auth .alert')).includes('ไม่ตรงกัน'));
      await p.fill('input[name=again]', 'short'); await p.fill('input[name=next]', 'short');
      await p.click('form button[type=submit]');
      ok('browser asks for at least 10 characters', await p.evaluate(() => !document.querySelector('input[name=next]').checkValidity()));
      await p.fill('input[name=next]', OWNER_PW); await p.fill('input[name=again]', OWNER_PW);
      await p.click('form button[type=submit]');
      await p.waitForSelector('.top .title b'); await settle(p);
      ok('owner lands on the executive overview of an empty company', (await p.textContent('.top .title b')) === 'ภาพรวมผู้บริหาร' && (await p.textContent('[data-kpi=sales] .v')).includes('฿0'));
      ok('empty overview explains how to set up teams', (await mainText(p)).includes('ยังไม่ได้จัดทีม'));
      for (const h of ['#/dash', '#/approve', '#/teams', '#/me', '#/stock', '#/req/new', '#/account']) {
        await go(p, h);
        ok('empty sheet: ' + h + ' opens without an error', !(await p.locator('#main .alert:not(.hidden)').count()) && (await noSideScroll(p)));
        if (h === '#/req/new') ok('no project yet: requisition form says so', (await p.textContent('select[name=project_id]')).includes('ยังไม่มีโครงการ'));
      }
      await go(p, '#/me');
      ok('owner without an employee record is told how to link it', (await mainText(p)).includes('ยังไม่ผูกกับพนักงาน'));
      await p.screenshot({ path: path.join(SHOTS, 'golive-empty-owner.png'), fullPage: true });
      ownerTok = await p.evaluate(() => localStorage.getItem('ini-token'));
      await ctx.close();
    }

    /* ===== 2. owner sets up the company (in the back office; same API) ===== */
    const emp = b => must(api(ownerTok, 'POST', '/api/admin/employees', Object.assign({ status: 'ใช้งาน' }, b)), 'employee ' + b.name).id;
    const eBoss = emp({ name: 'สมชาย <b>เจ้าของ</b>', duty: 'เจ้าของกิจการ' });
    const eMgr = emp({ name: 'มานพ ผู้จัดการ', duty: 'ผู้จัดการ' });
    const eSales = emp({ name: 'ขายดี ฝ่ายขาย', duty: 'ฝ่ายขาย' });
    const eStock = emp({ name: 'วิชัย คลัง', duty: 'คลังสินค้า' });
    const eHead = emp({ name: 'ช่างใหญ่ หัวหน้า', duty: 'หัวหน้าช่าง', level: 'หัวหน้า', phone: '0812345678' });
    const eTech = emp({ name: 'ช่างน้อย ลูกน้อง', duty: 'ช่างติดตั้ง', level: 'ลูกน้อง', lead_id: eHead });
    must(api(ownerTok, 'PUT', '/api/admin/users/1', { role: 'owner', active: true, employee_id: eBoss }), 'link owner');
    const once = {};
    for (const [u, role, e] of [['manager', 'admin', eMgr], ['sales', 'sales', eSales], ['stock', 'stock', eStock], ['head', 'tech', eHead], ['tech', 'tech', eTech]])
      once[u] = must(api(ownerTok, 'POST', '/api/admin/users', { username: u, role, employee_id: e }), 'user ' + u).password;
    const w1 = must(api(ownerTok, 'POST', '/api/admin/locations', { name: 'คลังหลัก' }), 'loc').id;
    const w2 = must(api(ownerTok, 'POST', '/api/admin/locations', { name: 'รถช่าง 1' }), 'loc2').id;
    const p1 = must(api(ownerTok, 'POST', '/api/admin/products', { name: 'สาย LAN Cat6', unit: 'เมตร', category: 'LAN', reorder_point: 100, cost_ref: 9, price_ref: 18 }), 'product').id;
    const p2 = must(api(ownerTok, 'POST', '/api/admin/products', { name: 'หัว RJ45', unit: 'ตัว', category: 'LAN', reorder_point: 50, cost_ref: 4, price_ref: 10 }), 'product2').id;
    must(api(ownerTok, 'POST', '/api/admin/receipts', { source: 'opening', location_id: w1, lines: [{ product_id: p1, qty: 500, unit_cost: 9 }, { product_id: p2, qty: 30, unit_cost: 4 }] }), 'opening');
    const c1 = must(api(ownerTok, 'POST', '/api/admin/customers', { name: 'โรงแรม <script>window.__xss=1</script>' }), 'customer').id;
    const due = new Date(Date.parse(g.call('bkkDate_') + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
    const pj = must(api(ownerTok, 'POST', '/api/admin/projects', { customer_id: c1, name: 'LAN ชั้น 3 <img src=x onerror="window.__xss=2">', owner_id: eTech, status: 'รอติดตั้ง', due_date: due }), 'project').id;
    const pj2 = must(api(ownerTok, 'POST', '/api/admin/projects', { customer_id: c1, name: 'ห้องประชุม', owner_id: eHead, status: 'สำรวจ' }), 'project2').id;
    const lead = g.call('publicSurvey', { name: 'คุณลูกค้า', phone: '0899999999', area: 'อ.เมือง', services: ['cctv'], consent: true, elapsed: 5000 });
    must(api(ownerTok, 'PUT', '/api/admin/leads/' + lead.id, { assigned_to: eSales }), 'assign lead');
    ok('company set up: 6 people, 2 stores, 2 products, opening stock, 2 jobs, 1 lead', !!(pj && pj2 && lead.ok));

    /* ===== 3. every new person: first sign-in, then every screen they have ===== */
    const PW = {};
    const routesFor = {
      manager: ['#/exec', '#/dash', '#/approve', '#/teams', '#/me', '#/req/new', '#/stock', '#/account'],
      sales: ['#/me', '#/stock', '#/dash', '#/account'],
      stock: ['#/me', '#/req/new', '#/stock', '#/dash', '#/approve', '#/account'],
      head: ['#/me', '#/team', '#/approve', '#/stock', '#/dash', '#/req/new', '#/account'],
      tech: ['#/me', '#/req/new', '#/stock', '#/dash', '#/account']
    };
    const forbidden = { sales: ['#/exec', '#/teams', '#/req/new'], tech: ['#/exec', '#/teams'], stock: ['#/exec'] };
    for (const u of Object.keys(routesFor)) {
      PW[u] = 'Team-' + u.length + '-INI-2569!';
      const { p, ctx } = await firstSignIn(u, u, once[u], PW[u], u === 'manager' ? DESK : PHONE);
      ok(u + ': first sign-in with forced password change', true);
      for (const h of routesFor[u]) {
        await go(p, h);
        const bad = await p.locator('#main .alert:not(.hidden)').count();
        ok(u + ' ' + h + ': opens, no error, no sideways scroll', !bad && (await noSideScroll(p)), bad ? await mainText(p) : '');
      }
      for (const h of forbidden[u] || []) {
        await go(p, '#/account');
        await p.evaluate(x => { location.hash = x; }, h);
        await p.waitForFunction(() => location.hash === '#/me', null, { timeout: 8000 }).catch(() => {});
        ok(u + ' ' + h + ': not allowed → sent to งานของฉัน', (await p.evaluate(() => location.hash)) === '#/me');
        await settle(p);
      }
      const body = await p.innerText('body');
      if (u === 'tech' || u === 'head') {
        ok(u + ': sees no money anywhere', !/฿|ต้นทุน|ราคา|มูลค่า/.test(body), body.match(/.{0,30}(฿|ต้นทุน|ราคา|มูลค่า).{0,30}/));
        const tok = await p.evaluate(() => localStorage.getItem('ini-token'));
        ok(u + ': the app\'s data has no money either', !/cost_ref|price_ref|unit_cost|stock_value|"net"|sales_month/.test(JSON.stringify(api(tok, 'GET', '/api/app/home')) + JSON.stringify(api(tok, 'GET', '/api/admin/lookups'))));
      }
      if (u === 'sales') ok('sales: never sees cost', !/ต้นทุน|มูลค่าสต็อก/.test(body));
      await ctx.close();
    }

    /* ===== 4. the day's work ===== */
    let rq1, rq2;
    { // ลูกน้อง: bad input first, then a good requisition; start the job
      const { p, ctx } = await signIn('tech', 'tech', PW.tech);
      ok('tech: HTML in names is shown as text, never run', (await mainText(p)).includes('<img src=x') && await p.evaluate(() => window.__xss === undefined));
      ok('tech: their head is shown with a call button', (await p.locator('.lead-box a[href^="tel:"]').count()) === 1);
      await go(p, '#/req/new');
      await p.selectOption('select[name=project_id]', pj); await p.selectOption('select[name=location_id]', w1);
      await p.fill('input[name=product]', 'ไม่มีสินค้านี้'); await p.fill('input[name=qty]', '5');
      await p.click('form button[type=submit]');
      ok('requisition: unknown product is caught before sending', (await p.textContent('form .alert')).includes('เลือกสินค้าจากรายการ'));
      await p.fill('input[name=product]', p1); await p.locator('input[name=product]').dispatchEvent('change');
      await p.fill('input[name=qty]', '0');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /ไม่ถูกต้อง/.test(document.querySelector('form .alert').textContent));
      ok('requisition: zero quantity refused by the sheet with a message', true);
      await p.click('button:has-text("เพิ่มรายการ")');
      await p.locator('input[name=product]').nth(1).fill(p1);
      await p.locator('input[name=qty]').nth(0).fill('120'); await p.locator('input[name=qty]').nth(1).fill('3');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /ซ้ำ/.test(document.querySelector('form .alert').textContent));
      ok('requisition: the same product twice is refused', true);
      await p.locator('input[name=product]').nth(1).fill(p2 + ' · หัว RJ45');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /^#\/req\/RQ-/.test(location.hash)); await settle(p);
      rq1 = (await p.evaluate(() => location.hash)).split('/').pop();
      ok('requisition sent: 2 lines, waiting', g.call('getRequisition_', rq1).lines.length === 2 && g.call('getRequisition_', rq1).status === 'รออนุมัติ');
      ok('asking moves no stock', g.call('getProduct_', p1).balance === 500);
      // a second one, cancelled by the asker
      await go(p, '#/req/new');
      await p.selectOption('select[name=project_id]', pj); await p.selectOption('select[name=location_id]', w2);
      await p.fill('input[name=product]', p1); await p.fill('input[name=qty]', '10');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /^#\/req\/RQ-/.test(location.hash)); await settle(p);
      rq2 = (await p.evaluate(() => location.hash)).split('/').pop();
      ok('store with nothing in it: the requisition shows "ไม่พอ"', (await mainText(p)).includes('ไม่พอ'));
      await p.click('button[data-act=cancel]'); await p.fill('dialog textarea', 'สั่งผิดคลัง'); await p.click('dialog button[data-ok]');
      const said = await toast(p);
      ok('asker cancels their own requisition', said.includes('ยกเลิก') && g.call('getRequisition_', rq2).status === 'ยกเลิก', said + ' / ' + g.call('getRequisition_', rq2).status);
      await go(p, '#/me');
      await p.click('a[data-act=progress][data-id="' + pj + '"]'); await p.waitForSelector('#ph-camera', { state: 'attached' }); await settle(p);
      ok('start without a photo: the page asks for a "ก่อนเริ่ม" photo', (await p.textContent('.ph-hint')).includes('ก่อนเริ่ม'));
      await p.click('form button[type=submit]');
      ok('… and will not send', (await p.textContent('form .alert')).includes('ก่อนเริ่ม') && g.call('getProject_', pj).status === 'รอติดตั้ง');
      await attachPhoto(p, 'ก่อน 1'); await attachPhoto(p, 'ก่อน 2');
      await p.click('form .ph-x >> nth=1');
      ok('a photo can be taken out again before sending', (await p.locator('form .ph-grid .ph').count()) === 1);
      await p.fill('#job-note', 'ถึงหน้างาน เริ่มเดินสาย');
      await p.click('form button[type=submit]'); await toast(p); await settle(p);
      ok('tech starts their job with a before photo', g.call('getProject_', pj).status === 'กำลังติดตั้ง' && g.call('rows_', 'photos').filter(x => x.project_id === pj && x.kind === 'ก่อนเริ่ม').length === 1);
      ok('stored as JPEG in the job\'s own Drive folder, with a small preview beside it', (() => { const r = g.call('rows_', 'photos')[0];
        const f = g.eval(`DriveApp.getFileById(${JSON.stringify(r.file_id)})`), t = g.eval(`DriveApp.getFileById(${JSON.stringify(r.thumb_id)})`);
        return /^P-\d+ ก่อนเริ่ม .*\.jpg$/.test(f.getName()) && t.getBlob().getBytes().length < f.getBlob().getBytes().length; })());
      await p.click('.ba .ph'); await p.waitForSelector('dialog .ph-full img');
      ok('tapping a photo opens it full size', true);
      await p.click('dialog button:has-text("ปิด")');
      await go(p, '#/me');
      ok('tech has no button on a job that is not theirs', (await p.locator('a[data-act=progress][data-id="' + pj2 + '"]').count()) === 0);
      // connection lost while sending
      await go(p, '#/req/new');
      await p.selectOption('select[name=project_id]', pj); await p.fill('input[name=product]', p2); await p.fill('input[name=qty]', '1');
      net.down = true;
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /เชื่อมต่อไม่ได้/.test(document.querySelector('form .alert').textContent));
      net.down = false;
      ok('connection lost: clear message, form kept, button usable again', (await p.inputValue('input[name=qty]')) === '1' && await p.isEnabled('form button[type=submit]'));
      await go(p, '#/req/RQ-0000-9999');
      ok('unknown document: error with a retry button', (await p.locator('#main .alert').count()) === 1 && (await p.locator('#main button:has-text("ลองใหม่")').count()) === 1);
      await ctx.close();
    }
    { // หัวหน้า: reject needs a reason; approve; manager cannot approve their own
      const { p, ctx } = await signIn('head', 'head', PW.head);
      await go(p, '#/approve');
      await p.click('button[data-act=reject][data-id="' + rq1 + '"]'); await p.click('dialog button[data-ok]');
      ok('reject without a reason is stopped in the box', (await p.textContent('dialog .alert')).includes('เหตุผล'));
      await p.click('dialog button:has-text("ยกเลิก")');
      ok('nothing changed', g.call('getRequisition_', rq1).status === 'รออนุมัติ');
      await p.click('button[data-act=approve][data-id="' + rq1 + '"]');
      ok('head approves their ลูกน้อง', (await toast(p)).includes('อนุมัติ') && g.call('getRequisition_', rq1).status === 'อนุมัติ');
      await go(p, '#/team');
      ok('team page: both people and the job', (await mainText(p)).includes('ช่างน้อย') && (await mainText(p)).includes('ห้องประชุม'));
      await ctx.close();
    }
    let rqM;
    {
      const { p, ctx } = await signIn('manager', 'manager', PW.manager, DESK);
      await go(p, '#/req/new');
      await p.selectOption('select[name=project_id]', pj2); await p.selectOption('select[name=location_id]', w1); await p.fill('input[name=product]', p2); await p.fill('input[name=qty]', '40');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /^#\/req\/RQ-/.test(location.hash)); await settle(p);
      rqM = (await p.evaluate(() => location.hash)).split('/').pop();
      ok('manager: no approve button on their own requisition', (await p.locator('#main button:has-text("อนุมัติ")').count()) === 0);
      await go(p, '#/approve');
      ok('manager: own requisition listed under "รอผู้อนุมัติคนอื่น"', (await mainText(p)).includes('รอผู้อนุมัติคนอื่น'));
      await ctx.close();
    }
    { // owner approves the manager's requisition (40 > 30 in stock)
      const { p, ctx } = await signIn('owner', 'owner', OWNER_PW, DESK);
      await go(p, '#/approve');
      await p.click('button[data-act=approve][data-id="' + rqM + '"]'); await toast(p);
      ok('owner approves the manager', g.call('getRequisition_', rqM).status === 'อนุมัติ');
      ok('HTML in names stays text for the owner too', await p.evaluate(() => window.__xss === undefined));
      await ctx.close();
    }
    { // คลัง: not enough stock is refused; the good one is issued
      const { p, ctx } = await signIn('stock', 'stock', PW.stock);
      await go(p, '#/dash');
      ok('stock keeper sees both waiting to be issued', (await mainText(p)).includes(rq1) && (await mainText(p)).includes(rqM));
      await go(p, '#/req/' + rqM);
      await p.click('button[data-act=issue]'); await p.click('dialog button[data-ok]');
      ok('not enough stock: refused with the shortfall, nothing moves', (await toast(p)).includes('ไม่พอ') && g.call('getProduct_', p2).balance === 30);
      await go(p, '#/req/' + rq1);
      await p.click('button[data-act=issue]'); await p.click('dialog button[data-ok]'); const issuedSaid = await toast(p);
      ok('issued: stock goes down by exactly what was asked', g.call('getProduct_', p1).balance === 380 && g.call('getProduct_', p2).balance === 27,
        g.call('getProduct_', p1).balance + ' / ' + g.call('getProduct_', p2).balance + ' / ' + issuedSaid);
      ok('the sheet tab รับเบิก has the two เบิกออก rows', g.call('rows_', 'movements').filter(m => m.doc_no === rq1 && m.type === 'เบิกออก').length === 2);
      await go(p, '#/stock');
      ok('stock page shows the new balance right after issuing', (await mainText(p)).includes('380'));
      await ctx.close();
    }
    { // ฝ่ายขาย: move the lead on
      const { p, ctx } = await signIn('sales', 'sales', PW.sales);
      await p.click('#main button:has-text("ติดต่อแล้ว")'); await toast(p);
      ok('sales moves their lead to ติดต่อแล้ว', g.call('listLeads_', '').find(l => l.id === lead.id).status === 'ติดต่อแล้ว');
      await ctx.close();
    }
    { // ลูกน้อง hands over the job; then the session is ended elsewhere
      const { p, ctx } = await signIn('tech', 'tech', PW.tech);
      await p.click('a[data-act=progress][data-id="' + pj + '"]'); await p.waitForSelector('#ph-camera', { state: 'attached' }); await settle(p);
      ok('hand-over chooses "หลังเสร็จ" photos', (await p.getAttribute('.seg [data-kind="หลังเสร็จ"]', 'aria-checked')) === 'true');
      await p.click('form button[type=submit]');
      ok('no hand-over without an after photo', (await p.textContent('form .alert')).includes('หลังเสร็จ') && g.call('getProject_', pj).status === 'กำลังติดตั้ง');
      await attachPhoto(p, 'หลังเสร็จ');
      await p.click('form button[type=submit]'); await toast(p); await settle(p);
      ok('tech hands over: ส่งมอบ, with the after photo', g.call('getProject_', pj).status === 'ส่งมอบ' && g.call('rows_', 'photos').some(x => x.project_id === pj && x.kind === 'หลังเสร็จ'));
      ok('before / after shown side by side', (await p.locator('.ba .ph img').count()) === 2);
      await go(p, '#/me');
      ok('handed-over job leaves the list', (await p.locator('a[data-act=progress][data-id="' + pj + '"]').count()) === 0);
      must(api(ownerTok, 'POST', '/api/admin/users/' + g.call('find_', 'users', 'username', 'tech').id + '/reset'), 'owner resets tech');
      await p.click('.top button[aria-label="โหลดข้อมูลใหม่"]');
      await p.waitForSelector('input[name=username]');
      ok('password reset by the owner: the open app goes back to sign-in', (await p.textContent('.auth .alert')).includes('เข้าสู่ระบบอีกครั้ง'));
      await ctx.close();
    }
    { // ระบบแจ้งงาน: head hears about the new requisition, tech posts a job update, owner reads it; e-mail switch; link from an e-mail
      const { p: hp, ctx: hc } = await signIn('head2', 'head', PW.head);
      const badge = Number(await hp.textContent('#bell .badge'));
      ok('head: bell shows unread notices', badge >= 1, String(badge));
      await go(hp, '#/inbox');
      ok('head: inbox has "รอคุณอนุมัติ" for the ลูกน้อง requisition', (await mainText(hp)).includes(rq1 + ' รอคุณอนุมัติ'));
      await hp.click('button.notice[data-id] >> nth=-1'); await hp.waitForFunction(() => /^#\/(req|job|approve|me|dash)/.test(location.hash)); await settle(hp);
      ok('head: tapping a notice opens what it is about and marks it read', (await hp.textContent('#bell')).trim() === '' || Number(await hp.textContent('#bell .badge')) < badge);
      await go(hp, '#/inbox');
      if (await hp.locator('button[data-act=read-all]').count()) { await hp.click('button[data-act=read-all]'); await settle(hp); }
      ok('head: read all clears the bell', (await hp.locator('#bell .badge').count()) === 0);
      await hc.close();

      const again = must(api(ownerTok, 'POST', '/api/admin/users/' + g.call('find_', 'users', 'username', 'tech').id + '/reset'), 'reset tech').password; // reset earlier → new one-time password
      const { p, ctx } = await firstSignIn('tech-update', 'tech', again, PW.tech + 'b');
      await go(p, '#/job/' + pj2);
      ok('tech: someone else\'s job is not shown', (await p.locator('#main .alert').count()) === 1);
      must(api(ownerTok, 'PUT', '/api/admin/projects/' + pj2, Object.assign(g.call('getProject_', pj2), { owner_id: eTech, status: 'รอติดตั้ง' })), 'assign pj2 to tech');
      await go(p, '#/inbox');
      ok('tech: told about the job given to them', (await mainText(p)).includes('งานใหม่ถึงคุณ: ห้องประชุม'));
      await go(p, '#/me');
      await p.click('a[data-act=update][data-id="' + pj2 + '"]'); await p.waitForSelector('#job-note'); await settle(p);
      await p.click('form button[type=submit]');
      ok('job update: empty update is stopped', (await p.textContent('form .alert')).includes('พิมพ์ความคืบหน้า'));
      await p.fill('#job-note', 'ถึงหน้างานแล้ว ห้องประชุมยังไม่ว่าง <b>รอ</b> 1 ชม.'); await p.check('#job-step'); await attachPhoto(p, 'ห้องประชุม');
      await p.click('form button[type=submit]'); await toast(p); await settle(p);
      ok('job update saved with the status step', g.call('getProject_', pj2).status === 'กำลังติดตั้ง' && g.call('rows_', 'updates').some(u => u.project_id === pj2 && u.note.includes('รอ</b>')));
      ok('job page shows the update in the timeline, as text', (await mainText(p)).includes('<b>รอ</b>'));
      await go(p, '#/me');
      ok('my work shows the last update under the job', /อัปเดต (เมื่อสักครู่|\d+ (นาที|ชม\.)ก่อน) · ช่างน้อย/.test(await mainText(p)), (await mainText(p)).slice(0, 400));
      await ctx.close();

      const { p: op, ctx: oc } = await signIn('owner-feed', 'owner', OWNER_PW, DESK);
      ok('owner: feed "อัปเดตงานล่าสุด" has the update', (await mainText(op)).includes('ถึงหน้างานแล้ว'));
      await go(op, '#/inbox');
      ok('owner: inbox has "เริ่มติดตั้ง: ห้องประชุม"', (await mainText(op)).includes('เริ่มติดตั้ง: ห้องประชุม'));
      await go(op, '#/account');
      await op.click('button[data-act=mail-toggle]'); await toast(op); await settle(op);
      ok('owner switches e-mail off and on from the app', g.call('settings_').notify_email === '0');
      await op.click('button[data-act=mail-toggle]'); await toast(op);
      ok('… back on', g.call('settings_').notify_email === '1');
      await settle(op); await op.click('button[data-act=photo-toggle]'); await toast(op);
      ok('owner can make before/after photos optional', g.call('settings_').job_photos === '0');
      await settle(op); await op.click('button[data-act=photo-toggle]'); await toast(op);
      ok('… and required again', g.call('settings_').job_photos === '1');
      await oc.close();

      // a link in an e-mail: …?page=admin#/job/P-… opens the job after sign-in (Apps Script passes the hash through getLocation)
      const ctx2 = await browser.newContext(DESK);
      await ctx2.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort());
      await ctx2.exposeFunction('__gas', (fn, args) => g.call(fn, ...args));
      await ctx2.addInitScript(BRIDGE);
      await ctx2.addInitScript(h => { window.google.script.url = { getLocation: cb => setTimeout(() => cb({ parameter: { page: 'admin' }, hash: h }), 10) }; }, 'job/' + pj2);
      const p2 = await ctx2.newPage(); p2.on('pageerror', e => errors.push('deeplink: ' + e.message));
      await p2.goto(BASE + '/admin'); await login(p2, 'owner', OWNER_PW);
      await p2.waitForFunction(id => location.hash === '#/job/' + id, pj2); await settle(p2);
      ok('e-mail link opens the job straight away', (await p2.textContent('.top .title b')) === 'ห้องประชุม');
      await ctx2.close();
    }
    { // งานประจำวัน: the head gives today's quests from a job description; the ลูกน้อง ticks them off
      const { p: hp, ctx: hc } = await signIn('head-quests', 'head', PW.head);
      ok('head: งานประจำวัน is in the bottom menu', (await hp.locator('.tabbar a[href="#/tasks"]').count()) === 1);
      await go(hp, '#/tasks');
      ok('head: board lists the head and their ลูกน้อง', (await mainText(hp)).includes('ช่างใหญ่ หัวหน้า (ฉัน)') && (await mainText(hp)).includes('ช่างน้อย ลูกน้อง'));
      await hp.click('form button[type=submit]');
      ok('quest form: a title is needed', (await hp.textContent('form .alert')).includes('ชื่องาน'));
      await hp.fill('#task-title', 'เช็กของบนรถช่างก่อนออกงาน');
      await hp.fill('#task-detail', '1. นับหัว RJ45 และสาย LAN\n2. ถ่ายรูปชั้นวางของ <b>ส่ง</b>');
      await hp.click('form button[type=submit]');
      ok('quest form: someone must be chosen', (await hp.textContent('form .alert')).includes('อย่างน้อย 1 คน'));
      await hp.click('button[data-act=all]'); await hp.click('[data-prio="ด่วน"]'); await hp.check('#task-keep');
      await hp.click('form button[type=submit]'); await toast(hp); await settle(hp);
      ok('quest given to the ลูกน้อง (not the head), urgent, kept as a job description', g.call('rows_', 'tasks').filter(t => t.title === 'เช็กของบนรถช่างก่อนออกงาน').map(t => t.employee_id + t.priority).join() === eTech + 'ด่วน' && g.call('rows_', 'taskTemplates').length === 1);
      await hp.click('[data-template]'); 
      ok('a job description chip fills the form', (await hp.inputValue('#task-title')) === 'เช็กของบนรถช่างก่อนออกงาน');
      await hp.fill('#task-title', 'ส่งรูปหน้างานก่อนเที่ยง'); await hp.fill('#task-detail', '');
      await hp.locator('.people input').nth(1).check(); await hp.check('#task-photo');
      await hp.click('form button[type=submit]'); await toast(hp); await settle(hp);
      await hc.close();

      const { p, ctx } = await signIn('tech-quests', 'tech', PW.tech + 'b');
      ok('ลูกน้อง: "เควสวันนี้" comes right under the greeting, urgent first, 0/2', (await p.textContent('#main .card .card-h h3')) === 'เควสวันนี้' && (await p.evaluate(() => { const c = document.querySelector('#main .card'), q = document.querySelector('#main .quick'); return !!(c.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_FOLLOWING); })) && (await p.textContent('.qhead .qn')) === 'สำเร็จ 0/2'
        && (await p.locator('.quest .qt').first().innerText()).includes('เช็กของบนรถช่าง'));
      ok('the job description is shown as text', (await mainText(p)).includes('ถ่ายรูปชั้นวางของ <b>ส่ง</b>'));
      const first = g.call('rows_', 'tasks').find(t => t.title === 'เช็กของบนรถช่างก่อนออกงาน').id;
      await p.click('button[data-act=task-start][data-id="' + first + '"]'); await toast(p); await settle(p);
      ok('start → กำลังทำ', g.call('find_', 'tasks', 'id', first).status === 'กำลังทำ');
      await p.click('button[data-act=task-done][data-id="' + first + '"]'); await p.fill('dialog textarea', 'ครบตามใบเบิก'); await p.click('dialog button[data-ok]');
      await toast(p); await settle(p);
      ok('done with a note → 1/2', g.call('find_', 'tasks', 'id', first).status === 'เสร็จ' && (await p.textContent('.qhead .qn')) === 'สำเร็จ 1/2');
      const second0 = g.call('rows_', 'tasks').find(t => t.title === 'ส่งรูปหน้างานก่อนเที่ยง').id;
      ok('the quest that needs a photo says so', (await p.locator('[data-task="' + second0 + '"] .pill', { hasText: 'ต้องแนบรูป' }).count()) === 1);
      await p.click('button[data-act=task-done][data-id="' + second0 + '"]'); await p.click('dialog button[data-ok]');
      ok('done without the required photo is stopped in the box', (await p.textContent('dialog .alert')).includes('แนบรูป') && g.call('find_', 'tasks', 'id', second0).status === 'รอทำ');
      await p.setInputFiles('#quest-camera', await photoFile(p, 'งานเสร็จ')); await p.waitForSelector('dialog .ph-grid .ph img');
      await p.fill('dialog textarea', 'ส่งรูปแล้ว'); await p.click('dialog button[data-ok]'); await toast(p); await settle(p);
      ok('done with a photo → 2/2, photo kept with the quest', g.call('find_', 'tasks', 'id', second0).status === 'เสร็จ' && (await p.textContent('.qhead .qn')) === 'ครบทุกงาน ✓'
        && g.call('rows_', 'photos').filter(x => x.kind === 'เควส' && x.update_id === second0).length === 1);
      await p.click('button[data-act=task-photos][data-id="' + second0 + '"]'); await p.waitForSelector('dialog .ph img');
      ok('the person can look at the photo they sent', true);
      await p.click('dialog button:has-text("ปิด")');
      await ctx.close();

      const { p: hp2, ctx: hc2 } = await signIn('head-quests2', 'head', PW.head);
      ok('head is told the quest is done, with the note and what is left', /งานเสร็จแล้ว: เช็กของบนรถช่าง/.test(JSON.stringify(api(await hp2.evaluate(() => localStorage.getItem('ini-token')), 'GET', '/api/app/notices').data)));
      await go(hp2, '#/tasks');
      ok('head board shows ✓✓ and 2/2 for the ลูกน้อง', (await mainText(hp2)).includes('สำเร็จ 2/2') && (await hp2.locator('.quest.done').count()) === 2);
      const second = g.call('rows_', 'tasks').find(t => t.title === 'ส่งรูปหน้างานก่อนเที่ยง').id;
      await hp2.click('button[data-act=task-photos][data-id="' + second + '"]'); await hp2.waitForSelector('dialog .ph img');
      await hp2.click('dialog .ph'); await hp2.waitForSelector('dialog .ph-full img');
      ok('head opens the photo the ลูกน้อง sent, full size', true);
      await hp2.click('dialog.ph-dialog button:has-text("ปิด")'); await hp2.click('dialog button:has-text("ปิด")');
      await hp2.fill('#task-title', 'งานที่จะยกเลิก'); await hp2.locator('.people input').nth(1).check();
      await hp2.click('form button[type=submit]'); await toast(hp2); await settle(hp2);
      const third = g.call('rows_', 'tasks').find(t => t.title === 'งานที่จะยกเลิก').id;
      await hp2.click('button[data-act=task-cancel][data-id="' + third + '"]'); await hp2.click('dialog button[data-ok]'); await toast(hp2);
      ok('head cancels a quest', g.call('find_', 'tasks', 'id', third).status === 'ยกเลิก');
      await hp2.screenshot({ path: path.join(SHOTS, 'golive-quests-head.png'), fullPage: true });
      ok('quest page: no sideways scroll on a phone', await noSideScroll(hp2));
      await hp2.evaluate(() => { location.hash = '#/photos'; }); await hp2.waitForFunction(() => location.hash === '#/me', null, { timeout: 8000 }).catch(() => {});
      ok('a head cannot open the every-team photo page (sent to งานของฉัน)', (await hp2.evaluate(() => location.hash)) === '#/me');
      await hc2.close();

      // ผู้บริหาร: รูปเควสทุกทีม
      const { p: ep, ctx: ec } = await signIn('owner-photos', 'owner', OWNER_PW);
      ok('executive overview: "รูปเควสวันนี้" counts the team\'s photo', (await mainText(ep)).includes('รูปเควสวันนี้') && (await mainText(ep)).includes('ทีมช่างใหญ่ หัวหน้า'));
      await ep.click('a[data-act=photo-wall]'); await ep.waitForFunction(() => location.hash === '#/photos'); await settle(ep);
      ok('every-team page: the quest, the person, the team, the photo', (await mainText(ep)).includes('ส่งรูปหน้างานก่อนเที่ยง') && (await mainText(ep)).includes('ช่างน้อย ลูกน้อง · ทีมช่างใหญ่ หัวหน้า')
        && (await ep.locator('.wall .ph img').count()) === 1);
      await ep.click('.chips [data-team="' + eHead + '"]'); await ep.waitForFunction(h => location.hash.endsWith(h), '/' + eHead); await settle(ep);
      ok('team filter keeps the team\'s photo', (await ep.locator('.wall .ph img').count()) === 1 && (await ep.getAttribute('.chips [data-team="' + eHead + '"]', 'class')).includes('on'));
      await ep.click('[data-range="7d"]'); await settle(ep);
      ok('7-day view', (await ep.evaluate(() => location.hash)).includes('/7d/'));
      await ep.click('.wall .ph'); await ep.waitForSelector('dialog .ph-full img');
      ok('executive opens any team\'s quest photo full size', true);
      await ep.click('dialog button:has-text("ปิด")');
      await ep.screenshot({ path: path.join(SHOTS, 'golive-photo-wall.png'), fullPage: true });
      ok('photo page: no sideways scroll on a phone', await noSideScroll(ep));
      await ec.close();
    }
    { // executive sees the day
      const { p, ctx } = await signIn('owner', 'owner', OWNER_PW, DESK);
      ok('overview: one job handed over, one open', (await p.textContent('[data-kpi=jobs] .v')) === '1');
      await go(p, '#/team/' + eHead);
      ok('executive opens the team', (await p.textContent('.top .title b')).includes('ช่างใหญ่'));
      await p.screenshot({ path: path.join(SHOTS, 'golive-owner-team.png'), fullPage: true });
      await go(p, '#/account');
      await p.click('button[data-act=logout]'); await p.waitForSelector('input[name=username]');
      ok('logout: token removed from the device', await p.evaluate(() => localStorage.getItem('ini-token') === null));
      await ctx.close();
    }
    { // ความเร็ว: opening again on the same phone shows the last screen at once, then the fresh data
      const { p, ctx } = await signIn('fast', 'stock', PW.stock);
      ok('the home data is kept on the device after sign-in', await p.evaluate(() => !!localStorage.getItem('ini-home')));
      const ownerNow = must(api('', 'POST', '/api/auth/login', { username: 'owner', password: OWNER_PW }), 'owner').token;
      must(api(ownerNow, 'POST', '/api/admin/receipts', { source: 'purchase', location_id: w1, lines: [{ product_id: p2, qty: 5, unit_cost: 4 }] }), 'stock arrives meanwhile');
      net.delay = 3000;
      const t0 = Date.now();
      await p.reload();
      await p.waitForSelector('.top .title b', { timeout: 2500 });
      ok('reopened: the screen is there before the server answers (< 2.5 s while every call takes 3 s)', Date.now() - t0 < 2500, (Date.now() - t0) + ' ms');
      ok('… with the refresh button turning while the fresh copy loads', (await p.locator('.top button.spinning').count()) === 1);
      await p.waitForFunction(() => !document.querySelector('.top button.spinning'), null, { timeout: 15000 });
      net.delay = 0;
      ok('… and then the fresh data replaces it', (await p.locator('.top button.spinning').count()) === 0);
      await go(p, '#/req/new');
      net.delay = 2000;
      await p.reload();
      await p.waitForSelector('input[name=qty]', { timeout: 15000 });
      await p.fill('input[name=qty]', '7');
      ok('the fresh copy is still loading while the person types', (await p.locator('.top button.spinning').count()) === 1);
      await p.waitForFunction(() => !document.querySelector('.top button.spinning'), null, { timeout: 15000 });
      net.delay = 0;
      ok('a form being filled is never redrawn under the person', (await p.inputValue('input[name=qty]')) === '7');
      await go(p, '#/account'); await p.click('button[data-act=logout]'); await p.waitForSelector('input[name=username]');
      ok('sign-out removes the copy from the device', await p.evaluate(() => localStorage.getItem('ini-home') === null));
      await ctx.close();
    }
    { // a saved copy never outlives the sign-in: password reset elsewhere → back to sign-in after the quiet check
      const { p, ctx } = await signIn('fast2', 'sales', PW.sales);
      const salesId = g.call('find_', 'users', 'username', 'sales').id;
      const ownerTok2 = must(api('', 'POST', '/api/auth/login', { username: 'owner', password: OWNER_PW }), 'owner').token;
      PW.sales = must(api(ownerTok2, 'POST', '/api/admin/users/' + salesId + '/reset'), 'reset sales').password;
      await p.reload();
      await p.waitForSelector('input[name=username]', { timeout: 15000 });
      ok('reopened after a reset: the saved screen gives way to sign-in, and the copy is gone', await p.evaluate(() => localStorage.getItem('ini-home') === null));
      await ctx.close();
    }
    { // lockout after 5 wrong passwords
      const { p, ctx } = await open('lock');
      for (let i = 0; i < 5; i++) { await login(p, 'sales', 'wrong-' + i); await p.waitForFunction(() => !document.querySelector('.auth button[type=submit]').disabled); }
      await login(p, 'sales', PW.sales);
      await p.waitForFunction(() => /15 นาที/.test(document.querySelector('.auth .alert').textContent));
      ok('5 wrong passwords lock the account for 15 minutes, even with the right one', true);
      await ctx.close();
    }
    { // a saved session that the server no longer knows
      const { p, ctx } = await open('stale');
      await ctx.addInitScript(() => localStorage.setItem('ini-token', 'not.a-real-token'));
      await p.reload(); await p.waitForSelector('input[name=username]');
      ok('stale saved session: sign-in shown, no error page', await p.evaluate(() => localStorage.getItem('ini-token') === null));
      await ctx.close();
    }
    ok('audit log has the day: approvals, issue, cancel, job updates', ['อนุมัติใบเบิก', 'จ่ายของตามใบเบิก', 'ยกเลิกใบเบิก', 'อัปเดตงาน (แอป)'].every(a => g.call('rows_', 'audit').some(r => r.action === a)));
    ok('no errors in any page', errors.length === 0, errors.join(' | '));
    console.log('\n' + passed + ' go-live checks passed');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); console.error('page errors:', errors.join(' | ')); process.exit(1); });
