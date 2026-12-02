// The new web app (src/App.html) in a real browser, google.script.run wired to the Apps Script code on the demo sheet.
// Executive → central dashboard → staff (ลูกน้อง asks, หัวหน้า approves, คลัง issues). Run: node test/app.e2e.js (shots: test/shots/app-*)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const assert = require('assert/strict');
const { chromium, devices } = require('playwright');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');

const SRC = path.join(__dirname, '..', 'src'), SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
let passed = 0;
const errors = [];
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + extra : '')); passed++; console.log('PASS', name); };

const g = createFakeGas({ quiet: true });
seedDemo(g);
const server = http.createServer((req, res) => {
  if (req.url.split('?')[0] !== '/admin') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(SRC, 'App.html')));
});
const BRIDGE = `window.google = { script: { run: (function mk(ok, bad) { return new Proxy({}, { get(_, k) {
  if (k === 'withSuccessHandler') return f => mk(f, bad);
  if (k === 'withFailureHandler') return f => mk(ok, f);
  return (...args) => { window.__gas(k, JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => bad && bad(e)); };
} }); })() } };`;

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
  const desk = { viewport: { width: 1360, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };
  async function signIn(user, opts, q) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, ...(opts || {}) });
    await ctx.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort());
    await ctx.exposeFunction('__gas', (fn, args) => { if (fn !== 'api') throw new Error('not callable: ' + fn); return g.call(fn, ...args); });
    await ctx.addInitScript(BRIDGE);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(user + ': ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|net::/.test(m.text())) errors.push(user + ': ' + m.text()); });
    await p.goto(BASE + '/admin' + (q || ''));
    await p.fill('input[name=username]', user); await p.fill('input[name=password]', DEMO_PASSWORD);
    await p.click('button[type=submit]');
    await p.waitForSelector('.top .title b');
    await settle(p);
    return { p, ctx };
  }
  const settle = p => p.waitForFunction(() => !document.querySelector('#main .loading')).then(() => p.waitForTimeout(150));
  const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h, hash); await settle(p); };
  const shot = (p, name) => p.screenshot({ path: path.join(SHOTS, 'app-' + name + '.png'), fullPage: true });
  try {
    /* executive (desktop): lands on the overview */
    {
      const { p, ctx } = await signIn('owner', desk);
      ok('executive lands on ภาพรวมผู้บริหาร', (await p.evaluate(() => location.hash)) === '#/exec' && (await p.textContent('.top .title b')) === 'ภาพรวมผู้บริหาร');
      ok('sales KPI in baht', /฿/.test(await p.textContent('[data-kpi=sales] .v')));
      ok('6-month chart drawn', (await p.locator('.chart svg path').count()) >= 1);
      await p.locator('.chart rect[tabindex]').last().hover();
      ok('chart hover shows the value', /฿/.test(await p.textContent('.chart .tip')));
      ok('overdue job listed', (await p.textContent('#main')).includes('ช้า 2 วัน'));
      ok('team table links to the team', (await p.locator('a[href="#/team/E-0005"]').count()) === 1);
      await shot(p, 'exec-desktop');
      await p.click('a[href="#/team/E-0005"]'); await settle(p);
      ok('executive opens a team', (await p.textContent('.top .title b')).includes('ช่างต้น'));
      await go(p, '#/dash');
      ok('central dashboard shows company-wide cards', (await p.locator('[data-kpi=leads_new]').count()) === 1 && (await p.locator('[data-kpi=stock_value]').count()) === 1);
      await shot(p, 'dash-desktop');
      await go(p, '#/account');
      ok('account links to the full back office', (await p.locator('a[href*="page=backoffice"]').count()) === 1 || (await p.textContent('#main')).includes('page=backoffice'));
      await ctx.close();
    }
    /* ลูกน้อง (phone): my work → ask for stock → start the job */
    let reqId;
    {
      const { p, ctx } = await signIn('tech2', {}, '?page=staff');
      ok('staff lands on งานของฉัน', (await p.evaluate(() => location.hash)) === '#/me');
      ok('my หัวหน้า shown', (await p.textContent('.lead-box')).includes('ช่างต้น'));
      ok('no money for a technician', !/฿|ต้นทุน/.test(await p.innerText('body')));
      await shot(p, 'me-phone');
      await go(p, '#/req/new');
      await p.selectOption('select[name=project_id]', 'P-0001');
      await p.fill('input[name=product]', 'LAN-0001'); await p.locator('input[name=product]').dispatchEvent('change');
      ok('stock at the chosen place shown while typing', /มีที่ W-01/.test(await p.textContent('.line-ed .hint')));
      await p.fill('input[name=qty]', '25');
      await shot(p, 'req-new-phone');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /^#\/req\/RQ-/.test(location.hash) || (document.querySelector('form .alert') && !document.querySelector('form .alert').classList.contains('hidden')));
      const formErr = await p.evaluate(() => document.querySelector('form .alert') && document.querySelector('form .alert').textContent);
      assert.ok(/^#\/req\/RQ-/.test(await p.evaluate(() => location.hash)), 'form error: ' + formErr); await settle(p);
      reqId = (await p.evaluate(() => location.hash)).split('/').pop();
      ok('requisition saved in the sheet', g.call('getRequisition_', reqId).lines[0].qty === 25, reqId);
      await go(p, '#/me');
      await p.click('a[data-act=progress][data-id="P-0001"]'); await p.waitForSelector('#ph-camera', { state: 'attached' }); await settle(p);
      ok('start opens the job page with the step ticked and "ก่อนเริ่ม" chosen', await p.isChecked('#job-step') && (await p.getAttribute('.seg [data-kind="ก่อนเริ่ม"]', 'aria-checked')) === 'true');
      await attachPhoto(p, 'ก่อนเริ่ม');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => document.querySelector('.toast')); await settle(p);
      ok('the before photo is in Drive and on the job', g.call('rows_', 'photos').some(x => x.project_id === 'P-0001' && x.kind === 'ก่อนเริ่ม') && (await p.locator('.ba .ph img').count()) === 1);
      ok('job moved to กำลังติดตั้ง', g.call('getProject_', 'P-0001').status === 'กำลังติดตั้ง');
      await ctx.close();
    }
    /* หัวหน้า: approves their ลูกทีม */
    {
      const { p, ctx } = await signIn('tech');
      ok('head sees a badge on อนุมัติ', Number(await p.textContent('.tabbar a[href="#/approve"] .dot')) >= 1);
      await go(p, '#/approve');
      await shot(p, 'approve-phone');
      await p.click('button[data-act=approve][data-id="' + reqId + '"]');
      await p.waitForFunction(() => document.querySelector('.toast')); await settle(p);
      ok('approved by the head', g.call('getRequisition_', reqId).status === 'อนุมัติ');
      await go(p, '#/team');
      ok('team page lists both people', (await p.textContent('#main')).includes('ช่างเอก'));
      await ctx.close();
    }
    /* คลัง: issues → stock moves */
    {
      const before = g.call('getProduct_', 'LAN-0001').balance;
      const { p, ctx } = await signIn('stock');
      await go(p, '#/req/' + reqId);
      await p.click('button[data-act=issue]'); await p.click('dialog button[data-ok]');
      await p.waitForFunction(() => document.querySelector('.toast'));
      const said = await p.textContent('.toast'); await settle(p);
      const after = g.call('getProduct_', 'LAN-0001').balance;
      ok('issued: stock goes down by 25', after === before - 25, before + ' → ' + after + ' · ' + g.call('getRequisition_', reqId).status + ' · ' + said);
      await go(p, '#/stock');
      await p.fill('.search input', 'Cat6');
      ok('stock search', (await p.locator('#main .list li').count()) >= 1);
      await go(p, '#/account');
      await p.click('button[data-act=logout]');
      await p.waitForSelector('input[name=username]');
      ok('logout returns to sign-in', true);
      await ctx.close();
    }
    /* dark mode, phone */
    {
      const { p, ctx } = await signIn('manager', { colorScheme: 'dark' });
      await shot(p, 'exec-phone-dark');
      const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
      ok('dark mode follows the phone', bg === 'rgb(15, 18, 24)', bg);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      ok('no sideways scroll on a phone', wide);
      await ctx.close();
    }
    ok('no errors in the page', errors.length === 0, errors.join(' | '));
    console.log('\n' + passed + ' passed');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); console.error('page errors:', errors.join(' | ')); process.exit(1); });
