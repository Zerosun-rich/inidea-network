// Browser checks (Playwright + Chromium): the customer booking flow on desktop and phone, in Thai and English,
// then the back office for owner, dispatcher and driver. Starts its own server on a fresh in-memory database with DEV data.
// Run: npm run test:ui   (screenshots in test/shots/)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDev } from '../data/dev.js';
import { bkkDate, addDays } from '../src/util.js';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const shots = fileURLToPath(new URL('./shots/', import.meta.url)); mkdirSync(shots, { recursive: true });
process.env.DEV_PASSWORD = 'Dev-pass-2026!x';
const db = openDb(); seedDev(db);
const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error: console.error } }));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const day = addDays(bkkDate(), 5);
const browser = await chromium.launch();
const problems = []; let passed = 0;
const check = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { problems.push(name + ': ' + e.message.split('\n')[0]); console.log('  ✗', name, '-', e.message.split('\n')[0]); } };
const page = async opts => { const c = await browser.newContext(opts); const p = await c.newPage(); p.on('pageerror', e => problems.push('page error: ' + e.message)); return [c, p]; };
const noSideScroll = async p => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'page scrolls sideways');

async function bookFlow(p, tag, { lang = 'th', slot = 0 } = {}) {
  await p.goto(BASE + '/?lang=' + lang); await p.waitForSelector('#step-panel .choice');
  await p.click('#step-panel .choice >> nth=0'); await p.click('#step-panel .choice >> nth=1');
  await p.click('#step-panel .nav-row .btn-pri');
  await p.click('#step-panel [role=radio] >> nth=0'); await p.click('#step-panel .nav-row .btn-pri');
  await p.fill('#bk-date', day); await p.dispatchEvent('#bk-date', 'change');
  await p.waitForSelector('#step-panel .slot:not([disabled])');
  await p.screenshot({ path: shots + tag + '-time.png' });
  await p.click(`#step-panel .slot:not([disabled]) >> nth=${slot}`); await p.click('#step-panel .nav-row .btn-pri');
  await p.click('#step-panel .nav-row .btn-pri');
  await p.fill('#f-name', 'UI ' + tag); await p.fill('#f-phone', '0812223344'); await p.fill('#f-pickup', 'Hotel UI'); await p.check('#f-consent');
  await p.click('#step-panel button[type=submit]'); await p.waitForSelector('#step-panel .review');
  await p.screenshot({ path: shots + tag + '-review.png' });
  await p.click('#step-panel .btn-sun'); await p.waitForSelector('.ticket');
  await p.screenshot({ path: shots + tag + '-ticket.png' });
  return (await p.textContent('.ticket-id')).trim();
}

console.log('Customer site');
let bookedId = '';
await check('desktop TH: places → package → time → driver → details → booking number', async () => {
  const [c, p] = await page({ viewport: { width: 1366, height: 900 } });
  bookedId = await bookFlow(p, 'site-desk-th');
  assert.match(bookedId, /^KD\d{6}-[A-Z2-9]{4}$/);
  assert.match(await p.textContent('.ticket'), /ยังไม่ชำระ/);
  await p.fill('#pay-ref', 'UI-REF-0001'); await p.click('.pay-box button[type=submit]');
  await p.waitForSelector('.ticket .notice'); assert.match(await p.textContent('.ticket'), /รอตรวจการชำระ/);
  await noSideScroll(p); await c.close();
});
await check('phone EN: same flow, slim price bar, no sideways scroll', async () => {
  const [c, p] = await page({ ...devices['Pixel 7'] });
  const id = await bookFlow(p, 'site-phone-en', { lang: 'en', slot: 3 });
  assert.match(await p.textContent('.ticket'), /Booking number/);
  assert.notEqual(id, bookedId);
  assert.equal(await p.isVisible('#mbar'), false, 'price bar hides after booking');
  await noSideScroll(p); await c.close();
});
await check('check a booking needs number + phone', async () => {
  const [c, p] = await page({ viewport: { width: 1280, height: 900 } });
  await p.goto(BASE + '/#lookup'); await p.waitForSelector('#step-panel .choice');
  await p.fill('#lk-id', bookedId); await p.fill('#lk-phone', '0800000000'); await p.click('#lk-form button');
  await p.waitForFunction(() => document.querySelector('#lk-err').textContent.length > 0);
  await p.fill('#lk-phone', '081-222-3344'); await p.click('#lk-form button'); await p.waitForSelector('#lk-result .ticket');
  assert.match(await p.textContent('#lk-result'), new RegExp(bookedId));
  await c.close();
});

console.log('Back office');
const login = async (p, u) => { await p.goto(BASE + '/admin'); await p.fill('[name=username]', u); await p.fill('[name=password]', process.env.DEV_PASSWORD); await p.click('button[type=submit]'); await p.waitForSelector('.side'); };
await check('owner: dashboard → payment "ชำระแล้ว" → confirm, in two separate panels', async () => {
  const [c, p] = await page({ viewport: { width: 1440, height: 900 } });
  await login(p, 'owner');
  await p.waitForSelector('.kpi'); await p.screenshot({ path: shots + 'admin-dashboard.png', fullPage: true });
  await p.goto(BASE + '/admin#/bookings/' + bookedId); await p.waitForSelector('dialog[open]');
  assert.equal(await p.isDisabled('dialog .btn:has-text("ยืนยันการจอง")'), true, 'cannot confirm before paid');
  await p.click('dialog .btn:has-text("ชำระแล้ว")'); await p.waitForSelector('dialog[open] .badge.ok');
  await p.click('dialog .btn:has-text("ยืนยันการจอง")');
  await p.waitForFunction(() => /ยืนยันแล้ว/.test(document.querySelector('dialog[open] .actions')?.textContent || ''));
  await p.screenshot({ path: shots + 'admin-drawer.png' });
  await p.keyboard.press('Escape');
  for (const v of ['catalog', 'users', 'audit', 'settings']) { await p.goto(BASE + '/admin#/' + v); await p.waitForSelector('.page-head h1'); await p.waitForTimeout(150); }
  assert.match(await p.textContent('#main'), /ข้อความการชำระเงิน/);
  await c.close();
});
await check('dispatcher on a phone: creates a walk-in booking; no users/settings in the menu', async () => {
  const [c, p] = await page({ ...devices['Pixel 7'] });
  await login(p, 'dispatch');
  assert.deepEqual((await p.locator('.nav a[data-k]').allTextContents()).map(s => s.replace(/\d+$/, '')), ['ภาพรวม', 'การจอง', 'ข้อมูลหลัก']);
  await p.goto(BASE + '/admin#/bookings'); await p.waitForSelector('.page-head .btn.pri'); await p.click('.page-head .btn.pri');
  await p.waitForSelector('#nb-form .slots button:not([disabled])');
  await p.click('.place-pick button >> nth=2'); await p.click('#nb-form .slots button:not([disabled]) >> nth=0');
  await p.fill('[name=cname]', 'Walk-in UI'); await p.fill('[name=phone]', '0833334444'); await p.fill('[name=pickup]', 'Office');
  await p.click('button[form=nb-form]'); await p.waitForFunction(() => /สร้างการจอง KD/.test(document.querySelector('#toast').textContent));
  await p.keyboard.press('Escape'); await p.goto(BASE + '/admin#/dashboard'); await p.waitForSelector('.kpi');
  await p.screenshot({ path: shots + 'admin-phone.png', fullPage: true });
  await noSideScroll(p); await c.close();
});
await check('driver: only "งานของฉัน", own trips, no prices', async () => {
  const [c, p] = await page({ ...devices['Pixel 7'] });
  await login(p, 'driver.a'); await p.waitForSelector('.page-head');
  assert.deepEqual(await p.locator('.nav a[data-k]').allTextContents(), ['งานของฉัน']);
  assert.doesNotMatch(await p.textContent('#main'), /฿/);
  await p.screenshot({ path: shots + 'admin-driver.png', fullPage: true });
  await c.close();
});

await browser.close(); server.close();
console.log(`\n${passed} passed, ${problems.length} problem(s)`);
if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
