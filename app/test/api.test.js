// The server end to end over real HTTP: who can reach what, and that customers never see stock, prices or costs.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedMaster } from '../data/sample.js';
import { createUser } from '../src/domain/users.js';
import { addPortfolio } from '../src/domain/site.js';
import { permsFor } from '../src/perms.js';

const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]).toString('base64');
const PW = 'Long-enough-pw-1';

async function start() {
  const db = openDb(':memory:'), m = seedMaster(db);
  for (const [u, role, i] of [['owner', 'owner', 0], ['manager', 'admin', 1], ['sales', 'sales', 2], ['stock', 'stock', 3], ['tech', 'tech', 4], ['tech2', 'tech', 5]])
    createUser(db, null, { username: u, role, employee_id: m.team[i], password: PW, mustChange: false });
  const owner = { userId: 1, username: 'owner', role: 'owner', perms: permsFor('owner') };
  addPortfolio(db, owner, { service: 'cctv', title: 'กล้อง 8 จุด รีสอร์ท', image: PNG });
  addPortfolio(db, owner, { service: 'wifi', title: 'ยังไม่เผยแพร่', image: PNG, published: false });
  const quiet = { log() {}, error() {} };
  const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: quiet }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (path, { method = 'GET', body, cookie, csrf, headers = {} } = {}) => {
    const h = { ...headers };
    if (body !== undefined) h['content-type'] ??= 'application/json';
    if (cookie) h.cookie = cookie;
    if (csrf) h['x-csrf-token'] = csrf;
    const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), redirect: 'manual' });
    const text = await r.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html / csv */ }
    return { status: r.status, data, text, headers: r.headers };
  };
  const signIn = async (username, password = PW) => {
    const r = await req('/api/auth/login', { method: 'POST', body: { username, password } });
    assert.equal(r.status, 200, username + ' sign-in: ' + JSON.stringify(r.data));
    return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: r.data.csrf, me: r.data, setCookie: r.headers.get('set-cookie') };
  };
  return { db, m, server, base, req, signIn, close: () => new Promise(r => server.close(r)) };
}

test('security headers, static files from a fixed list, no path tricks', async () => {
  const t = await start();
  try {
    const home = await t.req('/');
    assert.equal(home.status, 200);
    const csp = home.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'/); assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/); assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    for (const p of ['/assets/../../package.json', '/%2e%2e/src/app.js', '/../data/inidea.sqlite', '/src/app.js', '/data/sample.js', '/.env'])
      assert.equal((await t.req(p)).status, 404, p);
    assert.equal((await t.req('/api/admin/dashboard', { method: 'OPTIONS' })).status, 405);
  } finally { await t.close(); }
});

test('the public site API never carries stock, prices, costs or unpublished photos', async () => {
  const t = await start();
  try {
    const r = await t.req('/api/public/site');
    assert.equal(r.status, 200);
    assert.equal(r.data.services.length, 4);
    assert.deepEqual(r.data.services.map(s => s.key), ['cabling', 'cctv', 'wifi', 'smart']);
    assert.equal(r.data.portfolio.length, 1, 'only published work');
    assert.doesNotMatch(r.text, /cost|price|balance|stock|reorder|supplier|ซัพพลาย|ต้นทุน|คงเหลือ|LAN-0001|unit_cost|ip_secret/i);
    const img = await t.req(r.data.portfolio[0].image);
    assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
    const hidden = t.db.prepare('SELECT media_id FROM portfolio WHERE published=0').get().media_id;
    assert.equal((await t.req('/media/' + hidden)).status, 404, 'an unpublished photo is not public');
    for (const p of ['/api/admin/products', '/api/admin/dashboard', '/api/admin/quotes', '/api/admin/leads', '/api/admin/export/สินค้า.csv', '/admin/quotes/QT-0000-0001/print'])
      assert.equal((await t.req(p)).status, 401, p);
  } finally { await t.close(); }
});

test('site survey form: validation, bot traps, rate limit', async () => {
  const t = await start();
  try {
    const good = { name: 'คุณทดสอบ', phone: '0812345678', area: 'อ.เกาะสมุย', services: ['cctv'], consent: true, elapsed: 8000 };
    assert.equal((await t.req('/api/public/survey', { method: 'POST', body: { ...good, website: 'http://spam' } })).status, 400, 'honeypot');
    assert.equal((await t.req('/api/public/survey', { method: 'POST', body: { ...good, elapsed: 300 } })).status, 400, 'too fast for a person');
    const bad = await t.req('/api/public/survey', { method: 'POST', body: { ...good, phone: '123' } });
    assert.equal(bad.status, 400); assert.match(bad.data.error, /เบอร์โทร/);
    assert.equal((await t.req('/api/public/survey', { method: 'POST', body: 'name=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 415);
    assert.equal((await t.req('/api/public/survey', { method: 'POST', body: { ...good, detail: 'x'.repeat(20000) } })).status, 413);
    assert.equal((await t.req('/api/public/survey', { method: 'POST', body: good, headers: { origin: 'https://evil.example' } })).status, 403);
    const ok = await t.req('/api/public/survey', { method: 'POST', body: good });
    assert.equal(ok.status, 200); assert.match(ok.data.id, /^SR-\d{4}-0001$/);
    assert.deepEqual(Object.keys(ok.data).sort(), ['id', 'ok']);
    let last;
    for (let i = 0; i < 5; i++) last = await t.req('/api/public/survey', { method: 'POST', body: { ...good, phone: '081234567' + i } });
    assert.equal(last.status, 429, 'at most 5 requests an hour from one address');
  } finally { await t.close(); }
});

test('sign-in: secure cookie, generic errors, lock after 5 wrong passwords, logout', async () => {
  const t = await start();
  try {
    const wrong = await t.req('/api/auth/login', { method: 'POST', body: { username: 'sales', password: 'nope-nope-nope' } });
    const unknown = await t.req('/api/auth/login', { method: 'POST', body: { username: 'nobody', password: 'nope-nope-nope' } });
    assert.equal(wrong.status, 401); assert.equal(unknown.status, 401); assert.equal(wrong.data.error, unknown.data.error, 'no hint whether the user exists');
    const s = await t.signIn('owner');
    assert.match(s.setCookie, /HttpOnly/); assert.match(s.setCookie, /SameSite=Strict/); assert.match(s.setCookie, /Path=\//);
    assert.ok(!t.db.prepare('SELECT 1 FROM sessions WHERE id=?').get(s.cookie.split('=')[1]), 'the raw token is not stored');
    assert.equal((await t.req('/api/auth/me', { cookie: s.cookie })).data.user.role, 'owner');
    assert.deepEqual((await t.req('/api/auth/me', { cookie: s.cookie + 'x' })).data, { signed_in: false });
    for (let i = 0; i < 5; i++) await t.req('/api/auth/login', { method: 'POST', body: { username: 'stock', password: 'wrong-' + i + '-xxxxx' } });
    const locked = await t.req('/api/auth/login', { method: 'POST', body: { username: 'stock', password: PW } });
    assert.equal(locked.status, 429, 'locked even with the right password');
    assert.equal((await t.req('/api/auth/logout', { method: 'POST', cookie: s.cookie, csrf: s.csrf })).status, 200);
    assert.deepEqual((await t.req('/api/auth/me', { cookie: s.cookie })).data, { signed_in: false }, 'session gone after logout');
  } finally { await t.close(); }
});

test('changes need the CSRF token and the same origin; JSON only', async () => {
  const t = await start();
  try {
    const s = await t.signIn('tech');
    const body = { project_id: t.m.p1, location_id: t.m.w1, lines: [{ product_id: t.m.ids[0], qty: 10 }] };
    assert.equal((await t.req('/api/admin/requisitions', { method: 'POST', cookie: s.cookie, body })).status, 403, 'no CSRF token');
    assert.equal((await t.req('/api/admin/requisitions', { method: 'POST', cookie: s.cookie, csrf: 'forged', body })).status, 403);
    assert.equal((await t.req('/api/admin/requisitions', { method: 'POST', cookie: s.cookie, csrf: s.csrf, body, headers: { origin: 'https://evil.example' } })).status, 403);
    assert.equal((await t.req('/api/admin/requisitions', { method: 'POST', cookie: s.cookie, csrf: s.csrf, body: 'x=1', headers: { 'content-type': 'text/plain' } })).status, 415);
    const ok = await t.req('/api/admin/requisitions', { method: 'POST', cookie: s.cookie, csrf: s.csrf, body });
    assert.equal(ok.status, 200); assert.match(ok.data.id, /^RQ-/);
  } finally { await t.close(); }
});

test('roles: technician sees stock without prices and only their own requisitions; sales never sees cost', async () => {
  const t = await start();
  try {
    const tech = await t.signIn('tech'), tech2 = await t.signIn('tech2'), sales = await t.signIn('sales'), stock = await t.signIn('stock');
    const prods = await t.req('/api/admin/products', { cookie: tech.cookie });
    assert.equal(prods.status, 200);
    assert.doesNotMatch(prods.text, /cost_ref|price_ref|unit_cost|stock_value|last_cost/);
    assert.match(prods.text, /"balance":730/);
    const look = await t.req('/api/admin/lookups', { cookie: tech.cookie });
    assert.doesNotMatch(look.text, /cost_ref|price_ref/); assert.deepEqual(look.data.customers, []);
    for (const p of ['/api/admin/quotes', '/api/admin/leads', '/api/admin/customers', '/api/admin/users', '/api/admin/settings', '/api/admin/audit', '/api/admin/receipts'])
      assert.equal((await t.req(p, { cookie: tech.cookie })).status, 403, p);
    const mine = await t.req('/api/admin/requisitions', { method: 'POST', cookie: tech.cookie, csrf: tech.csrf, body: { project_id: t.m.p1, location_id: t.m.w1, lines: [{ product_id: t.m.ids[0], qty: 5 }] } });
    assert.equal((await t.req('/api/admin/requisitions/' + mine.data.id, { cookie: tech2.cookie })).status, 404, "another technician's requisition is not visible");
    assert.equal((await t.req('/api/admin/requisitions', { cookie: tech2.cookie })).data.length, 0);
    assert.equal((await t.req('/api/admin/requisitions/' + mine.data.id + '/approve', { method: 'POST', cookie: tech2.cookie, csrf: tech2.csrf, body: {} })).status, 403);
    const sp = await t.req('/api/admin/products/' + t.m.ids[0], { cookie: sales.cookie });
    assert.match(sp.text, /price_ref/); assert.doesNotMatch(sp.text, /cost_ref|unit_cost|last_cost/);
    const kp = await t.req('/api/admin/products/' + t.m.ids[0], { cookie: stock.cookie });
    assert.match(kp.text, /cost_ref/); assert.doesNotMatch(kp.text, /price_ref/);
    // a technician editing nothing they should not: no product edits, no receipts
    assert.equal((await t.req('/api/admin/products', { method: 'POST', cookie: tech.cookie, csrf: tech.csrf, body: { name: 'x', unit: 'ชิ้น', category: 'LAN' } })).status, 403);
  } finally { await t.close(); }
});

test('scenario 1 over HTTP: technician → manager approves → stock keeper issues; dashboard follows', async () => {
  const t = await start();
  try {
    const tech = await t.signIn('tech'), manager = await t.signIn('manager'), stock = await t.signIn('stock');
    const { data: { id } } = await t.req('/api/admin/requisitions', { method: 'POST', cookie: tech.cookie, csrf: tech.csrf,
      body: { project_id: t.m.p1, location_id: t.m.w1, lines: [{ product_id: t.m.ids[0], qty: 305 }], token: 'http-scenario-1-cccccccc' } });
    let d = (await t.req('/api/admin/dashboard', { cookie: manager.cookie })).data;
    assert.equal(d.cards.req_pending, 1); assert.equal(d.req_pending[0].id, id);
    assert.equal((await t.req(`/api/admin/requisitions/${id}/issue`, { method: 'POST', cookie: stock.cookie, csrf: stock.csrf, body: {} })).status, 409, 'not approved yet');
    assert.equal((await t.req(`/api/admin/requisitions/${id}/approve`, { method: 'POST', cookie: manager.cookie, csrf: manager.csrf, body: {} })).data.status, 'อนุมัติ');
    d = (await t.req('/api/admin/dashboard', { cookie: stock.cookie })).data;
    assert.equal(d.cards.req_to_issue, 1);
    const done = await t.req(`/api/admin/requisitions/${id}/issue`, { method: 'POST', cookie: stock.cookie, csrf: stock.csrf, body: {} });
    assert.equal(done.data.status, 'จ่ายแล้ว');
    const cable = (await t.req('/api/admin/products/' + t.m.ids[0], { cookie: tech.cookie })).data;
    assert.equal(cable.balance, 425); assert.equal(cable.by_location[t.m.w1], 305);
    assert.ok(cable.movements.some(mv => mv.doc_no === id && mv.type === 'เบิกออก' && mv.qty === 305));
  } finally { await t.close(); }
});

test('scenario 2 over HTTP: sales builds a CCTV quotation, previews it (escaped), sends it, the customer accepts', async () => {
  const t = await start();
  try {
    const sales = await t.signIn('sales');
    const { data: { id } } = await t.req('/api/admin/quotes', { method: 'POST', cookie: sales.cookie, csrf: sales.csrf, body: { customer_id: t.m.c2, project_id: t.m.p2 } });
    const put = await t.req('/api/admin/quotes/' + id, { method: 'PUT', cookie: sales.cookie, csrf: sales.csrf, body: { lines: [
      { product_id: t.m.ids[4], qty: 4, unit_price: 2390 }, { product_id: t.m.ids[6], qty: 1, unit_price: 5900 },
      { description: 'ค่าแรงติดตั้ง <img src=x onerror=alert(1)>', unit: 'จุด', qty: 4, unit_price: 800, kind: 'ค่าแรง' }] } });
    assert.equal(put.status, 200); assert.equal(put.data.subtotal, 18660); assert.equal(put.data.net, 19966.2);
    assert.doesNotMatch(put.text, /cost_total|margin/);
    const page = await t.req(`/admin/quotes/${id}/print`, { cookie: sales.cookie });
    assert.equal(page.status, 200);
    assert.match(page.text, /ใบเสนอราคา/); assert.match(page.text, /หนึ่งหมื่นเก้าพันเก้าร้อยหกสิบหกบาทยี่สิบสตางค์/);
    assert.doesNotMatch(page.text, /<img src=x/); assert.match(page.text, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.equal((await t.req(`/api/admin/quotes/${id}/status`, { method: 'POST', cookie: sales.cookie, csrf: sales.csrf, body: { status: 'ส่งแล้ว' } })).status, 200);
    const d = (await t.req('/api/admin/dashboard', { cookie: sales.cookie })).data;
    assert.equal(d.cards.quotes_waiting, 1); assert.equal(d.quotes_waiting[0].id, id);
    assert.equal((await t.req(`/api/admin/quotes/${id}/status`, { method: 'POST', cookie: sales.cookie, csrf: sales.csrf, body: { status: 'อนุมัติ' } })).data.status, 'อนุมัติ');
  } finally { await t.close(); }
});

test('first sign-in with a one-time password must change it before anything else', async () => {
  const t = await start();
  try {
    const owner = await t.signIn('owner');
    const made = await t.req('/api/admin/users', { method: 'POST', cookie: owner.cookie, csrf: owner.csrf, body: { username: 'newtech', role: 'tech' } });
    assert.equal(made.status, 200); assert.match(made.data.password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    const s = await t.signIn('newtech', made.data.password);
    assert.equal(s.me.user.must_change, true);
    const blocked = await t.req('/api/admin/dashboard', { cookie: s.cookie });
    assert.equal(blocked.status, 403); assert.equal(blocked.data.must_change, true);
    assert.equal((await t.req('/api/auth/password', { method: 'POST', cookie: s.cookie, csrf: s.csrf, body: { current: made.data.password, next: 'short' } })).status, 400);
    assert.equal((await t.req('/api/auth/password', { method: 'POST', cookie: s.cookie, csrf: s.csrf, body: { current: made.data.password, next: 'Newtech-own-pass-9' } })).status, 400, 'contains the username');
    assert.equal((await t.req('/api/auth/password', { method: 'POST', cookie: s.cookie, csrf: s.csrf, body: { current: made.data.password, next: 'Ladder-river-77' } })).status, 200);
    assert.equal((await t.req('/api/admin/dashboard', { cookie: s.cookie })).status, 200);
    // the owner resets it: every session of that person ends
    const uid = t.db.prepare("SELECT id FROM users WHERE username='newtech'").get().id;
    await t.req(`/api/admin/users/${uid}/reset`, { method: 'POST', cookie: owner.cookie, csrf: owner.csrf, body: {} });
    assert.equal((await t.req('/api/admin/dashboard', { cookie: s.cookie })).status, 401);
    // a manager cannot manage accounts; the last owner cannot be switched off
    const mgr = await t.signIn('manager');
    assert.equal((await t.req('/api/admin/users', { cookie: mgr.cookie })).status, 403);
    assert.equal((await t.req('/api/admin/users/1', { method: 'PUT', cookie: owner.cookie, csrf: owner.csrf, body: { active: false } })).status, 400);
  } finally { await t.close(); }
});

test('CSV for the company sheet: Thai headers in the sheet order, BOM, no formula injection', async () => {
  const t = await start();
  try {
    const owner = await t.signIn('owner');
    await t.req('/api/admin/customers', { method: 'POST', cookie: owner.cookie, csrf: owner.csrf, body: { name: '=HYPERLINK("http://evil","x")' } });
    const c = await t.req('/api/admin/export/' + encodeURIComponent('ลูกค้า') + '.csv', { cookie: owner.cookie });
    assert.equal(c.status, 200);
    const raw = Buffer.from(await (await fetch(t.base + '/api/admin/export/' + encodeURIComponent('ลูกค้า') + '.csv', { headers: { cookie: owner.cookie } })).arrayBuffer());
    assert.deepEqual([...raw.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'UTF-8 BOM so Excel reads Thai');
    assert.ok(c.text.replace(/^\uFEFF/, '').startsWith('รหัสลูกค้า,ชื่อบุคคล / นิติบุคคล,เลขผู้เสียภาษี'));
    assert.match(c.text, /"'=HYPERLINK\(""http:\/\/evil"",""x""\)"/);
    const p = await t.req('/api/admin/export/' + encodeURIComponent('สินค้า') + '.csv', { cookie: owner.cookie });
    assert.ok(p.text.includes('รหัสสินค้า,ชื่ออุปกรณ์ / รุ่น,หน่วย,จุดสั่งซื้อ,รับเข้า,เบิกออก,คงเหลือ,สถานะ'));
    const sales = await t.signIn('sales');
    assert.equal((await t.req('/api/admin/export/' + encodeURIComponent('สินค้า') + '.csv', { cookie: sales.cookie })).status, 403);
  } finally { await t.close(); }
});
