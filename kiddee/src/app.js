// One request handler: the customer site (/), the team back office (/admin) and their JSON APIs.
// Team API checks, in order: signed in → password changed → same origin + CSRF (changes) → permission → handler.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { securityHeaders, json, send, readJson, parseCookies, cookie, staticFiles, serveStatic } from './http.js';
import * as auth from './auth.js';
import * as bk from './booking.js';
import * as cat from './catalog.js';
import { getSettings, BOOKING_STATUS, PAYMENT_STATUS } from './db.js';
import { UserError, fail, bkkDate, ymd, M } from './util.js';

const route = (method, path, perm, fn, opt = {}) => ({ method, perm, fn, ...opt,
  re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[A-Za-z0-9_-]{1,40})') + '$') });

export function createApp({ db, publicDir, secure = false, trustProxy = false, log = console, setupCode = '', now = () => Date.now(), limits = {} }) {
  const files = staticFiles(publicDir), sw = serviceWorker(files);
  const L = {
    login: new auth.Limiter(20, 15 * 60_000), setup: new auth.Limiter(10, 15 * 60_000),
    book: new auth.Limiter(12, 3600_000), bookDay: new auth.Limiter(2000, 24 * 3600_000),
    lookup: new auth.Limiter(30, 15 * 60_000), avail: new auth.Limiter(600, 15 * 60_000)
  };
  for (const [k, n] of Object.entries(limits)) L[k].max = n; // tests only
  let secret = db.prepare("SELECT value FROM meta WHERE key='ip_secret'").get()?.value;
  if (!secret) { secret = randomBytes(32).toString('hex'); db.prepare("INSERT INTO meta(key,value) VALUES('ip_secret',?)").run(secret); }
  const ipHash = ip => createHmac('sha256', secret).update(ip).digest('hex').slice(0, 24); // the log never keeps raw IP addresses
  const cname = auth.cookieName(secure);
  const noUsers = () => !db.prepare('SELECT 1 FROM users LIMIT 1').get();
  const limit = (lim, key) => { if (!lim.hit(key)) fail(M('ส่งคำขอบ่อยเกินไป กรุณารอสักครู่', 'Too many requests. Please wait a moment'), 429); };
  const startSession = (res, token, ip) => {
    res.setHeader('Set-Cookie', cookie(cname, token, { maxAge: Math.floor(auth.MAX_MS / 1000), secure }));
    return auth.me(auth.sessionFor(db, token, { ipHash: ipHash(ip) }));
  };
  const myJob = (actor, id) => {
    const b = bk.getBooking(db, id) || fail('ไม่พบการจอง', 404);
    if (actor.role === 'driver' && b.driver_id !== actor.driverId) fail('ไม่ใช่งานของคุณ', 403);
    return b;
  };
  // drivers see their trips without prices or payment references
  const forDriver = b => { const { price_thb, payment_ref, email, created_by, consent_at, ...rest } = b; return rest; };

  /* ---------- public (customer site) ---------- */
  const PUBLIC = [
    route('GET', '/api/public/catalog', null, () => bk.catalog(db, now())),
    route('GET', '/api/public/availability', null, ({ query, ip }) => {
      limit(L.avail, ipHash(ip));
      return bk.availability(db, { date: query.get('date'), package_id: query.get('package'), passengers: query.get('passengers'), driver: query.get('driver') || 'any' }, { now: now() });
    }),
    route('POST', '/api/public/bookings', null, ({ body, ip }) => {
      if (body.website) fail(M('ส่งไม่สำเร็จ กรุณาลองใหม่', 'Could not send. Please try again')); // hidden field: bots fill it
      limit(L.book, ipHash(ip)); limit(L.bookDay, 'all');
      const { booking, replay } = bk.createBooking(db, { ...body, ipHash: ipHash(ip) }, { now: now() });
      return { booking: bk.publicView(db, booking), replay };
    }, { limit: 16 * 1024 }),
    route('POST', '/api/public/lookup', null, ({ body, ip }) => {
      limit(L.lookup, ipHash(ip));
      return { booking: bk.publicView(db, bk.findForCustomer(db, body.booking_id, body.phone, now())) };
    }, { limit: 4096 }),
    route('POST', '/api/public/bookings/:id/payment', null, ({ params, body, ip }) => {
      limit(L.lookup, ipHash(ip));
      return { booking: bk.publicView(db, bk.customerPayment(db, params.id, body.phone, body.ref, { now: now(), ipHash: ipHash(ip) })) };
    }, { limit: 4096 }),
    route('POST', '/api/public/bookings/:id/cancel', null, ({ params, body, ip }) => {
      limit(L.lookup, ipHash(ip));
      return { booking: bk.publicView(db, bk.customerCancel(db, params.id, body.phone, { now: now(), ipHash: ipHash(ip) })) };
    }, { limit: 4096 })
  ];

  /* ---------- sign-in ---------- */
  const AUTH = [
    route('POST', '/api/auth/login', null, ({ body, ip, res }) =>
      startSession(res, auth.login(db, { username: body.username, password: body.password, ip, ipHash: ipHash(ip), limiter: L.login }), ip), { public: true, limit: 4096 }),
    route('POST', '/api/auth/logout', null, ({ actor, res }) => { auth.logout(db, actor); res.setHeader('Set-Cookie', cookie(cname, '', { maxAge: 0, secure })); return { ok: true }; }, { duringChange: true }),
    route('GET', '/api/auth/me', null, ({ req, ip }) => {
      const a = auth.sessionFor(db, parseCookies(req)[cname], { ipHash: ipHash(ip) });
      return a ? auth.me(a) : { signed_in: false, setup: !!setupCode && noUsers() };
    }, { public: true }),
    // first start on a server: the owner proves they control the hosting with the setup code (KD_SETUP_CODE)
    route('POST', '/api/setup', null, ({ body, ip, res }) => {
      if (!setupCode || !noUsers()) fail('ไม่พบ', 404);
      limit(L.setup, ip);
      const a = Buffer.from(String(body.code || '').trim()), b = Buffer.from(setupCode);
      if (a.length !== b.length || !timingSafeEqual(a, b)) fail('รหัสตั้งค่าไม่ถูกต้อง', 403);
      auth.createUser(db, { username: 'ตั้งค่าครั้งแรก' }, { username: body.username, name: body.name, role: 'owner', password: body.password, mustChange: false });
      return startSession(res, auth.login(db, { username: body.username, password: body.password, ip, ipHash: ipHash(ip), limiter: L.login }), ip);
    }, { public: true, limit: 4096 }),
    route('POST', '/api/auth/password', null, ({ actor, body }) => { auth.changePassword(db, actor, body.current, body.next); return { ok: true }; }, { duringChange: true, limit: 4096 })
  ];

  /* ---------- team ---------- */
  const ADMIN = [
    route('GET', '/api/admin/meta', null, () => ({ booking_status: BOOKING_STATUS, payment_status: PAYMENT_STATUS, labels: bk.LABELS, moves: { booking: bk.BOOKING_MOVES, payment: bk.PAYMENT_MOVES },
      today: bkkDate(now()), role_label: auth.ROLE_LABEL })),
    route('GET', '/api/admin/dashboard', 'dashboard', ({ query }) => bk.dashboard(db, query.get('date') ? ymd(query.get('date')) : bkkDate(now()), now())),
    route('GET', '/api/admin/bookings', 'bookings:view', ({ query }) => bk.listBookings(db, Object.fromEntries(['q', 'status', 'payment', 'from', 'to', 'driver'].map(k => [k, query.get(k) || ''])), now())),
    route('GET', '/api/admin/bookings/:id', ['bookings:view', 'jobs:own'], ({ actor, params }) => {
      const b = myJob(actor, params.id);
      if (actor.role === 'driver') return forDriver(b);
      return { ...b, history: db.prepare("SELECT at,username,action,detail FROM audit WHERE entity='booking' AND entity_id=? ORDER BY id DESC LIMIT 50").all(b.booking_id) };
    }),
    route('GET', '/api/admin/availability', 'bookings:edit', ({ query }) => bk.availability(db, { date: query.get('date'), package_id: query.get('package'), passengers: query.get('passengers'), driver: query.get('driver') || 'any' }, { now: now(), staff: true })),
    route('POST', '/api/admin/bookings', 'bookings:edit', ({ actor, body }) => bk.createBooking(db, body, { actor, now: now() }), { limit: 16 * 1024 }),
    route('POST', '/api/admin/bookings/:id/status', ['bookings:edit', 'jobs:own'], ({ actor, params, body }) => {
      const b = myJob(actor, params.id);
      if (actor.role === 'driver') {
        const ok = { confirmed: ['in_progress', 'no_show'], in_progress: ['completed'] }[b.booking_status] || [];
        if (!ok.includes(body.booking_status)) fail('คนขับเปลี่ยนได้เฉพาะ เริ่มทริป / จบทริป / ลูกค้าไม่มา', 403);
        return forDriver(bk.setBookingStatus(db, actor, b.booking_id, body.booking_status, body.reason, { now: now() }));
      }
      return bk.setBookingStatus(db, actor, b.booking_id, body.booking_status, body.reason, { now: now() });
    }, { limit: 4096 }),
    route('POST', '/api/admin/bookings/:id/payment', 'payments:edit', ({ actor, params, body }) => bk.setPaymentStatus(db, actor, params.id, body.payment_status, body.ref, { now: now() }), { limit: 4096 }),
    route('POST', '/api/admin/bookings/:id/assign', 'bookings:edit', ({ actor, params, body }) => bk.assign(db, actor, params.id, body, { now: now() }), { limit: 4096 }),
    route('GET', '/api/admin/my-jobs', 'jobs:own', ({ actor, query }) => {
      if (!actor.driverId) return { jobs: [] };
      const from = query.get('from') ? ymd(query.get('from')) : bkkDate(now());
      return { driver_id: actor.driverId, jobs: bk.listBookings(db, { driver: actor.driverId, from }, now()).filter(b => ['pending', 'confirmed', 'in_progress', 'completed'].includes(b.booking_status)).reverse().map(forDriver) };
    }),
    route('GET', '/api/admin/catalog', 'catalog:view', () => cat.listAll(db)),
    route('POST', '/api/admin/catalog/:kind', 'catalog:edit', ({ actor, params, body }) => cat.save(db, actor, params.kind, body), { limit: 8192 }),
    route('GET', '/api/admin/settings', 'settings:edit', () => getSettings(db)),
    route('POST', '/api/admin/settings', 'settings:edit', ({ actor, body }) => cat.saveSettings(db, actor, body), { limit: 8192 }),
    route('GET', '/api/admin/users', 'users:edit', () => auth.listUsers(db)),
    route('POST', '/api/admin/users', 'users:edit', ({ actor, body }) => auth.createUser(db, actor, { ...body, password: undefined }), { limit: 4096 }),
    route('POST', '/api/admin/users/:id', 'users:edit', ({ actor, params, body }) => auth.updateUser(db, actor, params.id, body), { limit: 4096 }),
    route('GET', '/api/admin/audit', 'audit:view', ({ query }) => db.prepare('SELECT id,at,username,action,entity,entity_id,detail FROM audit ORDER BY id DESC LIMIT ?').all(Math.min(1000, Number(query.get('limit')) || 300))),
    route('GET', '/api/admin/export/bookings.csv', 'export', ({ res }) => send(res, 200, bk.bookingsCsv(db, now()), 'text/csv; charset=utf-8',
      { 'Content-Disposition': `attachment; filename="kiddee-bookings-${bkkDate(now())}.csv"` }))
  ];
  const ROUTES = [...PUBLIC, ...AUTH, ...ADMIN];

  return async function handler(req, res) {
    const started = Date.now();
    securityHeaders(res, { secure });
    // behind a proxy (Render): the last X-Forwarded-For entry is the one the proxy added
    const ip = (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean).pop()) || req.socket.remoteAddress || '';
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'Bad request', 'text/plain; charset=utf-8'); }
    const path = url.pathname;
    try {
      if (path === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');
      if (path === '/sw.js') return send(res, 200, sw, 'text/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' });
      if (path.length > 300) fail('ไม่พบ', 404);
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD, POST'); fail('ไม่รองรับ', 405); }
      if (!path.startsWith('/api/')) {
        if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, files, path)) return;
        return send(res, 404, files.get('/404.html')?.body || 'Not found', 'text/html; charset=utf-8');
      }
      let r = null, params = {};
      for (const x of ROUTES) { if (x.method !== (req.method === 'HEAD' ? 'GET' : req.method)) continue; const m = x.re.exec(path); if (m) { r = x; params = m.groups || {}; break; } }
      if (!r) fail(M('ไม่พบ', 'Not found'), 404);
      const isPublic = PUBLIC.includes(r) || r.public;
      let actor = null;
      if (!isPublic) {
        actor = auth.sessionFor(db, parseCookies(req)[cname], { ipHash: ipHash(ip) });
        if (!actor) fail('กรุณาเข้าสู่ระบบ', 401);
        if (actor.mustChange && !r.duringChange) throw Object.assign(new UserError('กรุณาเปลี่ยนรหัสผ่านก่อนใช้งาน', 403), { mustChange: true });
      }
      if (req.method === 'POST') {
        if (!auth.sameOrigin(req, secure)) fail(M('คำขอถูกปฏิเสธ', 'Request refused'), 403);
        if (actor && !auth.csrfOk(actor, req.headers['x-csrf-token'])) fail('หน้านี้หมดอายุ กรุณาโหลดใหม่', 403);
      }
      if (actor && r.perm && !(Array.isArray(r.perm) ? r.perm : [r.perm]).some(p => actor.perms.has(p))) fail('ไม่มีสิทธิ์ใช้งานส่วนนี้', 403);
      const body = req.method === 'POST' ? await readJson(req, r.limit || 16 * 1024) : {};
      const out = await r.fn({ actor, body, params, query: url.searchParams, req, res, ip });
      if (!res.headersSent) json(res, 200, out === undefined ? { ok: true } : out);
    } catch (e) {
      let status = e.status || 500, th = e.expose ? e.th : 'เกิดข้อผิดพลาด กรุณาลองใหม่', en = e.expose ? e.en : 'Something went wrong. Please try again';
      if (!e.expose && /constraint|FOREIGN KEY|CHECK/i.test(String(e.message))) { status = 400; th = 'ข้อมูลไม่ถูกต้องหรืออ้างอิงข้อมูลที่ไม่มีอยู่'; en = 'Invalid data'; }
      if (status >= 500) log.error('[error]', req.method, path, e.stack || e);
      json(res, status, { error: th, error_en: en, ...(e.code ? { code: e.code } : {}), ...(e.mustChange ? { must_change: true } : {}) });
    } finally {
      if (process.env.ACCESS_LOG !== '0' && !path.startsWith('/assets/')) log.log(new Date().toISOString(), req.method, path, res.statusCode, (Date.now() - started) + 'ms');
    }
  };
}

/** Offline start for both apps: keeps the page shells and assets, never API answers (they hold customer data). */
function serviceWorker(files) {
  const shell = ['/', '/admin', ...[...files.keys()].filter(k => k.startsWith('/assets/') && !k.endsWith('.txt'))];
  const version = createHmac('sha256', 'sw').update(shell.map(k => k + (files.get(k)?.etag || '')).join('|')).digest('hex').slice(0, 12);
  return `// KIDDEE Samui Journey — ${version}
const CACHE = 'kd-${version}', SHELL = ${JSON.stringify(shell)};
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('kd-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(fetch(e.request).catch(() => caches.match(u.pathname.startsWith('/admin') ? '/admin' : '/'))); return; }
  if (SHELL.includes(u.pathname)) e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
`;
}
