// Screenshots for the manual (docs/manual-v2/shots/*.jpg). Fresh in-memory database with DEV sample data.
// Run: node --disable-warning=ExperimentalWarning test/manual-shots.e2e.js
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDev } from '../data/dev.js';
import * as st from '../src/domain/stock.js';
import * as qt from '../src/domain/quotes.js';
import { permsFor } from '../src/auth.js';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const OUT = fileURLToPath(new URL('../../docs/manual-v2/shots/', import.meta.url));
process.env.DEV_PASSWORD = 'Dev-pass-2026!x';
const db = openDb(); const { ids } = seedDev(db);
db.prepare("UPDATE settings SET value=? WHERE key=?").run('02-555-0123', 'company_phone');
db.prepare("UPDATE settings SET value=? WHERE key=?").run('@inidea (ตัวอย่าง)', 'company_line');
const U = Object.fromEntries(db.prepare('SELECT id,username,role,employee_id FROM users').all().map(u => [u.username, { userId: u.id, username: u.username, role: u.role, employeeId: u.employee_id, name: u.username, perms: permsFor(u.role) }]));
// some history so lists are not empty
const q1 = qt.saveQuote(db, U.sales, { customer_id: ids.C1, project_id: ids.J1, lines: [{ product_id: ids.products[0], qty: 305, unit_price: 12 }, { product_id: ids.products[2], qty: 1, unit_price: 2200 }, { description: 'ค่าแรงเดินสายและเข้าหัว', unit: 'จุด', qty: 24, unit_price: 350, kind: 'ค่าแรง' }] });
qt.setQuoteStatus(db, U.sales, q1, 'ส่งแล้ว'); qt.setQuoteStatus(db, U.sales, q1, 'อนุมัติ');
const q2 = qt.saveQuote(db, U.sales, { customer_id: ids.C2, project_id: ids.J2, lines: [{ product_id: ids.products[4], qty: 4, unit_price: 2590 }, { product_id: ids.products[5], qty: 1, unit_price: 5900 }, { description: 'ค่าแรงติดตั้งกล้อง', unit: 'จุด', qty: 4, unit_price: 800, kind: 'ค่าแรง' }] });
qt.setQuoteStatus(db, U.sales, q2, 'ส่งแล้ว');
const r1 = st.createRequisition(db, U.tech, { project_id: ids.J1, location_id: ids.W1, need_date: '2026-12-02', note: 'เดินสายชั้น 3 ห้อง 301–310', lines: [{ product_id: ids.products[0], qty: 150 }, { product_id: ids.products[1], qty: 40 }, { product_id: ids.products[2], qty: 1 }] });
const r2 = st.createRequisition(db, U.tech, { project_id: ids.J1, location_id: ids.W2, lines: [{ product_id: ids.products[1], qty: 20 }] });
st.decideRequisition(db, U.manager, r2, { approve: true });

const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error: console.error } }));
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const shot = (p, name, opt = {}) => p.screenshot({ path: OUT + name + '.jpg', type: 'jpeg', quality: 72, ...opt });
const ctx = async (phone) => { const c = await browser.newContext(phone ? { ...devices['Pixel 7'], deviceScaleFactor: 1.5 } : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }); return [c, await c.newPage()]; };
const login = async (p, u) => { await p.goto(BASE + '/admin'); await p.fill('[name=username]', u); await p.fill('[name=password]', process.env.DEV_PASSWORD); await p.click('button[type=submit]'); await p.waitForSelector('.side'); };
const settle = p => p.waitForTimeout(350);

let [c, p] = await ctx();
await p.goto(BASE + '/'); await p.waitForSelector('#svc-tabs button'); await shot(p, 'site-hero');
await p.locator('#services').scrollIntoViewIfNeeded(); await p.click('#svc-tabs button >> nth=1'); await settle(p); await shot(p, 'site-services');
await p.goto(BASE + '/#survey'); await p.waitForSelector('#svc-pick input'); await p.locator('#survey').scrollIntoViewIfNeeded(); await settle(p); await shot(p, 'site-form');
await p.goto(BASE + '/admin'); await p.waitForSelector('.auth'); await shot(p, 'login');
await login(p, 'owner'); await p.waitForSelector('.kpi'); await settle(p); await shot(p, 'dash-owner', { fullPage: true });
await p.goto(BASE + '/admin#/leads'); await p.waitForSelector('tr.click'); await p.click('tr.click'); await p.waitForSelector('dialog[open]'); await settle(p); await shot(p, 'lead');
await p.goto(BASE + '/admin#/projects/' + ids.J1); await p.waitForSelector('dialog[open]'); await settle(p); await shot(p, 'project');
await p.goto(BASE + '/admin#/stock'); await p.waitForSelector('table'); await settle(p); await shot(p, 'stock');
await p.click('button:has-text("รับสินค้าเข้า")'); await p.waitForSelector('dialog[open]'); await p.selectOption('dialog select[aria-label="สินค้า"]', ids.products[6]); await p.fill('dialog input[aria-label="จำนวน"]', '4'); await p.fill('dialog input[aria-label="ต้นทุนต่อหน่วย"]', '1850'); await settle(p); await shot(p, 'receipt');
await p.keyboard.press('Escape');
await p.goto(BASE + '/admin#/installs'); await p.waitForSelector('.page-head'); await p.click('.page-head .btn.pri'); await p.waitForSelector('dialog[open]'); await settle(p); await shot(p, 'install');
await p.keyboard.press('Escape');
await p.goto(BASE + '/admin#/master'); await p.waitForSelector('table'); await shot(p, 'master');
await p.goto(BASE + '/admin#/users'); await p.waitForSelector('table'); await shot(p, 'users');
await p.goto(BASE + '/admin#/export'); await p.waitForSelector('table'); await shot(p, 'export');
await p.goto(BASE + '/admin#/settings'); await p.waitForSelector('form'); await shot(p, 'settings');
await p.goto(BASE + '/admin#/audit'); await p.waitForSelector('table'); await shot(p, 'audit');
await c.close();

[c, p] = await ctx();
await login(p, 'sales');
await p.goto(`${BASE}/admin#/quotes/${q2}`); await p.waitForSelector('.lines'); await settle(p); await shot(p, 'quote-sent', { fullPage: true });
await p.goto(`${BASE}/admin#/quotes/new/${ids.C2}/${ids.J2}`); await p.waitForSelector('.lines tbody tr');
await p.selectOption('.lines tbody tr >> nth=0 >> select[aria-label="สินค้า"]', ids.products[4]); await p.fill('.lines tbody tr >> nth=0 >> input[aria-label="จำนวน"]', '4');
await p.click('button:has-text("ค่าแรง / บริการ")'); await p.fill('.lines tbody tr >> nth=1 >> input[aria-label="จำนวน"]', '4'); await p.fill('.lines tbody tr >> nth=1 >> input[aria-label="ราคาต่อหน่วย"]', '800');
await settle(p); await shot(p, 'quote-edit', { fullPage: true });
await p.goto(`${BASE}/admin/quotes/${q2}/print`); await p.waitForSelector('.page'); await shot(p, 'quote-print');
await c.close();

[c, p] = await ctx();
await login(p, 'manager'); await p.goto(BASE + '/admin#/reqs/' + r1); await p.waitForSelector('dialog[open] .btn.ok'); await settle(p); await shot(p, 'req-approve');
await c.close();
[c, p] = await ctx();
await login(p, 'stock'); await p.goto(BASE + '/admin#/reqs/' + r2); await p.waitForSelector('dialog[open] .btn.pri'); await settle(p); await shot(p, 'req-issue');
await c.close();

[c, p] = await ctx(true);
await login(p, 'tech'); await p.waitForSelector('.kpi'); await settle(p); await shot(p, 'phone-tech-dash');
await p.goto(BASE + '/admin#/reqs/new'); await p.waitForSelector('form .lines'); await p.selectOption('select[aria-label="โครงการ"]', ids.J1);
await p.selectOption('select[aria-label="สินค้า"] >> nth=0', ids.products[0]); await p.fill('input[aria-label="จำนวน"] >> nth=0', '150'); await settle(p); await shot(p, 'phone-req-new');
await p.click('.bottomnav button'); await settle(p); await shot(p, 'phone-menu');
await c.close();
[c, p] = await ctx(true);
await p.goto(BASE + '/'); await p.waitForSelector('#svc-tabs button'); await shot(p, 'phone-site');
await c.close();

await browser.close(); server.close();
console.log('saved to', OUT);
