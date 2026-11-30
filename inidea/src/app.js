// One request handler: the customer site (/), the team back office (/admin), the quotation print page and their JSON APIs.
// Team API checks, in order: signed in → password changed → same origin + CSRF (changes) → permission → handler → strip(cost/price).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { securityHeaders, json, send, readJson, parseCookies, cookie, staticFiles, serveStatic } from './http.js';
import * as auth from './auth.js';
import * as stock from './domain/stock.js';
import * as quotes from './domain/quotes.js';
import * as crm from './domain/crm.js';
import * as site from './domain/site.js';
import { getSettings, audit, PROJECT_STATUS, QUOTE_STATUS, REQ_STATUS, LEAD_STATUS, LINE_KIND, INSTALL_STATUS, EMP_STATUS, SERVICES, tx } from './db.js';
import { TABS, toCsv } from './sheets.js';
import { quoteHtml } from './print.js';
import { UserError, fail, text, bkkDate } from './util.js';

const route = (method, path, perm, fn, opt = {}) => ({ method, perm, fn, ...opt,
  re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[A-Za-z0-9_-]{1,40})') + '$') });

export function createApp({ db, publicDir, secure = false, trustProxy = false, log = console, setupCode = '', limits = {} }) {
  const files = staticFiles(publicDir), sw = serviceWorker(files);
  const L = { login: new auth.Limiter(20, 15 * 60_000), setup: new auth.Limiter(10, 15 * 60_000), survey: new auth.Limiter(5, 3600_000), surveyDay: new auth.Limiter(500, 86400_000) };
  for (const [k, n] of Object.entries(limits)) L[k].max = n; // tests only
  let secret = db.prepare("SELECT value FROM meta WHERE key='ip_secret'").get()?.value;
  if (!secret) { secret = randomBytes(32).toString('hex'); db.prepare("INSERT INTO meta(key,value) VALUES('ip_secret',?)").run(secret); }
  const ipHash = ip => createHmac('sha256', secret).update(ip).digest('hex').slice(0, 24);
  const cname = auth.cookieName(secure);
  const noUsers = () => !db.prepare('SELECT 1 FROM users LIMIT 1').get();
  const startSession = (res, token, ip) => { res.setHeader('Set-Cookie', cookie(cname, token, { maxAge: Math.floor(auth.MAX_MS / 1000), secure })); return auth.me(auth.sessionFor(db, token, { ipHash: ipHash(ip) })); };
  const can = (a, p) => a.perms.has(p);

  /* ---------- public: services, company contact, published photos, the survey form — never stock, prices or costs ---------- */
  const PUBLIC = [
    route('GET', '/api/public/site', null, () => ({ company: site.publicSettings(db), services: site.SERVICE_INFO,
      portfolio: site.listPortfolio(db, { publishedOnly: true }).map(({ id, service, title, caption, place, image }) => ({ id, service, title, caption, place, image })) })),
    route('POST', '/api/public/survey', null, ({ body, ip }) => {
      if (body.website || !(Number(body.elapsed) >= 2500)) fail('ส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'); // bots: hidden field filled, or sent in under 2.5 s
      if (!L.survey.hit(ipHash(ip)) || !L.surveyDay.hit('all')) fail('ส่งคำขอบ่อยเกินไป กรุณาโทรหาเราโดยตรง', 429);
      return { ok: true, id: crm.createLead(db, body, { ipHash: ipHash(ip) }) };
    }, { limit: 16 * 1024 }),
    route('GET', '/media/:id', null, ({ params, res, req }) => {
      const signedIn = !!auth.sessionFor(db, parseCookies(req)[cname]);
      const m = site.getMedia(db, params.id, { publicOnly: !signedIn }) || fail('ไม่พบรูป', 404);
      send(res, 200, Buffer.from(m.bytes), m.mime, { 'Cache-Control': signedIn ? 'private, max-age=600' : 'public, max-age=86400' });
    })
  ];

  /* ---------- sign-in ---------- */
  const AUTH = [
    route('POST', '/api/auth/login', null, ({ body, ip, res }) => startSession(res, auth.login(db, { username: body.username, password: body.password, ip, ipHash: ipHash(ip), limiter: L.login }), ip), { public: true, limit: 4096 }),
    route('POST', '/api/auth/logout', null, ({ actor, res }) => { auth.logout(db, actor); res.setHeader('Set-Cookie', cookie(cname, '', { maxAge: 0, secure })); return { ok: true }; }, { duringChange: true }),
    route('GET', '/api/auth/me', null, ({ req, ip }) => { const a = auth.sessionFor(db, parseCookies(req)[cname], { ipHash: ipHash(ip) }); return a ? auth.me(a) : { signed_in: false, setup: !!setupCode && noUsers() }; }, { public: true }),
    route('POST', '/api/setup', null, ({ body, ip, res }) => {
      if (!setupCode || !noUsers()) fail('ไม่พบ', 404);
      if (!L.setup.hit(ip)) fail('ลองหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
      const a = Buffer.from(String(body.code || '').trim()), b = Buffer.from(setupCode);
      if (a.length !== b.length || !timingSafeEqual(a, b)) fail('รหัสตั้งค่าไม่ถูกต้อง', 403);
      tx(db, () => {
        const e = crm.saveMaster(db, { username: 'ตั้งค่าครั้งแรก' }, 'employees', { name: text(body.name, { max: 100 }) || body.username, duty: 'เจ้าของ' });
        auth.createUser(db, { username: 'ตั้งค่าครั้งแรก' }, { username: body.username, role: 'owner', employee_id: e, password: body.password, mustChange: false });
      });
      return startSession(res, auth.login(db, { username: body.username, password: body.password, ip, ipHash: ipHash(ip), limiter: L.login }), ip);
    }, { public: true, limit: 4096 }),
    route('POST', '/api/auth/password', null, ({ actor, body }) => { auth.changePassword(db, actor, body.current, body.next); return { ok: true }; }, { duringChange: true, limit: 4096 })
  ];

  /* ---------- team ---------- */
  const R = (m, p, perm, fn, o) => route(m, '/api/admin' + p, perm, fn, o);
  const q = (query, keys) => Object.fromEntries(keys.map(k => [k, query.get(k) || '']));
  const ADMIN = [
    R('GET', '/meta', null, ({ actor }) => ({ today: bkkDate(), role_label: auth.ROLE_LABEL, project_status: PROJECT_STATUS, quote_status: QUOTE_STATUS, req_status: REQ_STATUS,
      lead_status: LEAD_STATUS, line_kind: LINE_KIND, install_status: INSTALL_STATUS, emp_status: EMP_STATUS, services: SERVICES, service_th: crm.SERVICE_TH, quote_moves: quotes.QUOTE_MOVES,
      categories: db.prepare('SELECT * FROM categories ORDER BY rowid').all(), locations: db.prepare('SELECT id,name,active FROM locations ORDER BY id').all(),
      employees: db.prepare("SELECT id,name,duty FROM employees WHERE status='ใช้งาน' ORDER BY id").all(),
      suppliers: can(actor, 'stock:receive') || can(actor, 'products:edit') ? db.prepare('SELECT id,name FROM suppliers ORDER BY id').all() : [],
      vat_rate: Number(getSettings(db).vat_rate) })),
    R('GET', '/dashboard', 'dash', ({ actor }) => dashboard(db, actor)),
    // survey requests
    R('GET', '/leads', 'leads:view', ({ query }) => crm.listLeads(db, q(query, ['status']))),
    R('POST', '/leads/:id', 'leads:edit', ({ actor, params, body }) => crm.updateLead(db, actor, params.id, body), { limit: 4096 }),
    R('POST', '/leads/:id/convert', 'leads:edit', ({ actor, params, body }) => crm.convertLead(db, actor, params.id, body), { limit: 4096 }),
    // customers & projects
    R('GET', '/customers', 'crm:view', ({ query }) => crm.listCustomers(db, q(query, ['q']))),
    R('GET', '/customers/:id', 'crm:view', ({ params }) => crm.getCustomer(db, params.id)),
    R('POST', '/customers', 'crm:edit', ({ actor, body }) => ({ id: crm.saveCustomer(db, actor, body) }), { limit: 8192 }),
    R('GET', '/projects', ['crm:view', 'projects:pick'], ({ actor, query }) => {
      const rows = crm.listProjects(db, { ...q(query, ['q', 'status']), open: query.get('open') === '1' });
      return can(actor, 'crm:view') ? rows : rows.map(({ id, name, customer_name, status, address }) => ({ id, name, customer_name, status, address }));
    }),
    R('GET', '/projects/:id', ['crm:view', 'projects:pick'], ({ actor, params }) => {
      const p = crm.getProject(db, params.id);
      if (!can(actor, 'quotes:view')) delete p.quotes;
      return p;
    }),
    R('POST', '/projects', 'crm:edit', ({ actor, body }) => ({ id: crm.saveProject(db, actor, body) }), { limit: 8192 }),
    // products & stock
    R('GET', '/products', 'stock:view', ({ query }) => stock.listProducts(db, { ...q(query, ['q', 'category', 'status']), inactive: query.get('inactive') === '1' })),
    R('GET', '/products/:id', 'stock:view', ({ params }) => stock.getProduct(db, params.id)),
    R('POST', '/products', 'products:edit', ({ actor, body }) => ({ id: stock.saveProduct(db, actor, body) }), { limit: 8192 }),
    R('GET', '/movements', 'stock:view', ({ query }) => stock.listMovements(db, q(query, ['product', 'doc', 'project']))),
    R('POST', '/receipts', 'stock:receive', ({ actor, body }) => ({ doc: stock.createReceipt(db, actor, body) }), { limit: 64 * 1024 }),
    // requisitions: technicians see their own; stock / managers see all
    R('GET', '/requisitions', ['req:create', 'req:all', 'req:approve'], ({ actor, query }) =>
      stock.listRequisitions(db, { ...q(query, ['status', 'project']), mine: can(actor, 'req:all') || can(actor, 'req:approve') ? null : actor.userId })),
    R('GET', '/requisitions/:id', ['req:create', 'req:all', 'req:approve'], ({ actor, params }) => {
      const r = stock.getRequisition(db, params.id);
      if (!can(actor, 'req:all') && !can(actor, 'req:approve') && r.requester_user !== actor.userId) fail('ไม่ใช่ใบเบิกของคุณ', 403);
      return r;
    }),
    R('POST', '/requisitions', 'req:create', ({ actor, body }) => ({ id: stock.createRequisition(db, actor, body) }), { limit: 32 * 1024 }),
    R('POST', '/requisitions/:id/approve', 'req:approve', ({ actor, params, body }) => stock.decideRequisition(db, actor, params.id, { approve: true, reason: body.reason }), { limit: 4096 }),
    R('POST', '/requisitions/:id/reject', 'req:approve', ({ actor, params, body }) => stock.decideRequisition(db, actor, params.id, { approve: false, reason: body.reason }), { limit: 4096 }),
    R('POST', '/requisitions/:id/issue', 'req:issue', ({ actor, params, body }) => stock.issueRequisition(db, actor, params.id, body), { limit: 32 * 1024 }),
    R('POST', '/requisitions/:id/cancel', ['req:create', 'req:approve'], ({ actor, params, body }) => stock.cancelRequisition(db, actor, params.id, body.reason), { limit: 4096 }),
    // quotations
    R('GET', '/quotes', 'quotes:view', ({ query }) => quotes.listQuotes(db, q(query, ['status', 'q', 'customer', 'project']))),
    R('GET', '/quotes/:id', 'quotes:view', ({ params }) => quotes.getQuote(db, params.id)),
    R('POST', '/quotes', 'quotes:edit', ({ actor, body }) => ({ id: quotes.saveQuote(db, actor, body) }), { limit: 128 * 1024 }),
    R('POST', '/quotes/:id/status', 'quotes:edit', ({ actor, params, body }) => quotes.setQuoteStatus(db, actor, params.id, body.status, body.note), { limit: 4096 }),
    R('POST', '/quotes/:id/copy', 'quotes:edit', ({ actor, params }) => ({ id: quotes.copyQuote(db, actor, params.id) })),
    // installed devices
    R('GET', '/installs', ['installs:edit', 'crm:view'], ({ query }) => crm.listInstalls(db, q(query, ['project', 'q']))),
    R('POST', '/installs', 'installs:edit', ({ actor, body }) => ({ id: crm.saveInstall(db, actor, body) }), { limit: 8192 }),
    // master data, website photos, people, settings, log, export
    R('GET', '/master/:kind', null, ({ params }) => crm.listMaster(db, params.kind)),
    R('POST', '/master/:kind', 'master:edit', ({ actor, params, body }) => ({ id: crm.saveMaster(db, actor, params.kind, body) }), { limit: 8192 }),
    R('GET', '/portfolio', 'portfolio:edit', () => site.listPortfolio(db)),
    R('POST', '/portfolio', 'portfolio:edit', ({ actor, body }) => ({ id: site.addPortfolio(db, actor, body) }), { limit: 2_200_000 }),
    R('POST', '/portfolio/:id', 'portfolio:edit', ({ actor, params, body }) => site.updatePortfolio(db, actor, params.id, body), { limit: 4096 }),
    R('GET', '/users', 'users:edit', () => auth.listUsers(db)),
    R('POST', '/users', 'users:edit', ({ actor, body }) => auth.createUser(db, actor, { ...body, password: undefined }), { limit: 4096 }),
    R('POST', '/users/:id', 'users:edit', ({ actor, params, body }) => auth.updateUser(db, actor, params.id, body), { limit: 4096 }),
    R('GET', '/settings', 'settings:edit', () => getSettings(db)),
    R('POST', '/settings', 'settings:edit', ({ actor, body }) => saveSettings(db, actor, body), { limit: 16 * 1024 }),
    R('GET', '/audit', 'audit:view', ({ query }) => db.prepare(`SELECT id,at,username,action,entity,entity_id,detail FROM audit ${query.get('entity') ? 'WHERE entity=? AND entity_id=?' : ''} ORDER BY id DESC LIMIT 500`)
      .all(...(query.get('entity') ? [query.get('entity'), query.get('id') || ''] : []))),
    R('GET', '/export', 'export', () => Object.entries(TABS).map(([tab, t]) => ({ tab, columns: t.headers.length, rows: t.rows(db).length })))
  ];
  const ROUTES = [...PUBLIC, ...AUTH, ...ADMIN];

  return async function handler(req, res) {
    const started = Date.now();
    securityHeaders(res, { secure });
    const ip = (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean).pop()) || req.socket.remoteAddress || '';
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'Bad request', 'text/plain; charset=utf-8'); }
    const path = url.pathname;
    try {
      if (path === '/healthz') return send(res, 200, 'ok', 'text/plain; charset=utf-8');
      if (path === '/sw.js') return send(res, 200, sw, 'text/javascript; charset=utf-8', { 'Cache-Control': 'no-cache' });
      if (path.length > 300) fail('ไม่พบ', 404);
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD, POST'); fail('ไม่รองรับ', 405); }
      const csv = /^\/api\/admin\/export\/(.+)\.csv$/.exec(path), print = /^\/admin\/quotes\/([A-Za-z0-9-]{1,30})\/print$/.exec(path);
      if (!path.startsWith('/api/') && !path.startsWith('/media/') && !print) {
        if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, files, path)) return;
        return send(res, 404, files.get('/404.html')?.body || 'ไม่พบหน้านี้', 'text/html; charset=utf-8');
      }
      let r = null, params = {};
      if (!csv && !print) for (const x of ROUTES) { if (x.method !== (req.method === 'HEAD' ? 'GET' : req.method)) continue; const m = x.re.exec(path); if (m) { r = x; params = m.groups || {}; break; } }
      if (!r && !csv && !print) fail('ไม่พบ', 404);
      const isPublic = r && (PUBLIC.includes(r) || r.public);
      let actor = null;
      if (!isPublic) {
        actor = auth.sessionFor(db, parseCookies(req)[cname], { ipHash: ipHash(ip) });
        if (!actor) { if (print) { res.writeHead(302, { Location: '/admin' }); return res.end(); } fail('กรุณาเข้าสู่ระบบ', 401); }
        if (actor.mustChange && !(r && r.duringChange)) throw Object.assign(new UserError('กรุณาเปลี่ยนรหัสผ่านก่อนใช้งาน', 403), { mustChange: true });
      }
      if (req.method === 'POST') {
        if (!auth.sameOrigin(req, secure)) fail('คำขอถูกปฏิเสธ', 403);
        if (actor && !auth.csrfOk(actor, req.headers['x-csrf-token'])) fail('หน้านี้หมดอายุ กรุณาโหลดใหม่', 403);
      }
      if (print) {
        if (!can(actor, 'quotes:view')) fail('ไม่มีสิทธิ์', 403);
        return send(res, 200, quoteHtml(quotes.getQuote(db, print[1]), getSettings(db)), 'text/html; charset=utf-8');
      }
      if (csv) {
        if (!can(actor, 'export')) fail('ไม่มีสิทธิ์', 403);
        const tab = decodeURIComponent(csv[1]), body = toCsv(db, tab) ?? fail('ไม่พบแท็บ', 404);
        audit(db, actor, 'ส่งออก CSV', 'sheet', tab);
        return send(res, 200, body, 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('IN IDEA NETWORK - ' + tab + '.csv')}` });
      }
      if (actor && r.perm && !(Array.isArray(r.perm) ? r.perm : [r.perm]).some(p => actor.perms.has(p))) fail('ไม่มีสิทธิ์ใช้งานส่วนนี้', 403);
      const body = req.method === 'POST' ? await readJson(req, r.limit || 16 * 1024) : {};
      const out = await r.fn({ actor, body, params, query: url.searchParams, req, res, ip });
      if (!res.headersSent) json(res, 200, out === undefined ? { ok: true } : actor ? auth.strip(out, actor.perms) : out);
    } catch (e) {
      let status = e.status || 500, msg = e.expose ? e.th : 'เกิดข้อผิดพลาด กรุณาลองใหม่';
      if (!e.expose && /constraint|FOREIGN KEY|CHECK/i.test(String(e.message))) { status = 400; msg = 'ข้อมูลไม่ถูกต้องหรืออ้างอิงข้อมูลที่ไม่มีอยู่'; }
      if (status >= 500) log.error('[error]', req.method, path, e.stack || e);
      json(res, status, { error: msg, ...(e.code ? { code: e.code } : {}), ...(e.mustChange ? { must_change: true } : {}) });
    } finally {
      if (process.env.ACCESS_LOG !== '0' && !path.startsWith('/assets/')) log.log(new Date().toISOString(), req.method, path, res.statusCode, (Date.now() - started) + 'ms');
    }
  };
}

/** Home screen: what needs doing now — low stock, requisitions waiting, quotations waiting for the customer, new survey requests. */
function dashboard(db, actor) {
  const can = p => actor.perms.has(p), out = { kpi: {} };
  if (can('stock:view')) {
    const prods = stock.listProducts(db);
    out.low = prods.filter(p => p.status !== 'ปกติ').sort((a, b) => a.balance - a.reorder_point - (b.balance - b.reorder_point)).slice(0, 12)
      .map(({ id, name, unit, balance, reorder_point, status, available }) => ({ id, name, unit, balance, reorder_point, status, available }));
    out.kpi.products = prods.length; out.kpi.low = prods.filter(p => p.status !== 'ปกติ').length;
  }
  if (can('req:approve') || can('req:all') || can('req:create')) {
    const mine = can('req:approve') || can('req:all') ? null : actor.userId;
    out.req_pending = stock.listRequisitions(db, { status: 'รออนุมัติ', mine }).slice(0, 12);
    out.req_to_issue = stock.listRequisitions(db, { status: 'อนุมัติ', mine }).slice(0, 12);
    out.kpi.req_pending = out.req_pending.length; out.kpi.req_to_issue = out.req_to_issue.length;
  }
  if (can('quotes:view')) {
    const today = bkkDate(), m0 = today.slice(0, 7);
    out.quotes_waiting = quotes.listQuotes(db, { status: 'ส่งแล้ว' }).map(x => ({ ...x, days: Math.max(0, Math.round((Date.parse(today) - Date.parse(String(x.sent_at).slice(0, 10))) / 864e5)) }));
    out.kpi.quotes_waiting = out.quotes_waiting.length;
    out.kpi.quotes_waiting_value = out.quotes_waiting.reduce((s, x) => s + x.net, 0);
    out.kpi.won_month = db.prepare("SELECT net, decided_at FROM quotes WHERE status='อนุมัติ'").all().filter(x => x.decided_at && bkkDate(Date.parse(x.decided_at)).slice(0, 7) === m0).reduce((s, x) => s + x.net, 0);
    out.kpi.drafts = db.prepare("SELECT COUNT(*) AS n FROM quotes WHERE status='ร่าง'").get().n;
  }
  if (can('leads:view')) { out.leads = crm.listLeads(db, { status: 'ใหม่' }).slice(0, 10); out.kpi.leads_new = db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status='ใหม่'").get().n; }
  if (can('crm:view') || can('projects:pick')) out.kpi.projects_open = db.prepare("SELECT COUNT(*) AS n FROM projects WHERE status NOT IN ('ส่งมอบ','ยกเลิก')").get().n;
  return out;
}

const SETTING_KEYS = { company_name: 80, company_legal: 160, company_address: 400, company_tax_id: 20, company_phone: 40, company_email: 120, company_line: 60, service_area: 200,
  vat_rate: 6, quote_valid_days: 4, payment_terms: 300, quote_footer: 600 };
function saveSettings(db, actor, body) {
  return tx(db, () => {
    const old = getSettings(db), changed = [];
    const up = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const [k, max] of Object.entries(SETTING_KEYS)) {
      if (body[k] === undefined) continue;
      let v = text(body[k], { max, label: k });
      if (k === 'company_name' && !v) fail('กรุณากรอกชื่อบริษัท');
      if (k === 'vat_rate') { const n = Number(v); if (!(n >= 0 && n <= 0.2)) fail('อัตรา VAT ต้องอยู่ระหว่าง 0–0.2 (เช่น 0.07)'); v = String(n); }
      if (k === 'quote_valid_days') { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 365) fail('วันยืนราคาต้องเป็น 1–365'); v = String(n); }
      if (old[k] !== v) { up.run(k, v); changed.push(k); }
    }
    if (changed.length) audit(db, actor, 'แก้ไขตั้งค่า', 'settings', '', changed.join(', '));
    return getSettings(db);
  });
}

/** Offline start: page shells and assets only, never API answers (they hold prices and customer data). */
function serviceWorker(files) {
  const shell = ['/', '/admin', ...[...files.keys()].filter(k => k.startsWith('/assets/') && !k.endsWith('.txt'))];
  const version = createHmac('sha256', 'sw').update(shell.map(k => k + (files.get(k)?.etag || '')).join('|')).digest('hex').slice(0, 12);
  return `// IN IDEA NETWORK — ${version}
const CACHE = 'ini-${version}', SHELL = ${JSON.stringify(shell)};
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ini-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/media/') || u.pathname.includes('/print')) return;
  if (e.request.mode === 'navigate') { e.respondWith(fetch(e.request).catch(() => caches.match(u.pathname.startsWith('/admin') ? '/admin' : '/'))); return; }
  if (SHELL.includes(u.pathname)) e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
`;
}
