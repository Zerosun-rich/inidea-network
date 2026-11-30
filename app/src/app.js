// The web app: one request handler for the customer site (/), the team back office (/admin) and their JSON APIs.
// Order of checks for the team API: signed in → password changed → same origin + CSRF (for changes) → permission → handler.
import { createHmac, randomBytes } from 'node:crypto';
import { securityHeaders, json, send, readJson, parseCookies, cookie, staticFiles, serveStatic } from './http.js';
import { login, logout, sessionFor, csrfOk, sameOrigin, me, cookieName, Limiter, MAX_MS } from './auth.js';
import { timingSafeEqual } from 'node:crypto';
import { strip } from './perms.js';
import { UserError, fail, text } from './util.js';
import { getSettings, PROJECT_STATUS, QUOTE_STATUS, REQ_STATUS, LEAD_STATUS, LINE_KIND, MOVE_TYPE, INSTALL_STATUS } from './db.js';
import { SERVICES_CONTENT, STEPS } from './content.js';
import * as stock from './domain/stock.js';
import * as quotes from './domain/quotes.js';
import * as crm from './domain/crm.js';
import * as leads from './domain/leads.js';
import * as users from './domain/users.js';
import * as site from './domain/site.js';
import * as team from './domain/team.js';
import * as installs from './domain/installs.js';
import { audit, auditList } from './domain/audit.js';
import { quoteHtml } from './print.js';
import { TABS, toCsv } from './sheets/schema.js';
import { pushAll } from './sheets/gsheets.js';

const route = (method, path, perm, fn, opt = {}) => ({
  method, perm, fn, ...opt,
  re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[A-Za-z0-9_-]{1,40})') + '$')
});
const anyOf = (actor, perm) => !perm || (Array.isArray(perm) ? perm.some(p => actor.perms.has(p)) : actor.perms.has(perm));

export function createApp({ db, publicDir, secure = false, trustProxy = false, log = console, sheets = null, bridge = null, setupCode = '' }) {
  const files = staticFiles(publicDir), sw = serviceWorker(files);
  const loginLimit = new Limiter(20, 15 * 60_000), surveyLimit = new Limiter(5, 3600_000), surveyDay = new Limiter(500, 24 * 3600_000), setupLimit = new Limiter(10, 15 * 60_000);
  const noUsers = () => !db.prepare('SELECT 1 FROM users LIMIT 1').get();
  let ipSecret = db.prepare("SELECT value FROM meta WHERE key='ip_secret'").get()?.value;
  if (!ipSecret) { ipSecret = randomBytes(32).toString('hex'); db.prepare("INSERT INTO meta(key,value) VALUES('ip_secret',?)").run(ipSecret); }
  const ipHash = ip => createHmac('sha256', ipSecret).update(ip).digest('hex').slice(0, 32);
  const cname = cookieName(secure);

  /* ---------- public: the customer site gets services, company contact and published photos — never stock, prices or costs ---------- */
  const PUBLIC = [
    route('GET', '/api/public/site', null, ({ }) => ({
      company: site.publicSettings(db), services: SERVICES_CONTENT.map(({ categories, ...s }) => s), steps: STEPS,
      portfolio: site.listPortfolio(db, { publishedOnly: true }).map(({ id, service, title, caption, place, image }) => ({ id, service, title, caption, place, image }))
    })),
    route('POST', '/api/public/survey', null, ({ body, ip }) => {
      // bots: the hidden field must stay empty and a person needs a few seconds to fill the form
      if (body.website || !(Number(body.elapsed) >= 2500)) fail('ส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      if (!surveyLimit.hit(ipHash(ip)) || !surveyDay.hit('all')) fail('ส่งคำขอบ่อยเกินไป กรุณาโทรหาเราโดยตรง', 429);
      return { ok: true, id: leads.createLead(db, body, { ipHash: ipHash(ip) }) };
    }, { limit: 16 * 1024, public: true }),
    route('GET', '/media/:id', null, ({ params, res }) => {
      const m = site.getMedia(db, params.id, { publicOnly: true });
      if (!m) fail('ไม่พบรูป', 404);
      send(res, 200, Buffer.from(m.bytes), m.mime, { 'Cache-Control': 'public, max-age=86400' });
    })
  ];

  /* ---------- sign-in ---------- */
  const AUTH = [
    route('POST', '/api/auth/login', null, ({ body, ip, res }) => {
      const s = login(db, { username: body.username, password: body.password, ip, limiter: loginLimit });
      res.setHeader('Set-Cookie', cookie(cname, s.token, { maxAge: Math.floor(MAX_MS / 1000), secure }));
      const actor = sessionFor(db, s.token, { ip });
      return me(actor);
    }, { public: true, limit: 4096 }),
    route('POST', '/api/auth/logout', null, ({ actor, res }) => { logout(db, actor); res.setHeader('Set-Cookie', cookie(cname, '', { maxAge: 0, secure })); return { ok: true }; }, { duringChange: true }),
    // public on purpose: answers "not signed in" with 200 instead of a 401 on every first visit
    route('GET', '/api/auth/me', null, ({ req, ip }) => { const a = sessionFor(db, parseCookies(req)[cname], { ip }); return a ? me(a) : { signed_in: false, ...(setupCode && noUsers() ? { setup: true } : {}) }; }, { public: true }),
    // first start on a server: the owner proves they own the hosting account with the setup code shown there (INI_SETUP_CODE)
    route('POST', '/api/setup', null, ({ body, ip, res }) => {
      if (!setupCode || !noUsers()) fail('ไม่พบ', 404);
      if (!setupLimit.hit(ip)) fail('ลองหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
      const a = Buffer.from(String(body.code || '').trim()), b = Buffer.from(setupCode);
      if (a.length !== b.length || !timingSafeEqual(a, b)) fail('รหัสตั้งค่าไม่ถูกต้อง — คัดลอกค่า INI_SETUP_CODE จากหน้า Environment ของ Render', 403);
      users.createUser(db, { username: 'ตั้งค่าครั้งแรก', role: 'owner' }, { username: body.username, role: 'owner', password: body.password, mustChange: false });
      const s = login(db, { username: body.username, password: body.password, ip, limiter: loginLimit });
      res.setHeader('Set-Cookie', cookie(cname, s.token, { maxAge: Math.floor(MAX_MS / 1000), secure }));
      return me(sessionFor(db, s.token, { ip }));
    }, { public: true, limit: 4096 }),
    route('POST', '/api/auth/password', null, ({ actor, body }) => { users.changePassword(db, actor, body.current, body.next); return me(sessionFor(db, null) || { ...actor, mustChange: false }); }, { duringChange: true, limit: 4096 })
  ];

  /* ---------- team back office ---------- */
  const can = (a, p) => a.perms.has(p);
  const canFn = a => p => a.perms.has(p);
  // a requisition may be seen by everyone who handles requisitions, its requester, and the requester's หัวหน้า
  const seesReq = (actor, r) => can(actor, 'req:all') || can(actor, 'req:approve') || r.requester_user === actor.userId || team.leadsRequisition(team.load(db), actor, r);
  const mayApprove = (actor, id) => {
    if (can(actor, 'req:approve')) return;
    if (!team.leadsRequisition(team.load(db), actor, stock.getRequisition(db, id))) fail('อนุมัติได้เฉพาะใบเบิกของลูกทีมของคุณ', 403);
  };
  const ADMIN = [
    route('GET', '/api/admin/dashboard', 'dash:view', ({ actor }) => strip(site.dashboard(db, actor), actor.perms)),
    // people pages: ภาพรวมผู้บริหาร · ทีมของฉัน (a หัวหน้า; an executive may open any team with ?lead=E-…) · งานของฉัน
    route('GET', '/api/admin/exec', 'exec:view', ({ actor }) => strip(team.execView(team.load(db, { stock: true }), canFn(actor)), actor.perms)),
    route('GET', '/api/admin/team', ['team:lead', 'exec:view'], ({ actor, query }) => {
      const lead = text(query.get('lead'), { max: 12 });
      if (lead && lead !== actor.employeeId && !can(actor, 'exec:view')) fail('ไม่มีสิทธิ์ดูทีมนี้', 403);
      const id = lead || (actor.isHead ? actor.employeeId : '') || fail('บัญชีนี้ไม่ได้เป็นหัวหน้าทีม', 404);
      return strip(team.teamView(team.load(db), id, actor, canFn(actor)), actor.perms);
    }),
    route('GET', '/api/admin/my', 'dash:view', ({ actor }) => strip(team.myWork(team.load(db), actor, canFn(actor)), actor.perms)),
    route('GET', '/api/admin/lookups', 'dash:view', ({ actor }) => {
      const s = getSettings(db);
      return strip({
        categories: db.prepare('SELECT code,name,examples FROM categories ORDER BY code').all(),
        locations: crm.listLocations(db).filter(l => l.active).map(l => ({ id: l.id, name: l.name })),
        employees: db.prepare("SELECT id,name,duty FROM employees WHERE status='ใช้งาน' ORDER BY id").all(),
        projects: can(actor, 'projects:pick') ? crm.listProjects(db).filter(p => p.status !== 'ยกเลิก').map(p => ({ id: p.id, name: p.name, status: p.status, customer_id: p.customer_id, customer_name: p.customer_name, address: p.address })) : [],
        customers: can(actor, 'crm:view') ? crm.listCustomers(db).map(c => ({ id: c.id, name: c.name })) : [],
        suppliers: can(actor, 'stock:receive') || can(actor, 'products:edit') ? crm.listSuppliers(db).map(v => ({ id: v.id, name: v.name })) : [],
        products: can(actor, 'stock:view') ? stock.listProducts(db).map(p => ({ id: p.id, name: p.name, unit: p.unit, category: p.category, balance: p.balance, available: p.available,
          by_location: p.by_location, status: p.status, price_ref: p.price_ref, cost_ref: p.cost_ref })) : [],
        lists: { project: PROJECT_STATUS, quote: QUOTE_STATUS, req: REQ_STATUS, lead: LEAD_STATUS, kind: LINE_KIND, move: MOVE_TYPE, install: INSTALL_STATUS },
        quote_defaults: can(actor, 'quotes:edit') ? { vat_rate: Number(s.vat_rate), payment_terms: s.payment_terms, valid_days: Number(s.quote_valid_days) } : null,
        company_name: s.company_name
      }, actor.perms);
    }),
    // products and stock
    route('GET', '/api/admin/products', 'stock:view', ({ actor, query }) => strip(stock.listProducts(db, { q: query.get('q') || '', category: query.get('category') || '', status: query.get('status') || '', inactive: query.get('inactive') === '1' }), actor.perms)),
    route('GET', '/api/admin/products/:id', 'stock:view', ({ actor, params }) => strip(stock.getProduct(db, params.id), actor.perms)),
    route('POST', '/api/admin/products', 'products:edit', ({ actor, body }) => ({ id: stock.saveProduct(db, actor, { ...body, id: '' }) })),
    route('PUT', '/api/admin/products/:id', 'products:edit', ({ actor, body, params }) => ({ id: stock.saveProduct(db, actor, { ...body, id: params.id }) })),
    route('GET', '/api/admin/movements', 'stock:view', ({ actor, query }) => strip(stock.listMovements(db, { product: query.get('product') || '', doc: query.get('doc') || '', project: query.get('project') || '' }), actor.perms)),
    route('GET', '/api/admin/receipts', 'stock:receive', ({ actor }) => strip(stock.listReceipts(db), actor.perms)),
    route('POST', '/api/admin/receipts', 'stock:receive', ({ actor, body }) => stock.createReceipt(db, actor, body)),
    // requisitions: a technician sees only their own
    route('GET', '/api/admin/requisitions', ['req:create', 'req:approve', 'req:issue', 'team:lead'], ({ actor, query }) => {
      const all = can(actor, 'req:all') || can(actor, 'req:approve'), f = { status: query.get('status') || '', project: query.get('project') || '' };
      if (all && query.get('mine') !== '1') return stock.listRequisitions(db, { ...f, mine: null });
      if (!actor.isHead || query.get('mine') === '1') return stock.listRequisitions(db, { ...f, mine: actor.userId });
      const D = team.load(db); // a หัวหน้า: their own and their ลูกทีม's
      return stock.listRequisitions(db, { ...f, mine: null }).filter(r => r.requester_user === actor.userId || team.leadsRequisition(D, actor, r));
    }),
    route('GET', '/api/admin/requisitions/:id', ['req:create', 'req:approve', 'req:issue', 'team:lead'], ({ actor, params }) => {
      const r = stock.getRequisition(db, params.id);
      if (!seesReq(actor, r)) fail('ไม่พบใบเบิก', 404);
      r.can_approve = r.status === 'รออนุมัติ' && (can(actor, 'req:approve') ? r.requester_user !== actor.userId || actor.role === 'owner' : team.leadsRequisition(team.load(db), actor, r));
      return strip(r, actor.perms);
    }),
    route('POST', '/api/admin/requisitions', 'req:create', ({ actor, body }) => stock.createRequisition(db, actor, body)),
    route('POST', '/api/admin/requisitions/:id/approve', ['req:approve', 'team:lead'], ({ actor, params }) => { mayApprove(actor, params.id); return stock.approveRequisition(db, actor, params.id); }),
    route('POST', '/api/admin/requisitions/:id/reject', ['req:approve', 'team:lead'], ({ actor, params, body }) => { mayApprove(actor, params.id); return stock.rejectRequisition(db, actor, params.id, body.reason); }),
    route('POST', '/api/admin/requisitions/:id/issue', 'req:issue', ({ actor, params, body }) => stock.issueRequisition(db, actor, params.id, body)),
    route('POST', '/api/admin/requisitions/:id/cancel', 'req:create', ({ actor, params, body }) => stock.cancelRequisition(db, actor, params.id, body.reason)),
    // installed equipment (S/N, warranty): everyone who sees stock can look up; technicians and the stock keeper record
    route('GET', '/api/admin/installs', 'stock:view', ({ query }) => installs.listInstalls(db, { q: query.get('q') || '', project: query.get('project') || '', product: query.get('product') || '',
      status: query.get('status') || '', warranty: query.get('warranty') || '' })),
    route('GET', '/api/admin/installs/:id', 'stock:view', ({ params }) => installs.getInstall(db, params.id)),
    route('POST', '/api/admin/installs', ['req:create', 'products:edit'], ({ actor, body }) => installs.addInstalls(db, actor, body), { limit: 32 * 1024 }),
    route('PUT', '/api/admin/installs/:id', ['req:create', 'products:edit'], ({ actor, params, body }) => installs.updateInstall(db, actor, params.id, body)),
    // quotations
    route('GET', '/api/admin/quotes', 'quotes:view', ({ query }) => quotes.listQuotes(db, { status: query.get('status') || '', q: query.get('q') || '', project: query.get('project') || '' })),
    route('GET', '/api/admin/quotes/:id', 'quotes:view', ({ actor, params }) => strip(quotes.getQuote(db, params.id, actor.perms), actor.perms)),
    route('POST', '/api/admin/quotes', 'quotes:edit', ({ actor, body }) => quotes.createQuote(db, actor, body)),
    route('PUT', '/api/admin/quotes/:id', 'quotes:edit', ({ actor, params, body }) => strip(quotes.updateQuote(db, actor, params.id, body), actor.perms), { limit: 256 * 1024 }),
    route('POST', '/api/admin/quotes/:id/status', 'quotes:edit', ({ actor, params, body }) => strip(quotes.setQuoteStatus(db, actor, params.id, body.status), actor.perms)),
    route('POST', '/api/admin/quotes/:id/copy', 'quotes:edit', ({ actor, params }) => ({ id: quotes.copyQuote(db, actor, params.id) })),
    route('GET', '/admin/quotes/:id/print', 'quotes:view', ({ params, res }) => {
      const q = quotes.getQuote(db, params.id, null);
      const c = q.customer_id ? db.prepare('SELECT * FROM customers WHERE id=?').get(q.customer_id) : null;
      securityHeaders(res, { secure, frameSelf: true });
      send(res, 200, quoteHtml(q, c, getSettings(db)), 'text/html; charset=utf-8');
    }),
    // leads, customers, projects
    route('GET', '/api/admin/leads', 'leads:view', ({ query }) => leads.listLeads(db, { status: query.get('status') || '' })),
    route('PUT', '/api/admin/leads/:id', 'leads:edit', ({ actor, params, body }) => leads.updateLead(db, actor, params.id, body)),
    route('POST', '/api/admin/leads/:id/convert', ['leads:edit'], ({ actor, params, body }) => { if (!can(actor, 'crm:edit')) fail('ไม่มีสิทธิ์', 403); return leads.convertLead(db, actor, params.id, body); }),
    route('GET', '/api/admin/customers', 'crm:view', ({ query }) => crm.listCustomers(db, { q: query.get('q') || '' })),
    route('POST', '/api/admin/customers', 'crm:edit', ({ actor, body }) => ({ id: crm.saveCustomer(db, actor, { ...body, id: '' }) })),
    route('PUT', '/api/admin/customers/:id', 'crm:edit', ({ actor, params, body }) => ({ id: crm.saveCustomer(db, actor, { ...body, id: params.id }) })),
    route('GET', '/api/admin/projects', 'crm:view', ({ query }) => crm.listProjects(db, { q: query.get('q') || '', status: query.get('status') || '', customer: query.get('customer') || '' })),
    route('GET', '/api/admin/projects/:id', 'crm:view', ({ actor, params }) => {
      const p = crm.getProject(db, params.id);
      return strip({ ...p, customer: db.prepare('SELECT * FROM customers WHERE id=?').get(p.customer_id), quotes: quotes.listQuotes(db, { project: p.id }),
        requisitions: stock.listRequisitions(db, { project: p.id }), movements: stock.listMovements(db, { project: p.id, limit: 200 }),
        installs: installs.listInstalls(db, { project: p.id }) }, actor.perms);
    }),
    route('POST', '/api/admin/projects', 'crm:edit', ({ actor, body }) => ({ id: crm.saveProject(db, actor, { ...body, id: '' }) })),
    route('PUT', '/api/admin/projects/:id', 'crm:edit', ({ actor, params, body }) => ({ id: crm.saveProject(db, actor, { ...body, id: params.id }) })),
    // master data
    route('GET', '/api/admin/suppliers', ['products:edit', 'stock:receive'], () => crm.listSuppliers(db)),
    route('POST', '/api/admin/suppliers', 'products:edit', ({ actor, body }) => ({ id: crm.saveSupplier(db, actor, { ...body, id: '' }) })),
    route('PUT', '/api/admin/suppliers/:id', 'products:edit', ({ actor, params, body }) => ({ id: crm.saveSupplier(db, actor, { ...body, id: params.id }) })),
    route('GET', '/api/admin/locations', 'stock:view', () => crm.listLocations(db)),
    route('POST', '/api/admin/locations', 'settings:edit', ({ actor, body }) => ({ id: crm.saveLocation(db, actor, { ...body, id: '' }) })),
    route('PUT', '/api/admin/locations/:id', 'settings:edit', ({ actor, params, body }) => ({ id: crm.saveLocation(db, actor, { ...body, id: params.id }) })),
    route('GET', '/api/admin/employees', 'team:view', ({ actor }) => crm.listEmployees(db).map(e => can(actor, 'users:manage') ? e
      : { id: e.id, name: e.name, duty: e.duty, phone: e.phone, email: e.email, status: e.status, level: e.level, lead_id: e.lead_id, lead_name: e.lead_name, role: e.role })),
    route('POST', '/api/admin/employees', 'settings:edit', ({ actor, body }) => ({ id: crm.saveEmployee(db, actor, { ...body, id: '' }) })),
    route('PUT', '/api/admin/employees/:id', 'settings:edit', ({ actor, params, body }) => ({ id: crm.saveEmployee(db, actor, { ...body, id: params.id }) })),
    // accounts (owner)
    route('GET', '/api/admin/users', 'users:manage', () => users.listUsers(db)),
    route('POST', '/api/admin/users', 'users:manage', ({ actor, body }) => users.createUser(db, actor, { username: body.username, role: body.role, employee_id: body.employee_id })),
    route('PUT', '/api/admin/users/:id', 'users:manage', ({ actor, params, body }) => users.updateUser(db, actor, Number(params.id), body)),
    route('POST', '/api/admin/users/:id/reset', 'users:manage', ({ actor, params }) => users.resetPassword(db, actor, Number(params.id))),
    // website content and company details
    route('GET', '/api/admin/portfolio', 'portfolio:edit', () => site.listPortfolio(db).map(p => ({ ...p, image: '/api/admin/media/' + p.media_id }))),
    route('POST', '/api/admin/portfolio', 'portfolio:edit', ({ actor, body }) => ({ id: site.addPortfolio(db, actor, body) }), { limit: 4_600_000 }),
    route('PUT', '/api/admin/portfolio/:id', 'portfolio:edit', ({ actor, params, body }) => ({ id: site.updatePortfolio(db, actor, params.id, body) })),
    route('DELETE', '/api/admin/portfolio/:id', 'portfolio:edit', ({ actor, params }) => { site.deletePortfolio(db, actor, params.id); return { ok: true }; }),
    route('GET', '/api/admin/media/:id', 'portfolio:edit', ({ params, res }) => {
      const m = site.getMedia(db, params.id, { publicOnly: false }) || fail('ไม่พบรูป', 404);
      send(res, 200, Buffer.from(m.bytes), m.mime, { 'Cache-Control': 'private, max-age=3600' });
    }),
    route('GET', '/api/admin/settings', 'settings:edit', () => getSettings(db)),
    route('PUT', '/api/admin/settings', 'settings:edit', ({ actor, body }) => site.saveSettings(db, actor, body)),
    route('GET', '/api/admin/audit', 'audit:view', ({ query }) => auditList(db, { limit: Number(query.get('limit')) || 300, entity: query.get('entity') || '', entityId: query.get('id') || '' })),
    route('GET', '/api/admin/export', 'export:sheet', () => Object.entries(TABS).map(([tab, t]) => ({ tab, columns: t.headers.length, rows: t.rows(db).length }))),
    // the company sheet (server side, service account): owner / manager only, never automatic
    route('GET', '/api/admin/sync', 'export:sheet', () => bridge && bridge.linked() ? bridge.status()
      : sheets ? { configured: true, mode: 'service-account', account: sheets.client.email, sheet: sheets.sheetId.slice(0, 6) + '…' + sheets.sheetId.slice(-4) } : { configured: false, can_link: !!bridge }),
    route('POST', '/api/admin/sheet/link', 'export:sheet', ({ actor, body }) => { if (!bridge) fail('เซิร์ฟเวอร์นี้ไม่ได้เปิดการเชื่อมชีต'); return bridge.link(actor, body.code); }, { limit: 4096 }),
    route('POST', '/api/admin/sheet/unlink', 'export:sheet', ({ actor }) => { if (!bridge) fail('เซิร์ฟเวอร์นี้ไม่ได้เปิดการเชื่อมชีต'); return bridge.unlink(actor); }),
    route('POST', '/api/admin/sync', 'export:sheet', async ({ actor }) => {
      if (bridge && bridge.linked()) { const d = await bridge.run({ full: true }); audit(db, actor, 'ส่งข้อมูลทั้งหมดไปชีต', 'sheet', ''); return { ok: true, tabs: Object.entries(d.written || {}).map(([tab, rows]) => ({ tab, rows })) }; }
      if (!sheets) fail('ยังไม่ได้เชื่อมชีต — ใช้รหัสเชื่อมต่อจากเมนูในชีต');
      const out = await pushAll(db, sheets.client, sheets.sheetId);
      audit(db, actor, 'ส่งข้อมูลไป Google Sheets', 'sheet', '', out.map(t => t.tab + ' ' + t.rows).join(', '));
      return { ok: true, tabs: out };
    })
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
      if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE'].includes(req.method)) { res.setHeader('Allow', 'GET, HEAD, POST, PUT, DELETE'); fail('ไม่รองรับ', 405); }
      // CSV for the company sheet: /api/admin/export/<ชื่อแท็บ>.csv
      const csv = /^\/api\/admin\/export\/(.+)\.csv$/.exec(path);
      const isApi = path.startsWith('/api/') || path.startsWith('/media/') || /^\/admin\/quotes\/[^/]+\/print$/.test(path);
      if (!isApi) {
        if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, files, path)) return;
        return send(res, 404, files.get('/404.html')?.body || 'ไม่พบหน้านี้', 'text/html; charset=utf-8');
      }
      let r = null, params = {};
      if (!csv) for (const x of ROUTES) { if (x.method !== (req.method === 'HEAD' ? 'GET' : req.method)) continue; const m = x.re.exec(path); if (m) { r = x; params = m.groups || {}; break; } }
      if (!r && !csv) fail('ไม่พบ', 404);
      const isPublic = r && (PUBLIC.includes(r) || r.public);
      let actor = null;
      if (!isPublic) {
        actor = sessionFor(db, parseCookies(req)[cname], { ip });
        if (!actor) fail('กรุณาเข้าสู่ระบบ', 401);
        if (actor.mustChange && !(r && r.duringChange)) throw Object.assign(new UserError('กรุณาเปลี่ยนรหัสผ่านก่อนใช้งาน', 403), { mustChange: true });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (!sameOrigin(req, secure)) fail('คำขอถูกปฏิเสธ', 403);
        if (actor && !csrfOk(actor, req.headers['x-csrf-token'])) fail('หน้านี้หมดอายุ กรุณาโหลดใหม่', 403);
      }
      if (csv) {
        if (!actor.perms.has('export:sheet')) fail('ไม่มีสิทธิ์', 403);
        const tab = decodeURIComponent(csv[1]);
        const body = toCsv(tab, db) || fail('ไม่พบแท็บ', 404);
        return send(res, 200, body, 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('IN IDEA NETWORK - ' + tab + '.csv')}` });
      }
      if (actor && !anyOf(actor, r.perm)) fail('ไม่มีสิทธิ์ใช้งานส่วนนี้', 403);
      const body = req.method === 'POST' || req.method === 'PUT' ? await readJson(req, r.limit || 64 * 1024) : {};
      const out = await r.fn({ db, actor, body, params, query: url.searchParams, req, res, ip });
      if (!res.headersSent) json(res, 200, out === undefined ? { ok: true } : out);
      if (bridge && actor && req.method !== 'GET' && req.method !== 'HEAD' && path.startsWith('/api/admin/') && !path.startsWith('/api/admin/sheet/') && path !== '/api/admin/sync') bridge.schedule();
    } catch (e) {
      let status = e.status || 500, msg = e.expose ? e.message : 'เกิดข้อผิดพลาด กรุณาลองใหม่';
      if (!e.expose && /constraint|FOREIGN KEY|CHECK/i.test(String(e.message))) { status = 400; msg = 'ข้อมูลไม่ถูกต้องหรืออ้างอิงข้อมูลที่ไม่มีอยู่'; }
      if (status >= 500) log.error('[error]', req.method, path, e.stack || e);
      json(res, status, { error: msg, ...(e.mustChange ? { must_change: true } : {}) });
    } finally {
      if (process.env.ACCESS_LOG !== '0' && !path.startsWith('/assets/')) log.log(new Date().toISOString(), req.method, path, res.statusCode, (Date.now() - started) + 'ms');
    }
  };
}

/** The staff app's service worker: keeps the app shell for offline start; never stores API answers (they may hold prices). */
function serviceWorker(files) {
  const shell = ['/admin', ...[...files.keys()].filter(k => /^\/assets\/(admin\/|icons\.js$|fonts\.css$|fonts\/(plex|anuphan)-(thai|latin)-(400|600|700)\.woff2$|img\/(mark|icon-\d+)\.(svg|png)$)/.test(k))];
  const version = createHmac('sha256', 'sw').update(shell.map(k => k + (files.get(k === '/admin' ? '/admin' : k)?.etag || '')).join('|')).digest('hex').slice(0, 12);
  return `// IN IDEA NETWORK หลังบ้าน — version ${version}
const CACHE = 'ini-admin-${version}', SHELL = ${JSON.stringify(shell)};
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ini-admin-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/media/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(fetch(e.request).catch(() => caches.match('/admin'))); return; }
  if (SHELL.includes(u.pathname)) e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
`;
}

