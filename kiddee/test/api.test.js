// HTTP level: security headers, sign-in, CSRF, same-origin, roles, concurrent bookings and double taps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';

const NOW = Date.parse('2026-11-30T08:00:00+07:00');
const PW = 'Correct-Horse-77';
let server, base, db;
before(async () => {
  db = openDb();
  createUser(db, null, { username: 'owner', role: 'owner', password: PW, mustChange: false });
  createUser(db, null, { username: 'disp', role: 'dispatcher', password: PW, mustChange: false });
  createUser(db, null, { username: 'drv', role: 'driver', driver_id: 'D01', password: PW, mustChange: false });
  createUser(db, null, { username: 'fresh', role: 'dispatcher', password: PW }); // must change at first sign-in
  const app = createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error() {} }, now: () => NOW, limits: { book: 100 } });
  server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const req = async (path, { method = 'GET', body, cookie, csrf, origin, type = 'application/json', raw } = {}) => {
  const headers = {};
  if (body !== undefined || raw) headers['content-type'] = type;
  if (cookie) headers.cookie = cookie;
  if (csrf) headers['x-csrf-token'] = csrf;
  if (origin) headers.origin = origin;
  const res = await fetch(base + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, headers: res.headers, json, text };
};
const signIn = async (username, password = PW) => {
  const r = await req('/api/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { cookie: r.headers.get('set-cookie').split(';')[0], csrf: r.json.csrf, setCookie: r.headers.get('set-cookie') };
};
const booking = (o = {}) => ({ package_id: 'P3', place_ids: ['L01'], date: '2026-12-01', time: '09:00', driver: 'any', passengers: 1, name: 'API test',
  phone: '0812345678', pickup: 'Hotel', consent: true, quoted_price: 1500, ...o });

test('security headers on pages and API', async () => {
  for (const p of ['/', '/admin', '/api/public/catalog']) {
    const r = await req(p);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
  }
  assert.equal((await req('/api/public/catalog')).headers.get('cache-control'), 'no-store');
});

test('only files under public/ are served; no path tricks', async () => {
  for (const p of ['/../src/db.js', '/assets/../../src/db.js', '/%2e%2e/src/db.js', '/data/kiddee.sqlite', '/package.json']) {
    const r = await req(p);
    assert.equal(r.status, 404, p);
    assert.doesNotMatch(r.text, /DatabaseSync|CREATE TABLE/);
  }
});

test('public catalog carries no staff data', async () => {
  const r = await req('/api/public/catalog');
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.text, /"phone":"0|user_id|username|"pass"|password|csrf/);
});

test('the team API needs a session; changes need CSRF and the same origin', async () => {
  assert.equal((await req('/api/admin/bookings')).status, 401);
  const s = await signIn('owner');
  assert.match(s.setCookie, /HttpOnly/);
  assert.match(s.setCookie, /SameSite=Strict/);
  assert.equal((await req('/api/admin/bookings', { cookie: s.cookie })).status, 200);
  const body = { vehicle_id: 'EV04', seats: 3 };
  assert.equal((await req('/api/admin/catalog/fleet', { method: 'POST', body, cookie: s.cookie })).status, 403, 'no CSRF token');
  assert.equal((await req('/api/admin/catalog/fleet', { method: 'POST', body, cookie: s.cookie, csrf: 'x'.repeat(32) })).status, 403, 'wrong CSRF token');
  assert.equal((await req('/api/admin/catalog/fleet', { method: 'POST', body, cookie: s.cookie, csrf: s.csrf, origin: 'https://evil.example' })).status, 403, 'other origin');
  const ok = await req('/api/admin/catalog/fleet', { method: 'POST', body: { ...body, active: false }, cookie: s.cookie, csrf: s.csrf, origin: base });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('a cross-site form cannot create bookings; wrong content types and big bodies are refused', async () => {
  assert.equal((await req('/api/public/bookings', { method: 'POST', body: booking({ phone: '0800000009' }), origin: 'https://evil.example' })).status, 403);
  assert.equal((await req('/api/public/bookings', { method: 'POST', raw: 'a=1', type: 'application/x-www-form-urlencoded' })).status, 415);
  assert.equal((await req('/api/public/bookings', { method: 'POST', raw: JSON.stringify({ note: 'x'.repeat(40_000) }) })).status, 413);
  assert.equal((await req('/api/public/bookings', { method: 'POST', body: booking({ website: 'http://spam' }) })).status, 400, 'honeypot');
});

test('roles: dispatcher has no users/settings; driver sees only own jobs and no prices', async () => {
  const d = await signIn('disp');
  assert.equal((await req('/api/admin/users', { cookie: d.cookie })).status, 403);
  assert.equal((await req('/api/admin/settings', { cookie: d.cookie })).status, 403);
  const made = await req('/api/admin/bookings', { method: 'POST', cookie: d.cookie, csrf: d.csrf, origin: base,
    body: booking({ date: '2026-12-02', time: '10:00', driver: 'D01', phone: '0855555555' }) });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const other = await req('/api/admin/bookings', { method: 'POST', cookie: d.cookie, csrf: d.csrf, origin: base,
    body: booking({ date: '2026-12-02', time: '10:00', driver: 'D02', phone: '0866666666' }) });
  const v = await signIn('drv');
  assert.equal((await req('/api/admin/bookings', { cookie: v.cookie })).status, 403);
  assert.equal((await req('/api/admin/dashboard', { cookie: v.cookie })).status, 403);
  const mine = await req('/api/admin/my-jobs?from=2026-12-02', { cookie: v.cookie });
  assert.equal(mine.json.jobs.length, 1);
  assert.ok(!('price_thb' in mine.json.jobs[0]) && !('payment_ref' in mine.json.jobs[0]));
  assert.equal((await req('/api/admin/bookings/' + other.json.booking.booking_id, { cookie: v.cookie })).status, 403, 'someone else\'s trip');
  const own = await req('/api/admin/bookings/' + made.json.booking.booking_id, { cookie: v.cookie });
  assert.equal(own.status, 200);
  assert.ok(!('price_thb' in own.json));
  assert.equal((await req(`/api/admin/bookings/${made.json.booking.booking_id}/payment`, { method: 'POST', cookie: v.cookie, csrf: v.csrf, origin: base, body: { payment_status: 'paid' } })).status, 403);
});

test('an account with a one-time password must change it before using anything', async () => {
  const s = await signIn('fresh');
  const r = await req('/api/admin/bookings', { cookie: s.cookie });
  assert.equal(r.status, 403);
  assert.equal(r.json.must_change, true);
  assert.equal((await req('/api/auth/password', { method: 'POST', cookie: s.cookie, csrf: s.csrf, origin: base, body: { current: PW, next: 'password12345' } })).status, 400, 'too easy');
  assert.equal((await req('/api/auth/password', { method: 'POST', cookie: s.cookie, csrf: s.csrf, origin: base, body: { current: PW, next: 'Blue-Lagoon-Ferry-42' } })).status, 200);
  assert.equal((await req('/api/admin/bookings', { cookie: s.cookie })).status, 200);
});

test('5 wrong passwords lock the account for 15 minutes', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await req('/api/auth/login', { method: 'POST', body: { username: 'drv', password: 'wrong-' + i } })).status, 401);
  const r = await req('/api/auth/login', { method: 'POST', body: { username: 'drv', password: PW } });
  assert.equal(r.status, 429);
  db.prepare("UPDATE users SET locked_until=0 WHERE username='drv'").run();
});

test('10 people booking the same driver and time at once: exactly one wins', async () => {
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => req('/api/public/bookings', { method: 'POST',
    body: booking({ date: '2026-12-03', time: '11:00', driver: 'D02', phone: '08700000' + String(i).padStart(2, '0'), idem_key: 'race-key-' + 'x'.repeat(10) + i }) })));
  assert.equal(rs.filter(r => r.status === 200).length, 1, rs.map(r => r.status).join(','));
  assert.ok(rs.filter(r => r.status === 409).every(r => r.json.code === 'slot_taken' && r.json.error_en));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE driver_id='D02' AND start_ms=?").get(Date.parse('2026-12-03T11:00:00+07:00')).n, 1);
});

test('the booking rate limit per visitor exists', async () => {
  const db2 = openDb();
  const app = createApp({ db: db2, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error() {} }, now: () => NOW, limits: { book: 2 } });
  const s2 = http.createServer(app); await new Promise(r => s2.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${s2.address().port}/api/public/bookings`;
  const post = i => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(booking({ time: '1' + i + ':00', phone: '081000000' + i })) }).then(r => r.status);
  assert.deepEqual([await post(0), await post(1), await post(2)], [200, 200, 429]);
  s2.close();
});

test('a double tap (same key sent twice at once) makes one booking', async () => {
  const body = booking({ date: '2026-12-04', time: '14:00', phone: '0811122233', idem_key: 'double-tap-key-123456' });
  const [a, b] = await Promise.all([req('/api/public/bookings', { method: 'POST', body }), req('/api/public/bookings', { method: 'POST', body })]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(a.json.booking.booking_id, b.json.booking.booking_id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE phone='0811122233'").get().n, 1);
});

test('customer flow over HTTP: lookup needs the phone, payment reference, errors in both languages', async () => {
  const made = await req('/api/public/bookings', { method: 'POST', body: booking({ date: '2026-12-05', phone: '0844444444', lang: 'en' }) });
  const id = made.json.booking.booking_id;
  assert.ok(!('phone' in made.json.booking));
  const wrong = await req('/api/public/lookup', { method: 'POST', body: { booking_id: id, phone: '0800000000' } });
  assert.equal(wrong.status, 404);
  assert.ok(wrong.json.error && wrong.json.error_en);
  const pay = await req(`/api/public/bookings/${id}/payment`, { method: 'POST', body: { phone: '084 444 4444', ref: 'PP-123456' } });
  assert.equal(pay.json.booking.payment_status, 'awaiting_review');
  assert.equal(pay.json.booking.payment_ref, '••••3456');
  assert.equal((await req('/api/public/availability?date=2026-12-05&package=P3&passengers=9')).status, 400);
});
