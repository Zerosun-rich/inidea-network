// Browser check of the people pages: ภาพรวมผู้บริหาร, ทีมของฉัน (the head approves from it), งานของฉัน, the team form.
// Run: node --disable-warning=ExperimentalWarning test/ui/people.e2e.js [shots-dir]   (screenshots go to test/ui/shots/)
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
const SHOTS = process.argv[2] ? process.argv[2].replace(/\/?$/, '/') : fileURLToPath(new URL('./shots/', import.meta.url));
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
const DESK = { viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 };
async function signIn(user, opts = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1, ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(user + ': ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(user + ': ' + m.text()); });
  await p.goto(BASE + '/admin');
  await p.fill('input[name=username]', user); await p.fill('input[name=password]', DEMO_PASSWORD);
  await p.click('button[type=submit]');
  await p.waitForSelector('.app .page-h h1');
  return { p, ctx };
}
const go = async (p, hash) => { await p.evaluate(h => { location.hash = h; }, hash); await p.waitForFunction(h => location.hash === h && !document.querySelector('.main .loading'), hash); await p.waitForTimeout(150); };
const text = p => p.textContent('.main');

try {
  /* executive overview */
  {
    const { p, ctx } = await signIn('owner', DESK);
    ok('owner menu has ภาพรวมผู้บริหาร', (await p.locator('.side a', { hasText: 'ภาพรวมผู้บริหาร' }).count()) === 1);
    await go(p, '#/exec');
    const t = await text(p);
    ok('overview shows sales, win rate, overdue work and the team table', ['ยอดขายเดือนนี้', 'อัตราปิดการขาย', 'งานเกินกำหนดส่ง', 'ทีมช่างต้น', 'ยังไม่อยู่ในทีม'].every(s => t.includes(s)), t.slice(0, 200));
    ok('6 monthly columns with a table view', (await p.locator('.cc-col').count()) === 6 && (await p.locator('.cc-table summary').count()) === 1);
    ok('the late job is listed', t.includes('P-0001') && t.includes('เกิน 2 วัน'));
    await p.locator('.cc-col').last().hover();
    ok('hovering a month shows its value', !(await p.locator('.cc-tip').isHidden()));
    await p.screenshot({ path: SHOTS + 'exec-desk.png', fullPage: true });
    await p.click('text=ทีมช่างต้น');
    await p.waitForFunction(() => location.hash === '#/team/E-0005' && !document.querySelector('.main .loading'));
    ok('executive opens a team from the overview', (await text(p)).includes('ช่างเอก'));
    await go(p, '#/team');
    ok('team page shows the structure box', (await text(p)).includes('โครงสร้างทีม') && (await text(p)).includes('ลูกน้องของ ช่างต้น'));
    await p.screenshot({ path: SHOTS + 'team-structure-desk.png', fullPage: true });
    await p.click('td:has-text("E-0004")');
    await p.waitForSelector('.sheet select');
    ok('employee form has level and head', (await p.locator('.sheet label', { hasText: 'ระดับในทีม' }).count()) === 1 && (await p.locator('.sheet label', { hasText: 'หัวหน้าของคนนี้' }).count()) === 1);
    await p.selectOption('.sheet select >> nth=1', 'E-0005');
    await p.waitForTimeout(400); // let the panel finish sliding in
    await p.screenshot({ path: SHOTS + 'employee-form-desk.png' });
    await p.click('.sheet button:has-text("บันทึก")');
    await p.waitForFunction(() => !document.querySelector('.overlay'));
    await p.waitForTimeout(300);
    ok('วิชัย joined ช่างต้น\'s team', db.prepare("SELECT lead_id FROM employees WHERE id='E-0004'").get().lead_id === 'E-0005');
    await ctx.close();
  }
  {
    const { p, ctx } = await signIn('manager', { colorScheme: 'dark' });
    await go(p, '#/exec');
    ok('manager (phone, dark) sees the overview from the bottom bar', (await p.locator('.bottom a', { hasText: 'ภาพรวม' }).count()) === 1);
    await p.screenshot({ path: SHOTS + 'exec-phone-dark.png', fullPage: true });
    await ctx.close();
  }
  /* the head approves a ลูกน้อง's requisition from ทีมของฉัน */
  {
    const { p, ctx } = await signIn('tech');
    ok('head\'s bottom bar has ทีมของฉัน with a count', (await p.locator('.bottom a', { hasText: 'ทีมของฉัน' }).textContent()).includes('1'));
    ok('home shows the ลูกทีม waiting', (await text(p)).includes('ลูกทีมรอคุณอนุมัติ'));
    await go(p, '#/myteam');
    ok('ทีมของฉัน lists the people and the request waiting', (await text(p)).includes('รอคุณอนุมัติ') && (await text(p)).includes('ช่างเอก'));
    ok('no money on a technician head\'s page', !/฿/.test(await text(p)));
    await p.screenshot({ path: SHOTS + 'myteam-phone.png', fullPage: true });
    await p.click('.li.approve button:has-text("อนุมัติ")');
    await p.waitForFunction(() => !document.querySelector('.li.approve'));
    ok('approved from the team page', db.prepare("SELECT status FROM requisitions WHERE requester_user=6").get().status === 'อนุมัติ');
    await ctx.close();
  }
  /* a ลูกน้อง: งานของฉัน */
  {
    const { p, ctx } = await signIn('tech2');
    ok('ลูกน้อง has งานของฉัน in the bottom bar and no ทีมของฉัน', (await p.locator('.bottom a', { hasText: 'งานของฉัน' }).count()) === 1 && !(await p.locator('.bottom a', { hasText: 'ทีมของฉัน' }).count()));
    await go(p, '#/mywork');
    const t = await text(p);
    ok('งานของฉัน: my late job, my approved requisition and my head', t.includes('P-0001') && t.includes('เกิน 2 วัน') && t.includes('อนุมัติ') && t.includes('หัวหน้าของฉัน'));
    await p.screenshot({ path: SHOTS + 'mywork-phone.png', fullPage: true });
    await p.evaluate(() => { location.hash = '#/exec'; });
    await p.waitForFunction(() => location.hash === '#/' && !document.querySelector('.main .loading'));
    ok('a ลูกน้อง cannot open the overview (sent back to หน้าแรก)', true);
    await ctx.close();
  }
  ok('no browser errors on any page', errors.length === 0, errors.join(' | '));
  console.log('\n' + passed + ' checks passed · screenshots in ' + SHOTS);
} finally {
  await browser.close(); server.close();
}
