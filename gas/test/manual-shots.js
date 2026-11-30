// Screenshots for the sheet-version manual: the real Site.html / Admin.html with google.script.run wired to the
// Apps Script code on a fake company sheet (sample data only). Run: node test/manual-shots.js <out dir>
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');

const OUT = process.argv[2], SRC = path.join(__dirname, '..', 'src');
const g = createFakeGas({ quiet: true });
seedDemo(g);
// two real-work photos for the website gallery (drawn here, stored in the fake Drive)
const photoFiles = {};
const BRIDGE = `window.google = { script: { run: (function mk(ok, bad) { return new Proxy({}, { get(_, k) {
  if (k === 'withSuccessHandler') return f => mk(f, bad);
  if (k === 'withFailureHandler') return f => mk(ok, f);
  return (...args) => { window.__gas(k, JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => bad && bad(e)); };
} }); })() } };`;
const pages = { '/': 'Site.html', '/admin': 'Admin.html' };
const server = http.createServer((req, res) => {
  const f = pages[req.url.split('?')[0]];
  if (!f) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(path.join(SRC, f)));
});
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  { // draw two sample photos and add them as published work
    const p = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const scenes = [['#0f2a4a', '#1663F0', 'CCTV'], ['#0b3b2e', '#12805C', 'LAN']];
    for (const [i, [bg, fg, label]] of scenes.entries()) {
      await p.setContent(`<body style="margin:0"><svg width="800" height="600" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bg}"/><stop offset="1" stop-color="#05070a"/></linearGradient></defs><rect width="800" height="600" fill="url(#s)"/>${label === 'CCTV'
        ? '<rect x="80" y="380" width="640" height="220" fill="#1c2430"/><rect x="120" y="300" width="180" height="90" rx="10" fill="#e8edf3"/><circle cx="560" cy="210" r="70" fill="#20262f"/><rect x="470" y="160" width="180" height="40" rx="20" fill="#e8edf3"/><circle cx="560" cy="215" r="22" fill="' + fg + '"/>'
        : '<rect x="140" y="160" width="520" height="300" rx="16" fill="#e8edf3"/>' + Array.from({ length: 24 }, (_, k) => `<rect x="${180 + (k % 12) * 38}" y="${230 + Math.floor(k / 12) * 70}" width="26" height="22" rx="3" fill="#1c2430"/><path d="M${193 + (k % 12) * 38} ${252 + Math.floor(k / 12) * 70} C ${193 + (k % 12) * 38} 520, 400 560, ${400 + (k - 12) * 4} 600" stroke="${['#1663F0', '#12805C', '#E5A100'][k % 3]}" stroke-width="4" fill="none"/>`).join('')}</svg></body>`);
      const buf = await p.screenshot({ type: 'jpeg', quality: 80 });
      const id = g.eval(`(${function (b64, service, title, place) {
        const A = { userId: 0, username: 'ตัวอย่าง', role: 'owner', perms: new Set(ROLE_PERMS.owner) };
        return addPortfolio_(A, { service, title, place, image: 'data:image/jpeg;base64,' + b64 });
      }})(${JSON.stringify(buf.toString('base64'))}, ${JSON.stringify(i ? 'cabling' : 'cctv')}, ${JSON.stringify(i ? 'ตู้ Rack และ Patch Panel 48 จุด (ตัวอย่าง)' : 'กล้อง IP 8 จุด รีสอร์ท (ตัวอย่าง)')}, 'อ.เกาะสมุย')`);
      const file = [...g.files.values()].find(f => f.parent && f.parent.name === 'ผลงานหน้าเว็บ' && !photoFiles[f.id]);
      photoFiles[file.id] = buf;
    }
    await p.close();
  }
  const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const DESK = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };
  async function page(kind) {
    const ctx = await browser.newContext(kind);
    await ctx.route('**/*', r => {
      const u = r.request().url();
      if (u.startsWith(BASE) || /fonts\.(googleapis|gstatic)\.com/.test(u)) return r.continue();
      const m = /lh3\.googleusercontent\.com\/d\/([^=]+)/.exec(u);
      if (m && photoFiles[decodeURIComponent(m[1])]) return r.fulfill({ status: 200, contentType: 'image/jpeg', body: photoFiles[decodeURIComponent(m[1])] });
      return r.abort();
    });
    await ctx.exposeFunction('__gas', (fn, args) => g.call(fn, ...args));
    await ctx.addInitScript(BRIDGE);
    return { ctx, p: await ctx.newPage() };
  }
  const shot = (p, name) => p.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 82 });
  const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h && !document.querySelector('.main .loading'), hash); await p.waitForTimeout(450); };
  async function signIn(user, kind) {
    const s = await page(kind);
    await s.p.goto(BASE + '/admin');
    await s.p.waitForSelector('input[name=username]'); await s.p.waitForTimeout(300);
    return s;
  }
  async function login(s, user) {
    await s.p.fill('input[name=username]', user); await s.p.fill('input[name=password]', DEMO_PASSWORD);
    await s.p.click('button[type=submit]'); await s.p.waitForSelector('.app .page-h h1'); await s.p.waitForTimeout(500);
  }
  try {
    { // customer site
      const { p, ctx } = await page(PHONE);
      await p.goto(BASE + '/'); await p.waitForTimeout(1200);
      await shot(p, 'site-hero');
      await p.evaluate(() => document.querySelector('#services').scrollIntoView()); await p.waitForTimeout(400); await shot(p, 'site-services');
      await p.evaluate(() => document.querySelector('#work').scrollIntoView()); await p.waitForTimeout(600); await shot(p, 'site-work');
      await p.click('[data-pick="cctv"]'); await p.waitForTimeout(700);
      await p.fill('input[name=name]', 'คุณตัวอย่าง'); await p.fill('input[name=phone]', '081-234-5678'); await p.fill('input[name=area]', 'อ.เกาะสมุย');
      await p.fill('textarea[name=detail]', 'กล้อง 6 จุด รอบร้าน (ตัวอย่าง)'); await p.check('input[name=consent]');
      await p.evaluate(() => document.querySelector('#survey').scrollIntoView()); await p.waitForTimeout(300); await shot(p, 'site-form');
      await p.waitForTimeout(2200); await p.click('#surveyForm button[type=submit]'); await p.waitForSelector('#done:not([hidden])'); await p.waitForTimeout(300);
      await p.evaluate(() => document.querySelector('#done').scrollIntoView({ block: 'center' })); await shot(p, 'site-done');
      await ctx.close();
    }
    { // owner on a computer: every screen
      const s = await signIn('owner', DESK); await shot(s.p, 'login'); await login(s, 'owner'); const p = s.p;
      await shot(p, 'dash');
      for (const [hash, name] of [['#/leads', 'leads'], ['#/projects', 'projects'], ['#/projects/P-0001', 'project'], ['#/customers', 'customers'], ['#/quotes', 'quotes'],
        ['#/reqs', 'reqs'], ['#/stock', 'stock'], ['#/stock/LAN-0001', 'product'], ['#/receive', 'receive'], ['#/portfolio', 'portfolio'], ['#/team', 'team'],
        ['#/settings', 'settings'], ['#/audit', 'audit'], ['#/export', 'sheet']]) { await go(p, hash); await shot(p, name); }
      await go(p, '#/stock'); await p.click('button:has-text("เพิ่มสินค้า")'); await p.waitForSelector('.sheet'); await p.waitForTimeout(400); await shot(p, 'product-new'); await p.keyboard.press('Escape');
      await go(p, '#/team'); await p.click('button:has-text("เพิ่มบัญชี")').catch(() => {}); await p.waitForTimeout(500); if (await p.locator('.sheet').count()) await shot(p, 'user-new');
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      await p.click('td:has-text("E-0006")'); await p.waitForSelector('.sheet select'); await p.waitForTimeout(500); await shot(p, 'emp-level'); await p.keyboard.press('Escape');
      // ภาพรวมผู้บริหาร: the top, then the team table
      await go(p, '#/exec'); await p.locator('.cc-col').last().hover(); await p.waitForTimeout(200); await shot(p, 'exec');
      await p.evaluate(() => [...document.querySelectorAll('.card-h h2')].find(e => e.textContent === 'ทีมงาน').scrollIntoView({ block: 'start' })); await p.mouse.move(5, 5); await p.waitForTimeout(300); await shot(p, 'exec-team');
      await s.ctx.close();
    }
    let reqId;
    { // technician on a phone
      const s = await signIn('tech', PHONE); await login(s, 'tech'); const p = s.p;
      await shot(p, 'dash-tech');
      await go(p, '#/reqs/new'); await p.selectOption('form select >> nth=0', 'P-0001');
      await p.fill('.picker input', 'Cat6 UTP'); await p.click('.pick >> nth=0'); await p.fill('.line input[type=number]', '120'); await p.waitForTimeout(300);
      await shot(p, 'req-new');
      await p.click('button[type=submit]'); await p.waitForFunction(() => /^#\/reqs\/RQ-/.test(location.hash)); await p.waitForSelector('.page-h .badge'); await p.waitForTimeout(400);
      reqId = (await p.evaluate(() => location.hash)).split('/').pop(); await shot(p, 'req-sent'); await p.waitForTimeout(3800); // let the toast go
      await p.click('.bottom button:has-text("เมนู")'); await p.waitForSelector('.sheet'); await p.waitForTimeout(400); await shot(p, 'menu-phone');
      await p.keyboard.press('Escape'); await go(p, '#/myteam'); await shot(p, 'myteam'); // ช่างต้น is the sample หัวหน้าช่าง
      await s.ctx.close();
    }
    { // a ลูกน้อง: งานของฉัน
      const s = await signIn('tech2', PHONE); await login(s, 'tech2'); const p = s.p;
      await go(p, '#/mywork'); await shot(p, 'mywork');
      await s.ctx.close();
    }
    { // manager approves
      const s = await signIn('manager', DESK); await login(s, 'manager'); const p = s.p;
      await go(p, '#/reqs/' + reqId); await shot(p, 'req-approve');
      await p.click('button:has-text("อนุมัติ") >> nth=0'); await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'อนุมัติ');
      await s.ctx.close();
    }
    { // stock keeper hands it over
      const s = await signIn('stock', PHONE); await login(s, 'stock'); const p = s.p;
      await go(p, '#/reqs/' + reqId); await p.click('button:has-text("จ่ายของ")'); await p.waitForSelector('.sheet input[type=number]'); await p.waitForTimeout(500);
      await shot(p, 'req-issue');
      await p.click('.sheet button:has-text("ยืนยันจ่ายของ")'); await p.waitForFunction(() => document.querySelector('.page-h .badge')?.textContent === 'จ่ายแล้ว'); await p.waitForTimeout(400);
      await go(p, '#/receive'); await shot(p, 'receive-phone');
      await s.ctx.close();
    }
    { // sales: lead → quotation → preview / PDF
      const s = await signIn('sales', DESK); await login(s, 'sales'); const p = s.p;
      await go(p, '#/leads'); await shot(p, 'leads-sales');
      await go(p, '#/quotes'); await p.click('button:has-text("สร้างใบเสนอราคา")'); await p.waitForSelector('.sheet select'); await p.waitForTimeout(300); await shot(p, 'quote-new');
      await p.selectOption('.sheet select >> nth=0', 'C-0002'); await p.selectOption('.sheet select >> nth=1', 'P-0002');
      await p.click('.sheet button:has-text("สร้างและเริ่มใส่รายการ")'); await p.waitForFunction(() => /^#\/quotes\/QT-/.test(location.hash)); await p.waitForSelector('.picker input');
      for (const name of ['Dome 4MP', 'NVR 8']) { await p.fill('.picker input', name); await p.click('.pick >> nth=0'); }
      await p.locator('.line input[type=number]').nth(0).fill('6');
      await p.click('button:has-text("ค่าแรง / บริการ")'); await p.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'TEXTAREA');
      await p.locator('.line textarea').last().fill('ค่าแรงติดตั้งกล้องและตั้งค่าดูผ่านมือถือ');
      await p.locator('.line').last().locator('input[type=number]').nth(0).fill('6'); await p.locator('.line').last().locator('input[type=number]').nth(1).fill('800');
      await p.click('button:has-text("บันทึก") >> nth=0'); await p.waitForFunction(() => !document.querySelector('.page-h .badge.warn')); await p.waitForTimeout(500);
      await shot(p, 'quote-edit');
      await p.click('button:has-text("ดูตัวอย่าง")'); await p.frameLocator('iframe.preview').locator('text=ใบเสนอราคา').first().waitFor(); await p.waitForTimeout(800);
      await p.click('.sheet button:has-text("สร้าง PDF")'); await p.waitForSelector('.sheet a:has-text("เปิด PDF")'); await p.waitForTimeout(400);
      await shot(p, 'quote-preview');
      await s.ctx.close();
    }
    console.log('shots done:', fs.readdirSync(OUT).length);
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
