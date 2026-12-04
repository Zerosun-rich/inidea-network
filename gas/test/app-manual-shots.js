// Screenshots for the team web-app manual (docs/manual-app): the real App.html with google.script.run wired to the
// Apps Script code on a fake company sheet (sample data only). Run: node test/app-manual-shots.js ../docs/manual-app/shots
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');

const OUT = path.resolve(process.argv[2] || path.join(__dirname, 'shots', 'manual-app'));
fs.mkdirSync(OUT, { recursive: true });
const g = createFakeGas({ quiet: true });
seedDemo(g);
const server = http.createServer((req, res) => {
  if (req.url.split('?')[0] !== '/admin') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(path.join(__dirname, '..', 'src', 'App.html')));
});
const BRIDGE = `window.google = { script: { run: (function mk(ok, bad) { return new Proxy({}, { get(_, k) {
  if (k === 'withSuccessHandler') return f => mk(f, bad);
  if (k === 'withFailureHandler') return f => mk(ok, f);
  return (...args) => { window.__gas(k, JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => bad && bad(e)); };
} }); })() } };`;
const PHONE = { ...devices['iPhone 13'], deviceScaleFactor: 2, colorScheme: 'light' };
const DESK = { viewport: { width: 1280, height: 820 }, deviceScaleFactor: 1, colorScheme: 'light' };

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
  const settle = p => p.waitForFunction(() => !document.querySelector('#main .loading')).then(() => p.waitForTimeout(250));
  const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h, hash); await settle(p); };
  const snap = async (p, name, full) => { await p.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 82, fullPage: !!full }); console.log('shot', name); };
  async function open(opts, q) {
    const ctx = await browser.newContext(opts);
    await ctx.route('**/*', r => r.request().url().startsWith(BASE) ? r.continue() : r.abort());
    await ctx.exposeFunction('__gas', (fn, args) => { if (fn !== 'api') throw new Error('not callable'); return g.call(fn, ...args); });
    await ctx.addInitScript(BRIDGE);
    await ctx.clock.setFixedTime(new Date(g.eval('Date.now()') + 5 * 60000)); // the page's clock = the fake sheet's clock
    const p = await ctx.newPage();
    await p.goto(BASE + '/admin' + (q || ''));
    await p.waitForSelector('input[name=username]');
    return { p, ctx };
  }
  async function signIn(user, opts, q) {
    const s = await open(opts, q);
    await s.p.fill('input[name=username]', user); await s.p.fill('input[name=password]', DEMO_PASSWORD);
    await s.p.click('button[type=submit]'); await s.p.waitForSelector('.top .title b'); await settle(s.p);
    return s;
  }
  try {
    { const { p, ctx } = await open(PHONE); await p.fill('input[name=username]', 'tech2'); await snap(p, 'login'); await ctx.close(); }
    let reqId;
    { // ลูกน้อง
      const { p, ctx } = await signIn('tech2', PHONE, '?page=staff');
      await snap(p, 'me');
      await go(p, '#/req/new');
      await p.selectOption('select[name=project_id]', 'P-0001');
      await p.fill('input[name=product]', 'LAN-0001'); await p.locator('input[name=product]').dispatchEvent('change');
      await p.fill('input[name=qty]', '25'); await p.fill('textarea[name=note]', 'เดินสายชั้น 2 ฝั่งทิศเหนือ');
      await snap(p, 'req-new');
      await p.click('form button[type=submit]');
      await p.waitForFunction(() => /^#\/req\/RQ-/.test(location.hash)); await settle(p); await p.waitForTimeout(3300);
      reqId = (await p.evaluate(() => location.hash)).split('/').pop();
      await snap(p, 'req-sent');
      await go(p, '#/me');
      await p.click('a[data-act=progress][data-id="P-0001"]'); await p.waitForSelector('#ph-camera', { state: 'attached' }); await settle(p);
      await attachPhoto(p, 'ก่อนเริ่ม · ห้อง Server'); await attachPhoto(p, 'ก่อนเริ่ม · ฝ้าชั้น 1');
      await p.fill('#job-note', 'ถึงหน้างานแล้ว เริ่มเดินสายชั้น 1');
      await snap(p, 'progress', true);
      await p.click('form button[type=submit]'); await p.waitForFunction(() => document.querySelector('.toast')); await settle(p); await p.waitForTimeout(3600);
      await go(p, '#/job/P-0001');
      await p.fill('#job-note', 'เดินสายชั้น 1 ครบ 24 จุดแล้ว พรุ่งนี้เข้าหัวและทดสอบ'); await attachPhoto(p, 'ระหว่างทำ · Patch panel');
      await snap(p, 'job-update');
      await p.click('form button[type=submit]'); await p.waitForFunction(() => document.querySelector('.toast')); await settle(p); await p.waitForTimeout(3600);
      await snap(p, 'job-timeline', true);
      await go(p, '#/stock'); await p.fill('.search input', 'Cat6'); await p.waitForTimeout(150);
      await snap(p, 'stock');
      await go(p, '#/account'); await snap(p, 'account');
      await ctx.close();
    }
    { // หัวหน้า
      const { p, ctx } = await signIn('tech', PHONE);
      await snap(p, 'head-me');
      await go(p, '#/tasks');
      await p.click('button[data-act=all]'); await p.fill('#task-title', 'เช็กของบนรถช่างก่อนออกงาน'); await p.check('#task-photo');
      await p.fill('#task-detail', '1. นับหัว RJ45 และสาย LAN ให้ตรงใบเบิก\n2. ถ่ายรูปชั้นวางของส่งในอัปเดตงาน'); await p.click('[data-prio="ด่วน"]'); await p.check('#task-keep');
      await snap(p, 'tasks-give', true);
      await p.click('form button[type=submit]'); await p.waitForFunction(() => document.querySelector('.toast')); await settle(p);
      await p.fill('#task-title', 'ส่งรูปหน้างาน P-0001 ก่อนเที่ยง'); await p.fill('#task-detail', ''); await p.click('button[data-act=all]');
      await p.click('form button[type=submit]'); await p.waitForFunction(() => document.querySelectorAll('.quest').length >= 2); await settle(p); await p.waitForTimeout(3600);
      await go(p, '#/inbox'); await snap(p, 'inbox');
      await go(p, '#/team'); await snap(p, 'team');
      await go(p, '#/approve'); await snap(p, 'approve');
      await p.click('button[data-act=reject][data-id="' + reqId + '"]'); await p.waitForTimeout(200);
      await p.fill('dialog textarea', 'ใช้สายที่เหลือบนรถช่างก่อน');
      await snap(p, 'reject');
      await p.click('dialog button:has-text("ยกเลิก")');
      await p.click('button[data-act=approve][data-id="' + reqId + '"]'); await p.waitForFunction(() => document.querySelector('.toast')); await settle(p);
      await ctx.close();
    }
    { // ลูกน้อง: today's quests
      const { p, ctx } = await signIn('tech2', PHONE);
      const t = await p.locator('button[data-act=task-start]').first(); await t.click(); await p.waitForFunction(() => document.querySelector('.toast')); await settle(p);
      await p.locator('button[data-act=task-done]').first().click(); await p.fill('dialog textarea', 'ครบตามใบเบิก ถ่ายรูปชั้นวางแล้ว');
      await p.setInputFiles('#quest-camera', await photoFile(p, 'ชั้นวางของบนรถ')); await p.waitForSelector('dialog .ph-grid .ph img');
      await p.setInputFiles('#quest-camera', await photoFile(p, 'หัว RJ45 ครบ')); await p.waitForFunction(() => document.querySelectorAll('dialog .ph-grid .ph img').length === 2);
      await snap(p, 'quest-done');
      await p.click('dialog button[data-ok]'); await p.waitForFunction(() => document.querySelector('.toast')); await settle(p); await p.waitForTimeout(3600);
      await snap(p, 'quests');
      await ctx.close();
    }
    { // ฝ่ายขาย: the website lead given to them
      g.eval('(' + function () { memoReset_(); const A = { userId: 0, username: 'ระบบ', role: 'owner', perms: new Set(ROLE_PERMS.owner) };
        updateLead_(A, rows_('leads')[0].id, { assigned_to: find_('users', 'username', 'sales').employee_id }); }.toString() + ')()');
      const { p, ctx } = await signIn('sales', PHONE);
      await snap(p, 'sales-me', true);
      await go(p, '#/dash'); await snap(p, 'sales-dash');
      await ctx.close();
    }
    { // คลัง
      const { p, ctx } = await signIn('stock', PHONE);
      await go(p, '#/req/' + reqId); await snap(p, 'issue');
      await go(p, '#/dash'); await snap(p, 'dash-phone');
      await ctx.close();
    }
    { // ผู้บริหาร
      const { p, ctx } = await signIn('owner', DESK);
      await p.locator('.chart rect[tabindex]').last().hover(); await p.waitForTimeout(150);
      await snap(p, 'exec', true);
      await go(p, '#/team/E-0005'); await snap(p, 'exec-team', true);
      await go(p, '#/dash'); await snap(p, 'dash', true);
      await go(p, '#/photos'); await p.waitForSelector('.wall .ph img'); await snap(p, 'photo-wall', true);
      await ctx.close();
    }
    { const { p, ctx } = await signIn('manager', PHONE); await snap(p, 'exec-phone'); await ctx.close(); }
    { const { p, ctx } = await signIn('manager', { ...PHONE, colorScheme: 'dark' }); await snap(p, 'dark'); await ctx.close(); }
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
