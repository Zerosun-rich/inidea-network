// Running on a hosting service: first-run owner setup, health check, installable staff app, client IP behind the proxy.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const CODE = 'S3tup-Code-From-Render-Dashboard-0123456789ab';
async function start(opts = {}) {
  const db = openDb(':memory:');
  const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error() {} }, setupCode: CODE, ...opts }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (path, { method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
  return { db, base, req, close: () => new Promise(r => server.close(r)) };
}

test('first start: the owner makes their own account with the setup code, once', async () => {
  const t = await start();
  try {
    assert.deepEqual((await t.req('/api/auth/me')).data, { signed_in: false, setup: true });
    const bad = await t.req('/api/setup', { method: 'POST', body: { code: 'guess', username: 'owner', password: 'Owner-Pass-2569!' } });
    assert.equal(bad.status, 403); assert.match(bad.data.error, /INI_SETUP_CODE/);
    assert.equal((await t.req('/api/setup', { method: 'POST', body: { code: CODE, username: 'owner', password: 'short' } })).status, 400, 'password rules apply');
    const ok = await t.req('/api/setup', { method: 'POST', body: { code: CODE, username: 'Somchai.Owner', password: 'Owner-Pass-2569!' } });
    assert.equal(ok.status, 200); assert.equal(ok.data.user.role, 'owner'); assert.equal(ok.data.user.must_change, false);
    assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    const cookie = ok.headers.get('set-cookie').split(';')[0];
    assert.equal((await t.req('/api/auth/me', { headers: { cookie } })).data.user.username, 'somchai.owner', 'signed in straight away');
    assert.equal((await t.req('/api/setup', { method: 'POST', body: { code: CODE, username: 'thief', password: 'Owner-Pass-2569!' } })).status, 404, 'only while no account exists');
    assert.deepEqual((await t.req('/api/auth/me')).data, { signed_in: false });
    assert.equal(t.db.prepare('SELECT COUNT(*) n FROM users').get().n, 1);
    const audit = t.db.prepare("SELECT action FROM audit WHERE action='เพิ่มบัญชีผู้ใช้'").get();
    assert.ok(audit);
  } finally { await t.close(); }
});

test('without a setup code there is no setup page; cross-site posts are refused; tries are limited', async () => {
  const t = await start({ setupCode: '' });
  try {
    assert.deepEqual((await t.req('/api/auth/me')).data, { signed_in: false });
    assert.equal((await t.req('/api/setup', { method: 'POST', body: { code: '', username: 'owner', password: 'Owner-Pass-2569!' } })).status, 404);
  } finally { await t.close(); }
  const u = await start();
  try {
    assert.equal((await u.req('/api/setup', { method: 'POST', headers: { origin: 'https://evil.example' }, body: { code: CODE, username: 'owner', password: 'Owner-Pass-2569!' } })).status, 403);
    for (let i = 0; i < 10; i++) await u.req('/api/setup', { method: 'POST', body: { code: 'wrong' + i, username: 'owner', password: 'Owner-Pass-2569!' } });
    assert.equal((await u.req('/api/setup', { method: 'POST', body: { code: CODE, username: 'owner', password: 'Owner-Pass-2569!' } })).status, 429, '10 tries per 15 minutes');
  } finally { await u.close(); }
});

test('health check, installable staff app (manifest, icons, service worker that never stores API answers)', async () => {
  const t = await start();
  try {
    const h = await t.req('/healthz'); assert.equal(h.status, 200); assert.equal(h.data, 'ok');
    const m = await t.req('/manifest.webmanifest');
    assert.equal(m.status, 200); assert.match(m.headers.get('content-type'), /application\/manifest\+json/);
    assert.equal(m.data.start_url, '/admin'); assert.ok(m.data.icons.some(i => i.purpose === 'maskable'));
    for (const i of m.data.icons) assert.equal((await fetch(t.base + i.src)).status, 200, i.src);
    const sw = await t.req('/sw.js');
    assert.equal(sw.status, 200); assert.match(sw.headers.get('content-type'), /javascript/); assert.equal(sw.headers.get('cache-control'), 'no-cache');
    assert.match(sw.data, /pathname\.startsWith\('\/api\/'\)/);
    const shell = JSON.parse(/SHELL = (\[.*?\]);/.exec(sw.data)[1]);
    assert.ok(shell.includes('/admin') && shell.includes('/assets/admin/app.js') && !shell.some(p => p.startsWith('/api/')));
    for (const p of shell) assert.equal((await fetch(t.base + p)).status, 200, p);
    const admin = await t.req('/admin');
    assert.match(admin.data, /<link rel="manifest" href="\/manifest\.webmanifest">/);
    assert.match(admin.headers.get('content-security-policy'), /manifest-src 'self'/);
  } finally { await t.close(); }
});

test('behind the hosting proxy the client IP is the address the proxy added (the last one), not one a visitor typed', async () => {
  const t = await start({ trustProxy: true, setupCode: '' });
  try {
    // the sign-in limiter counts per IP: 20 tries / 15 min — a forged first X-Forwarded-For must not reset it
    for (let i = 0; i < 20; i++) await t.req('/api/auth/login', { method: 'POST', headers: { 'x-forwarded-for': `10.0.0.${i}, 203.0.113.7` }, body: { username: 'x', password: 'y' } });
    const r = await t.req('/api/auth/login', { method: 'POST', headers: { 'x-forwarded-for': '10.9.9.9, 203.0.113.7' }, body: { username: 'x', password: 'y' } });
    assert.equal(r.status, 429);
    const other = await t.req('/api/auth/login', { method: 'POST', headers: { 'x-forwarded-for': '10.0.0.1, 198.51.100.4' }, body: { username: 'x', password: 'y' } });
    assert.equal(other.status, 401, 'another real client is not blocked');
  } finally { await t.close(); }
});
