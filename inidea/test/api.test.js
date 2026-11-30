// HTTP level: security headers, public data has no prices/stock, sign-in, CSRF, same origin, what each role sees, races.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';
import { seedDev } from '../data/dev.js';
import * as st from '../src/domain/stock.js';

const PW = 'Dev-pass-2026!x';
process.env.DEV_PASSWORD = PW;
let server, base, db, ids;
before(async () => {
  db = openDb(); ({ ids } = seedDev(db));
  createUser(db, null, { username: 'fresh', role: 'sales', password: 'Temp-Router-2026' }); // must change at first sign-in
  server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error() {} }, limits: { survey: 3 } }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const req = async (path, { method = 'GET', body, s, origin, type = 'application/json', raw, csrf } = {}) => {
  const headers = {};
  if (body !== undefined || raw) headers['content-type'] = type;
  if (s) headers.cookie = s.cookie;
  if (s && method !== 'GET') headers['x-csrf-token'] = csrf ?? s.csrf;
  if (origin) headers.origin = origin;
  const res = await fetch(base + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
};
const sessions = {};
const as = async (u, pw = PW) => sessions[u] ||= await (async () => {
  const r = await req('/api/auth/login', { method: 'POST', body: { username: u, password: pw } });
  assert.equal(r.status, 200, u + ' ' + JSON.stringify(r.json));
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: r.json.csrf, setCookie: r.headers.get('set-cookie') };
})();

test('security headers: strict CSP without unsafe-inline, nosniff, no framing', async () => {
  for (const p of ['/', '/admin', '/api/public/site']) {
    const h = (await req(p)).headers, csp = h.get('content-security-policy');
    assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'self'/); assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(h.get('x-content-type-options'), 'nosniff'); assert.equal(h.get('x-frame-options'), 'DENY');
  }
});
test('only files under public/ are served', async () => {
  for (const p of ['/../src/db.js', '/assets/../../src/app.js', '/%2e%2e/package.json', '/data/dev.js', '/data/inidea.sqlite']) assert.equal((await req(p)).status, 404, p);
});
test('customers never see stock, prices or costs', async () => {
  const r = await req('/api/public/site');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /price|cost|stock|balance|ราคา|ต้นทุน|คงเหลือ|reorder/i);
  assert.equal(r.json.services.length, 4);
});
test('survey form: bots (hidden field, too fast) refused; rate limited per visitor', async () => {
  const body = { name: 'API', phone: '0812345678', area: 'x', services: ['wifi'], consent: true, elapsed: 5000 };
  assert.equal((await req('/api/public/survey', { method: 'POST', body: { ...body, website: 'spam' } })).status, 400);
  assert.equal((await req('/api/public/survey', { method: 'POST', body: { ...body, elapsed: 300 } })).status, 400);
  assert.equal((await req('/api/public/survey', { method: 'POST', body, origin: 'https://evil.example' })).status, 403);
  const codes = []; for (let i = 0; i < 4; i++) codes.push((await req('/api/public/survey', { method: 'POST', body })).status);
  assert.deepEqual(codes.slice(0, 1), [200]); assert.ok(codes.includes(429));
});
test('team API: needs a session; changes need CSRF and the same origin; cookie HttpOnly + SameSite=Strict', async () => {
  assert.equal((await req('/api/admin/dashboard')).status, 401);
  const o = await as('owner');
  assert.match(o.setCookie, /HttpOnly/); assert.match(o.setCookie, /SameSite=Strict/);
  const body = { name: 'ซัพพลายทดสอบ' };
  assert.equal((await req('/api/admin/master/suppliers', { method: 'POST', body, s: o, csrf: '' })).status, 403);
  assert.equal((await req('/api/admin/master/suppliers', { method: 'POST', body, s: o, csrf: 'x'.repeat(32) })).status, 403);
  assert.equal((await req('/api/admin/master/suppliers', { method: 'POST', body, s: o, origin: 'https://evil.example' })).status, 403);
  assert.equal((await req('/api/admin/master/suppliers', { method: 'POST', body, s: o, origin: base })).status, 200);
  assert.equal((await req('/api/admin/master/suppliers', { method: 'POST', raw: 'name=x', type: 'application/x-www-form-urlencoded', s: o })).status, 415);
});
test('what each role sees: tech no prices/costs, sales no cost, stock no selling price', async () => {
  const pick = async u => (await req('/api/admin/products', { s: await as(u) })).json[0];
  const t = await pick('tech'), sa = await pick('sales'), sk = await pick('stock'), ow = await pick('owner');
  assert.ok(!('cost_ref' in t) && !('price_ref' in t) && !('stock_value' in t));
  assert.ok('price_ref' in sa && !('cost_ref' in sa));
  assert.ok('cost_ref' in sk && !('price_ref' in sk));
  assert.ok('cost_ref' in ow && 'price_ref' in ow);
  const tech = await as('tech');
  assert.equal((await req('/api/admin/quotes', { s: tech })).status, 403);
  assert.equal((await req('/api/admin/customers', { s: tech })).status, 403);
  assert.equal((await req('/api/admin/export/สินค้า.csv', { s: tech })).status, 403);
  const projects = (await req('/api/admin/projects', { s: tech })).json;
  assert.ok(projects.length && !('customer_id' in projects[0]) && !('site_phone' in projects[0]), 'technicians get a short project list for picking');
  assert.equal((await req('/api/admin/users', { s: await as('manager') })).status, 403);
  assert.equal((await req('/admin/quotes/QT-0000-0001/print', { s: tech })).status, 403);
});
test('technicians see only their own requisitions; the requester cannot approve', async () => {
  const tech = await as('tech'), mgr = await as('manager');
  const mine = await req('/api/admin/requisitions', { method: 'POST', s: tech, body: { project_id: ids.J1, location_id: ids.W1, lines: [{ product_id: ids.products[1], qty: 10 }] } });
  assert.equal(mine.status, 200, JSON.stringify(mine.json));
  const other = await req('/api/admin/requisitions', { method: 'POST', s: mgr, body: { project_id: ids.J1, location_id: ids.W1, lines: [{ product_id: ids.products[1], qty: 3 }] } });
  const list = (await req('/api/admin/requisitions', { s: tech })).json;
  assert.ok(list.every(r => r.requester_username === 'tech'));
  assert.equal((await req('/api/admin/requisitions/' + other.json.id, { s: tech })).status, 403);
  assert.equal((await req(`/api/admin/requisitions/${other.json.id}/approve`, { method: 'POST', s: mgr, body: {} })).status, 403);
  assert.equal((await req(`/api/admin/requisitions/${mine.json.id}/approve`, { method: 'POST', s: tech, body: {} })).status, 403, 'tech has no approve right at all');
});
test('two stock keepers pressing "จ่ายของ" at the same moment: one hand-over, stock never below zero', async () => {
  const sk = await as('stock'), mgr = await as('manager'), tech = await as('tech');
  const r = await req('/api/admin/requisitions', { method: 'POST', s: tech, body: { project_id: ids.J1, location_id: ids.W2, lines: [{ product_id: ids.products[0], qty: 80 }] } });
  await req(`/api/admin/requisitions/${r.json.id}/approve`, { method: 'POST', s: mgr, body: {} });
  const res = await Promise.all([1, 2, 3].map(() => req(`/api/admin/requisitions/${r.json.id}/issue`, { method: 'POST', s: sk, body: {} })));
  assert.equal(res.filter(x => x.status === 200).length, 1, res.map(x => x.status).join(','));
  assert.equal(st.balanceAt(db, ids.products[0], ids.W2), 0);
});
test('quotation print page: escaped values, only for roles with quotes:view', async () => {
  const s = await as('sales');
  await req('/api/admin/customers', { method: 'POST', s, body: { id: ids.C2, name: '<script>alert(1)</script>', phone: '0812223333' } });
  const q = await req('/api/admin/quotes', { method: 'POST', s, body: { customer_id: ids.C2, lines: [{ description: '<img src=x onerror=alert(1)>', qty: 1, unit_price: 10 }] } });
  const page = await req(`/admin/quotes/${q.json.id}/print`, { s });
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.text, /<script>alert|<img src=x/);
  assert.match(page.text, /&lt;script&gt;/);
  assert.equal((await req(`/admin/quotes/${q.json.id}/print`)).status, 302, 'not signed in → sign-in page');
});
test('photos: fake image refused; unpublished photo hidden from the public', async () => {
  const s = await as('sales');
  const fake = 'data:image/png;base64,' + Buffer.from('<?php echo 1; ?>').toString('base64');
  assert.equal((await req('/api/admin/portfolio', { method: 'POST', s, body: { image: fake, service: 'cctv', title: 'x' } })).status, 400);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const ok = await req('/api/admin/portfolio', { method: 'POST', s, body: { image: png, service: 'cctv', title: 'งานจริง', published: false } });
  assert.equal(ok.status, 200);
  const media = db.prepare('SELECT media_id FROM portfolio WHERE id=?').get(ok.json.id).media_id;
  assert.equal((await req('/media/' + media)).status, 404);
  assert.equal((await req('/media/' + media, { s })).status, 200);
  await req('/api/admin/portfolio/' + ok.json.id, { method: 'POST', s, body: { published: true } });
  assert.equal((await req('/media/' + media)).status, 200);
});
test('one-time password must be changed first; 5 wrong passwords lock the account', async () => {
  const f = await as('fresh', 'Temp-Router-2026');
  const r = await req('/api/admin/dashboard', { s: f });
  assert.equal(r.status, 403); assert.equal(r.json.must_change, true);
  assert.equal((await req('/api/auth/password', { method: 'POST', s: f, body: { current: 'Temp-Router-2026', next: 'password12345' } })).status, 400);
  assert.equal((await req('/api/auth/password', { method: 'POST', s: f, body: { current: 'Temp-Router-2026', next: 'Blue-Router-Cable-42' } })).status, 200);
  assert.equal((await req('/api/admin/dashboard', { s: f })).status, 200);
  for (let i = 0; i < 5; i++) await req('/api/auth/login', { method: 'POST', body: { username: 'fresh', password: 'nope' + i } });
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { username: 'fresh', password: 'Blue-Router-Cable-42' } })).status, 429);
});
test('CSV export has the sheet headers and is logged', async () => {
  const r = await req('/api/admin/export/' + encodeURIComponent('ทะเบียนราคา') + '.csv', { s: await as('owner') });
  assert.equal(r.status, 200);
  assert.match(r.text.split('\r\n')[0], /^﻿?เลขที่ใบเสนอราคา,วันที่,ลูกค้า,โครงการ,สถานะ,รวมก่อนภาษี,อัตรา VAT,ยอดสุทธิ/);
  assert.ok(db.prepare("SELECT 1 FROM audit WHERE action='ส่งออก CSV'").get());
});
test('first owner on a new server: setup code required, works once, then closed', async () => {
  const db2 = openDb();
  const s2 = http.createServer(createApp({ db: db2, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error() {} }, setupCode: 'test-setup-code' }));
  await new Promise(r => s2.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s2.address().port}`;
  const post = body => fetch(url + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await (await fetch(url + '/api/auth/me')).json()).setup, true);
  assert.equal((await post({ code: 'wrong', username: 'sun', password: 'Lagoon-Router-2026' })).status, 403);
  const ok = await post({ code: 'test-setup-code', name: 'คุณซัน', username: 'sun', password: 'Lagoon-Router-2026' });
  assert.equal(ok.status, 200);
  const me = await ok.json();
  assert.deepEqual([me.user.role, me.user.employee_id, me.user.must_change], ['owner', 'E-0001', false]);
  assert.equal((await post({ code: 'test-setup-code', username: 'other', password: 'Lagoon-Router-2026' })).status, 404, 'closed once an account exists');
  s2.close();
});
