/**
 * Entry points. ONLY these names have no trailing "_" (Apps Script lets any visitor call such functions):
 *   doGet · api · publicSite · publicSurvey (here) · doPost (Link.gs) and onOpen · iniMenu* (Setup.gs)
 * api() checks the signed token, the forced password change and the permission of every route.
 */
const APP_PAGES_ = ['admin', 'app', 'staff', 'exec', 'dashboard'];
function doGet(e) {
  const linked = linkedTo_();
  if (linked) return linkedPage_(linked);
  const page = String(e && e.parameter && e.parameter.page || '');
  // the new web app: ?page=admin (and the shortcuts staff / exec / dashboard) · the full back office: ?page=backoffice
  const file = APP_PAGES_.indexOf(page) >= 0 ? 'App' : page === 'backoffice' ? 'Admin' : 'Site';
  return HtmlService.createHtmlOutputFromFile(file)
    .setTitle(file === 'App' ? 'IN IDEA NETWORK · ทีมงาน' : file === 'Admin' ? 'หลังบ้าน · IN IDEA NETWORK' : 'IN IDEA NETWORK · เดินสาย LAN/ไฟเบอร์ · CCTV · Wi‑Fi · Smart Systems')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/* ---------- customer site ---------- */
function publicSite() {
  memoReset_();
  if (linkedTo_()) return { company: publicSettings_(), portfolio: [], moved: linkedTo_() };
  return { company: publicSettings_(), portfolio: listPortfolio_(true, false).map(p => ({ id: p.id, service: p.service, title: p.title, caption: p.caption, place: p.place, image: p.image, image2: p.image2 })) };
}
function publicSurvey(body) {
  memoReset_();
  if (linkedTo_()) return { error: 'ระบบย้ายไปที่ ' + linkedTo_() + ' แล้ว กรุณาส่งคำขอที่นั่น' };
  try {
    body = body && typeof body === 'object' ? body : {};
    if (body.website || !(Number(body.elapsed) >= 2500)) fail_('ส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'); // bot traps
    const cache = CacheService.getScriptCache(), hour = 'survey-h-' + new Date().toISOString().slice(0, 13), n = Number(cache.get(hour) || 0);
    if (n >= 40) fail_('มีคำขอเข้ามามาก กรุณาโทรหาเราโดยตรง', 429);
    const phoneKey = 'survey-p-' + String(body.phone || '').replace(/\D/g, '');
    const again = cache.get(phoneKey);
    if (again) return { ok: true, id: again };                            // same phone within 10 minutes = the same request
    const id = createLead_(body);
    tell_(() => onPublicLead_(id));
    cache.put(hour, String(n + 1), 3700); cache.put(phoneKey, id, 600);
    return { ok: true, id: id };
  } catch (e) { return { error: e.expose ? e.message : 'ส่งไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }; }
}

/* ---------- team back office ---------- */
const ok_ = data => ({ status: 200, data: data === undefined ? { ok: true } : data });
function route_(method, path, perm, fn) { return { method: method, re: new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[A-Za-z0-9_-]{1,40})') + '$'), perm: perm, fn: fn }; }
const can_ = (a, p) => !p || (Array.isArray(p) ? p.some(x => a.perms.has(x)) : a.perms.has(p));
function lookups_(a) {
  const s = settings_(), c = p => a.perms.has(p);
  return iniStrip_({
    categories: rows_('categories').map(x => ({ code: x.code, name: x.name, examples: x.examples })), locations: listLocations_().filter(l => l.active).map(l => ({ id: l.id, name: l.name })),
    employees: rows_('employees').filter(e => e.status !== 'พ้นสภาพ').map(e => ({ id: e.id, name: e.name, duty: e.duty })),
    projects: c('projects:pick') ? listProjects_().filter(p => p.status !== 'ยกเลิก').map(p => ({ id: p.id, name: p.name, status: p.status, customer_id: p.customer_id, customer_name: p.customer_name, address: p.address })) : [],
    customers: c('crm:view') ? listCustomers_().map(x => ({ id: x.id, name: x.name })) : [],
    suppliers: c('stock:receive') || c('products:edit') ? listSuppliers_().map(v => ({ id: v.id, name: v.name })) : [],
    products: c('stock:view') ? listProducts_().map(p => ({ id: p.id, name: p.name, unit: p.unit, category: p.category, balance: p.balance, available: p.available, by_location: p.by_location, status: p.status, price_ref: p.price_ref, cost_ref: p.cost_ref })) : [],
    lists: { project: INI.PROJECT, quote: INI.QUOTE, req: INI.REQ, lead: INI.LEAD, kind: INI.KIND, move: INI.MOVE },
    quote_defaults: c('quotes:edit') ? { vat_rate: Number(s.vat_rate), payment_terms: s.payment_terms, valid_days: Number(s.quote_valid_days) } : null, company_name: s.company_name
  }, a.perms);
}
/** A requisition may be seen by everyone who handles requisitions, its requester, and the requester's หัวหน้า. */
const seesReq_ = (a, r) => a.perms.has('req:all') || a.perms.has('req:approve') || r.requester_user === a.userId || leadsRequisition_(teamData_(false), a, r);
function mayApprove_(a, id) {
  if (a.perms.has('req:approve')) return;
  if (!leadsRequisition_(teamData_(false), a, getRequisition_(id))) fail_('อนุมัติได้เฉพาะใบเบิกของลูกทีมของคุณ', 403);
}
const canFn_ = a => p => a.perms.has(p);
/** Notifications never stop the work they report on. */
const tell_ = f => { try { f(); } catch (e) { console.warn('notify', e && e.message); } };
const copyOf_ = (key, id) => { const r = find_(key, 'id', id); return r ? Object.assign({}, r) : null; };
const ROUTES_ = [
  // the new web app (AppHome.gs / App.html)
  route_('GET', '/api/app/home', 'dash:view', x => appHome_(x.a)),
  route_('POST', '/api/app/projects/:id/progress', 'dash:view', x => jobUpdate_(x.a, x.p.id, { status: x.b.status, note: x.b.note, photos: x.b.photos })),
  route_('GET', '/api/app/jobs/:id', 'dash:view', x => jobUpdates_(x.a, x.p.id)),
  route_('POST', '/api/app/jobs/:id/update', 'dash:view', x => jobUpdate_(x.a, x.p.id, x.b)),
  route_('GET', '/api/app/photos/:id', 'dash:view', x => jobPhoto_(x.a, x.p.id)),
  route_('GET', '/api/app/tasks', 'dash:view', x => taskBoard_(x.a, x.q.date)),
  route_('GET', '/api/app/tasks/mine', 'dash:view', x => myTasks_(x.a)),
  route_('POST', '/api/app/tasks', 'dash:view', x => createTasks_(x.a, x.b)),
  route_('POST', '/api/app/tasks/:id', 'dash:view', x => setTask_(x.a, x.p.id, x.b)),
  route_('GET', '/api/app/quest-photos', 'exec:view', x => questPhotoWall_(x.a, x.q)),
  route_('GET', '/api/app/tasks/:id/photos', 'dash:view', x => taskPhotos_(x.a, x.p.id)),
  route_('POST', '/api/app/task-templates', 'dash:view', x => saveTaskTemplate_(x.a, x.b)),
  route_('DELETE', '/api/app/task-templates/:id', 'dash:view', x => deleteTaskTemplate_(x.a, x.p.id)),
  route_('GET', '/api/app/notices', 'dash:view', x => myNotices_(x.a, x.q.count === '1' ? 0 : 50)),
  route_('POST', '/api/app/notices/read', 'dash:view', x => readNotices_(x.a, x.b)),
  route_('GET', '/api/admin/dashboard', 'dash:view', x => iniStrip_(dashboard_(x.a), x.a.perms)),
  // people pages: ภาพรวมผู้บริหาร · ทีมของฉัน (a หัวหน้า; an executive may open any team with ?lead=E-…) · งานของฉัน
  route_('GET', '/api/admin/exec', 'exec:view', x => iniStrip_(execView_(teamData_(true), canFn_(x.a)), x.a.perms)),
  route_('GET', '/api/admin/team', ['team:lead', 'exec:view'], x => {
    const lead = text_(x.q.lead, { max: 12 });
    if (lead && lead !== x.a.employeeId && !x.a.perms.has('exec:view')) fail_('ไม่มีสิทธิ์ดูทีมนี้', 403);
    const id = lead || (x.a.isHead ? x.a.employeeId : '') || fail_('บัญชีนี้ไม่ได้เป็นหัวหน้าทีม', 404);
    const T = teamView_(teamData_(false), id, x.a, canFn_(x.a)), latest = {};
    updatesOut_(800).forEach(u => { if (!latest[u.project_id]) latest[u.project_id] = u; });
    withLastUpdate_(T.jobs, latest);
    return iniStrip_(T, x.a.perms);
  }),
  route_('GET', '/api/admin/my', 'dash:view', x => iniStrip_(myWork_(teamData_(false), x.a, canFn_(x.a)), x.a.perms)),
  route_('GET', '/api/admin/lookups', 'dash:view', x => lookups_(x.a)),
  route_('GET', '/api/admin/products', 'stock:view', x => iniStrip_(listProducts_({ q: x.q.q, category: x.q.category, status: x.q.status, inactive: x.q.inactive === '1' }), x.a.perms)),
  route_('GET', '/api/admin/products/:id', 'stock:view', x => iniStrip_(getProduct_(x.p.id), x.a.perms)),
  route_('POST', '/api/admin/products', 'products:edit', x => ({ id: saveProduct_(x.a, x.b) })),
  route_('PUT', '/api/admin/products/:id', 'products:edit', x => ({ id: saveProduct_(x.a, x.b, x.p.id) })),
  route_('GET', '/api/admin/movements', 'stock:view', x => iniStrip_(listMovements_({ product: x.q.product, doc: x.q.doc, project: x.q.project }), x.a.perms)),
  route_('GET', '/api/admin/receipts', 'stock:receive', x => iniStrip_(listReceipts_(), x.a.perms)),
  route_('POST', '/api/admin/receipts', 'stock:receive', x => createReceipt_(x.a, x.b)),
  route_('GET', '/api/admin/requisitions', ['req:create', 'req:approve', 'req:issue', 'team:lead'], x => {
    const all = x.a.perms.has('req:all') || x.a.perms.has('req:approve'), f = { status: x.q.status, project: x.q.project };
    if (all && x.q.mine !== '1') return listRequisitions_(Object.assign(f, { mine: null }));
    if (!x.a.isHead || x.q.mine === '1') return listRequisitions_(Object.assign(f, { mine: x.a.userId }));
    const D = teamData_(false); // a หัวหน้า: their own and their ลูกทีม's
    return listRequisitions_(Object.assign(f, { mine: null })).filter(r => r.requester_user === x.a.userId || leadsRequisition_(D, x.a, r));
  }),
  route_('GET', '/api/admin/requisitions/:id', ['req:create', 'req:approve', 'req:issue', 'team:lead'], x => {
    const r = getRequisition_(x.p.id);
    if (!seesReq_(x.a, r)) fail_('ไม่พบใบเบิก', 404);
    r.can_approve = r.status === 'รออนุมัติ' && (x.a.perms.has('req:approve') ? r.requester_user !== x.a.userId || x.a.role === 'owner' : leadsRequisition_(teamData_(false), x.a, r));
    return iniStrip_(r, x.a.perms);
  }),
  route_('POST', '/api/admin/requisitions', 'req:create', x => { const r = createRequisition_(x.a, x.b); if (!r.replay) tell_(() => onReqCreated_(x.a, r.id)); return r; }),
  route_('POST', '/api/admin/requisitions/:id/approve', ['req:approve', 'team:lead'], x => { mayApprove_(x.a, x.p.id); const r = approveRequisition_(x.a, x.p.id); tell_(() => onReqDecided_(x.a, x.p.id, true)); return r; }),
  route_('POST', '/api/admin/requisitions/:id/reject', ['req:approve', 'team:lead'], x => { mayApprove_(x.a, x.p.id); const r = rejectRequisition_(x.a, x.p.id, x.b.reason); tell_(() => onReqDecided_(x.a, x.p.id, false)); return r; }),
  route_('POST', '/api/admin/requisitions/:id/issue', 'req:issue', x => { const r = issueRequisition_(x.a, x.p.id, x.b); tell_(() => onReqIssued_(x.a, x.p.id)); return r; }),
  route_('POST', '/api/admin/requisitions/:id/cancel', 'req:create', x => { const r = cancelRequisition_(x.a, x.p.id, x.b.reason); tell_(() => onReqCancelled_(x.a, x.p.id)); return r; }),
  route_('GET', '/api/admin/quotes', 'quotes:view', x => listQuotes_({ status: x.q.status, q: x.q.q, project: x.q.project })),
  route_('GET', '/api/admin/quotes/:id', 'quotes:view', x => iniStrip_(getQuote_(x.p.id, x.a.perms), x.a.perms)),
  route_('POST', '/api/admin/quotes', 'quotes:edit', x => createQuote_(x.a, x.b)),
  route_('PUT', '/api/admin/quotes/:id', 'quotes:edit', x => iniStrip_(updateQuote_(x.a, x.p.id, x.b), x.a.perms)),
  route_('POST', '/api/admin/quotes/:id/status', 'quotes:edit', x => { const r = setQuoteStatus_(x.a, x.p.id, x.b.status); tell_(() => onQuoteStatus_(x.a, x.p.id)); return iniStrip_(r, x.a.perms); }),
  route_('POST', '/api/admin/quotes/:id/copy', 'quotes:edit', x => ({ id: copyQuote_(x.a, x.p.id) })),
  route_('GET', '/api/admin/quotes/:id/print', 'quotes:view', x => ({ html: quoteHtml_(getQuote_(x.p.id, null), false) })),
  route_('POST', '/api/admin/quotes/:id/pdf', 'quotes:edit', x => quotePdf_(x.a, x.p.id)),
  route_('GET', '/api/admin/leads', 'leads:view', x => listLeads_(x.q.status)),
  route_('PUT', '/api/admin/leads/:id', 'leads:edit', x => { const before = copyOf_('leads', x.p.id); const r = updateLead_(x.a, x.p.id, x.b); tell_(() => onLeadSaved_(x.a, x.p.id, before)); return r; }),
  route_('POST', '/api/admin/leads/:id/convert', 'leads:edit', x => { if (!x.a.perms.has('crm:edit')) fail_('ไม่มีสิทธิ์', 403); const r = convertLead_(x.a, x.p.id, x.b); tell_(() => onProjectSaved_(x.a, r.project_id, null)); return r; }),
  route_('GET', '/api/admin/customers', 'crm:view', x => listCustomers_({ q: x.q.q })),
  route_('POST', '/api/admin/customers', 'crm:edit', x => ({ id: saveCustomer_(x.a, x.b) })),
  route_('PUT', '/api/admin/customers/:id', 'crm:edit', x => ({ id: saveCustomer_(x.a, x.b, x.p.id) })),
  route_('GET', '/api/admin/projects', 'crm:view', x => listProjects_({ q: x.q.q, status: x.q.status, customer: x.q.customer })),
  route_('GET', '/api/admin/projects/:id', 'crm:view', x => {
    const p = getProject_(x.p.id), c = find_('customers', 'id', p.customer_id);
    return iniStrip_(Object.assign(p, { customer: c ? listCustomers_().find(y => y.id === c.id) : null, quotes: listQuotes_({ project: p.id }), requisitions: listRequisitions_({ project: p.id }), movements: listMovements_({ project: p.id, limit: 200 }) }), x.a.perms);
  }),
  route_('POST', '/api/admin/projects', 'crm:edit', x => { const id = saveProject_(x.a, x.b); tell_(() => onProjectSaved_(x.a, id, null)); return { id: id }; }),
  route_('PUT', '/api/admin/projects/:id', 'crm:edit', x => { const before = copyOf_('projects', x.p.id); const id = saveProject_(x.a, x.b, x.p.id); tell_(() => onProjectSaved_(x.a, id, before)); return { id: id }; }),
  route_('GET', '/api/admin/suppliers', ['products:edit', 'stock:receive'], () => listSuppliers_()),
  route_('POST', '/api/admin/suppliers', 'products:edit', x => ({ id: saveSupplier_(x.a, x.b) })),
  route_('PUT', '/api/admin/suppliers/:id', 'products:edit', x => ({ id: saveSupplier_(x.a, x.b, x.p.id) })),
  route_('GET', '/api/admin/locations', 'stock:view', () => listLocations_()),
  route_('POST', '/api/admin/locations', 'settings:edit', x => ({ id: saveLocation_(x.a, x.b) })),
  route_('PUT', '/api/admin/locations/:id', 'settings:edit', x => ({ id: saveLocation_(x.a, x.b, x.p.id) })),
  route_('GET', '/api/admin/employees', 'team:view', x => listEmployees_(x.a.perms.has('users:manage'))),
  route_('POST', '/api/admin/employees', 'settings:edit', x => ({ id: saveEmployee_(x.a, x.b) })),
  route_('PUT', '/api/admin/employees/:id', 'settings:edit', x => ({ id: saveEmployee_(x.a, x.b, x.p.id) })),
  route_('GET', '/api/admin/users', 'users:manage', () => listUsers_()),
  route_('POST', '/api/admin/users', 'users:manage', x => createUser_(x.a, { username: x.b.username, role: x.b.role, employee_id: x.b.employee_id })),
  route_('PUT', '/api/admin/users/:id', 'users:manage', x => updateUser_(x.a, Number(x.p.id), x.b)),
  route_('POST', '/api/admin/users/:id/reset', 'users:manage', x => resetPassword_(x.a, Number(x.p.id))),
  route_('GET', '/api/admin/portfolio', 'portfolio:edit', () => listPortfolio_(false, true)),
  route_('POST', '/api/admin/portfolio', 'portfolio:edit', x => ({ id: addPortfolio_(x.a, x.b) })),
  route_('PUT', '/api/admin/portfolio/:id', 'portfolio:edit', x => ({ id: updatePortfolio_(x.a, x.p.id, x.b) })),
  route_('DELETE', '/api/admin/portfolio/:id', 'portfolio:edit', x => { deletePortfolio_(x.a, x.p.id); return { ok: true }; }),
  route_('GET', '/api/admin/settings', 'settings:edit', () => settings_()),
  route_('PUT', '/api/admin/settings', 'settings:edit', x => saveSettings_(x.a, x.b)),
  route_('GET', '/api/admin/audit', 'audit:view', x => rows_('audit').slice(-Math.min(Number(x.q.limit) || 300, 1000)).reverse().map(r => ({ at: r.at, username: r.username, action: r.action, entity: r.entity, entity_id: r.entity_id, detail: r.detail, ip: '' }))),
  route_('GET', '/api/admin/export', 'export:sheet', () => ({ sheet_url: ss_().getUrl(), tabs: Object.keys(TABS).filter(k => !TABS[k].app).map(k => ({ tab: TABS[k].name, rows: rows_(k).length, columns: TABS[k].cols.length })) }))
];

/** The back office calls only this: api(method, path, body, token) → { status, data }. */
function api(method, path, body, token) {
  memoReset_();
  if (linkedTo_()) return { status: 410, data: { error: 'ระบบย้ายไปที่ ' + linkedTo_() + ' แล้ว — ใช้หลังบ้านที่นั่น' } };
  try {
    method = String(method || 'GET').toUpperCase(); path = String(path || '');
    if (path.length > 400) fail_('ไม่พบ', 404);
    body = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const qi = path.indexOf('?'), query = {};
    if (qi >= 0) { path.slice(qi + 1).split('&').forEach(kv => { const i = kv.indexOf('='); if (i > 0) query[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')).slice(0, 200); }); path = path.slice(0, qi); }
    if (path === '/api/auth/login' && method === 'POST') return ok_(login_(body.username, body.password));
    if (path === '/api/auth/me') { const a = actorFor_(token); return ok_(a ? meOut_(a) : { signed_in: false }); }
    const a = actorFor_(token);
    if (!a) fail_('กรุณาเข้าสู่ระบบ', 401);
    if (path === '/api/auth/logout' && method === 'POST') { withLock_(() => { const u = find_('users', 'id', a.userId); u.tv = n_(u.tv) + 1; update_('users', u); audit_(a, 'ออกจากระบบ', 'user', a.userId); }); return ok_({ ok: true }); }
    if (path === '/api/auth/password' && method === 'POST') return ok_(changePassword_(a, body.current, body.next));
    if (a.mustChange) return { status: 403, data: { error: 'กรุณาเปลี่ยนรหัสผ่านก่อนใช้งาน', must_change: true } };
    for (const r of ROUTES_) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      if (!can_(a, r.perm)) fail_('ไม่มีสิทธิ์ใช้งานส่วนนี้', 403);
      return ok_(r.fn({ a: a, b: body, p: m.groups || {}, q: query }));
    }
    fail_('ไม่พบ', 404);
  } catch (e) {
    if (!e.expose && /data validation|การตรวจสอบข้อมูล/i.test(String(e && e.message))) // the company sheet's own rules refused the row
      return { status: 400, data: { error: 'ชีตบริษัทไม่รับข้อมูลนี้ (กฎตรวจสอบข้อมูลในชีต) — ให้เจ้าของระบบเปิดชีต แล้วเลือกเมนู IN IDEA NETWORK → ขยายชีตให้รองรับข้อมูลมากขึ้น' } };
    if (!e.expose) console.error(method, path, e && e.stack || e);
    return { status: e.status || 500, data: { error: e.expose ? e.message : 'เกิดข้อผิดพลาด กรุณาลองใหม่' } };
  }
}

/* ---------- quotation: preview HTML and PDF in Drive ---------- */
/**
 * The quotation as one HTML page, used for the on-screen preview and for the PDF in Drive.
 * Written for Google's HTML → Docs → PDF conversion too: tables only, every table and cell states its borders
 * (the converter draws a frame around any cell that does not), no flexbox and no web fonts in the PDF.
 */
function quoteHtml_(q, forPdf) {
  const s = settings_(), c = q.customer_id ? find_('customers', 'id', q.customer_id) || {} : {};
  const th = ymd => { if (!ymd) return '-'; const p = String(ymd).split('-').map(Number); return p[2] + ' ' + ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][p[1] - 1] + ' ' + (p[0] + 543); };
  const ink = '#111318', mute = '#4A5262', rule = '#D9DDE4', pad = forPdf ? '3px' : '6px';
  const NB = 'border-top:none;border-right:none;border-bottom:none;border-left:none;';
  const line = (w, col) => 'border-top:none;border-right:none;border-left:none;border-bottom:' + w + ' solid ' + col + ';';
  const T = (rows, css) => '<table border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse;' + NB + 'width:100%;' + (css || '') + '">' + rows + '</table>';
  const td = (html, css) => '<td style="' + NB + 'padding:0;vertical-align:top;' + (css || '') + '">' + html + '</td>';
  const small = (t, css) => '<span style="color:' + mute + ';font-size:10px;' + (css || '') + '">' + t + '</span>';
  const company = [s.company_tax_id && 'เลขประจำตัวผู้เสียภาษี ' + esc_(s.company_tax_id), s.company_phone && 'โทร ' + esc_(s.company_phone), s.company_email && esc_(s.company_email), s.company_line && 'LINE ' + esc_(s.company_line)].filter(Boolean).join(' · ');
  const kv = [['เลขที่', esc_(q.id)], ['วันที่', th(q.date)], ['ยืนราคาถึง', th(q.valid_until)]].concat(q.author_name ? [['ผู้เสนอ', esc_(q.author_name)]] : [])
    .map(r => '<tr>' + td(r[0], 'color:' + mute + ';text-align:right;padding:1px 10px 1px 0') + td('<b>' + r[1] + '</b>', 'text-align:right;padding:1px 0') + '</tr>').join('');
  const cell = (html, css) => td(html, line('1px', rule) + 'padding:' + pad + ' 6px;' + (css || ''));
  const head = (t, align, w) => td(small('<b>' + t + '</b>', 'font-size:11px'), line('2px', ink) + 'padding:' + pad + ' 6px;text-align:' + (align || 'left') + ';width:' + w);
  const rows = q.lines.map(l => '<tr>' + cell(String(l.seq)) +
    cell(esc_(l.description) + (forPdf ? ' ' : '<br>') + small(esc_(l.kind) + (l.product_id ? ' · ' + esc_(l.product_id) : ''))) +
    cell(fmtQty_(l.qty), 'text-align:right;white-space:nowrap') + cell(esc_(l.unit)) +
    cell(fmtMoney_(l.unit_price), 'text-align:right;white-space:nowrap') + cell(fmtMoney_(l.amount), 'text-align:right;white-space:nowrap') + '</tr>').join('');
  const sum = (k, v, strong) => '<tr>' + td(k, (strong ? 'font-weight:700;' + line('2px', ink).replace('border-bottom', 'border-top') : 'color:' + mute + ';') + 'text-align:right;padding:3px 14px 3px 0') +
    td(v, (strong ? 'font-weight:700;font-size:15px;' + line('2px', ink).replace('border-bottom', 'border-top') : '') + 'text-align:right;padding:3px 0;white-space:nowrap') + '</tr>';
  const font = forPdf ? "'Sarabun','Tahoma',sans-serif" : "'IBM Plex Sans Thai','Sarabun','Tahoma',system-ui,sans-serif";
  return '<!doctype html><html lang="th"><head><meta charset="utf-8"><title>' + esc_(q.id) + '</title>' +
    (forPdf ? '' : '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Thai:wght@400;600;700&display=swap">') +
    '<style>@page{size:A4;margin:14mm 13mm}body{margin:0;background:#fff;color:' + ink + ';font-family:' + font + ';font-size:' + (forPdf ? '12px;line-height:1.15' : '13px;line-height:1.5') + '}p{margin:' + (forPdf ? '2px' : '4px') + ' 0}' +
    (forPdf ? '' : '.page{max-width:794px;margin:0 auto;padding:28px 26px}') + '</style></head><body><div class="page">' +
    (q.status === 'ร่าง' ? '<p style="margin:0 0 8px;color:#C42B1C;font-weight:700">ร่าง — ยังไม่ใช่เอกสารที่ส่งลูกค้า</p>' : '') +
    T('<tr>' + td('<div style="font-size:20px;font-weight:700">' + esc_(s.company_name) + '</div>' + (s.company_legal ? '<div>' + esc_(s.company_legal) + '</div>' : '') +
      (s.company_address ? '<div style="color:' + mute + '">' + esc_(s.company_address) + '</div>' : '') + (company ? '<div style="color:' + mute + ';font-size:11px">' + company + '</div>' : ''), 'padding:0 12px 8px 0') +
      td('<div style="font-size:22px;font-weight:700;text-align:right">ใบเสนอราคา</div><div style="text-align:right">' + small('QUOTATION', 'letter-spacing:.2em') + '</div>' +
        T(kv, 'width:auto;margin-left:auto'), 'padding:0 0 10px;width:44%') + '</tr>') +
    T('<tr>' + td(small('ลูกค้า', 'font-size:11px') + '<br><b>' + esc_(q.customer_name) + '</b>' + (c.branch ? ' (' + esc_(c.branch) + ')' : '') + (c.address ? '<br>' + esc_(c.address) : '') +
      (c.tax_id ? '<br>เลขประจำตัวผู้เสียภาษี ' + esc_(c.tax_id) : '') + (c.contact || c.phone ? '<br>' + esc_(c.contact) + (c.phone ? ' โทร ' + esc_(c.phone) : '') : ''), line('2px', ink).replace('border-bottom', 'border-top') + 'padding:8px 12px 10px 0') +
      td(q.project_name ? small('โครงการ / หน้างาน', 'font-size:11px') + '<br><b>' + esc_(q.project_name) + '</b>' : '', line('2px', ink).replace('border-bottom', 'border-top') + 'padding:8px 0 10px;width:44%') + '</tr>') +
    T('<tr>' + head('#', 'left', '5%') + head('รายละเอียด', 'left', '45%') + head('จำนวน', 'right', '10%') + head('หน่วย', 'left', '10%') + head('ราคาต่อหน่วย', 'right', '14%') + head('จำนวนเงิน', 'right', '16%') + '</tr>' +
      (rows || '<tr>' + td('ยังไม่มีรายการ', 'padding:10px 6px;color:' + mute) + '</tr>')) +
    T('<tr>' + td('(' + esc_(bahtText_(q.net)) + ')', 'background-color:#F3F5F8;padding:8px 10px;font-weight:600;vertical-align:bottom') + td('', 'width:16px') +
      td(T(sum('รวมเป็นเงิน', fmtMoney_(q.subtotal)) + sum('ภาษีมูลค่าเพิ่ม ' + Math.round(q.vat_rate * 10000) / 100 + '%', fmtMoney_(q.vat)) + sum('ยอดสุทธิ (บาท)', fmtMoney_(q.net), true), 'width:auto;margin-left:auto'), 'vertical-align:bottom;width:44%') + '</tr>', 'margin-top:10px') +
    '<div style="margin-top:' + (forPdf ? '8px' : '14px') + '">' + (q.payment_terms ? '<p><b>เงื่อนไขการชำระเงิน</b> ' + esc_(q.payment_terms) + '</p>' : '') + (q.note ? '<p><b>หมายเหตุ</b> ' + esc_(q.note) + '</p>' : '') +
    (s.quote_footer ? '<p style="color:' + mute + '">' + esc_(s.quote_footer) + '</p>' : '') + '</div>' +
    T('<tr>' + td('<br><br>', 'width:12%') + td('<br><br>', line('1px', ink) + 'width:30%') + td('', 'width:16%') + td('<br><br>', line('1px', ink) + 'width:30%') + td('', 'width:12%') + '</tr>' +
      '<tr>' + td('') + td('ผู้เสนอราคา<br>' + small(esc_(s.company_name)), 'text-align:center;padding-top:6px') + td('') + td('ผู้อนุมัติสั่งซื้อ<br>' + small('วันที่ ........./........./.........'), 'text-align:center;padding-top:6px') + td('') + '</tr>', 'margin-top:' + (forPdf ? '20px' : '36px')) +
    '</div></body></html>';
}
/**
 * HTML → PDF the way it was checked against Google (2026-11-29): import as a Google Doc, export the Doc as PDF,
 * delete the Doc. Without the Drive service (not switched on) fall back to Apps Script's direct conversion.
 */
function pdfOf_(html, id, folder) {
  const src = Utilities.newBlob(html, 'text/html', id + '.html');
  if (typeof Drive === 'undefined' || !Drive.Files) return src.getAs('application/pdf');
  const doc = Drive.Files.create({ name: id + ' (ชั่วคราว ระบบกำลังทำ PDF)', mimeType: 'application/vnd.google-apps.document', parents: [folder.getId()] }, src);
  try { return DriveApp.getFileById(doc.id).getAs('application/pdf'); }
  finally { try { Drive.Files.remove(doc.id); } catch (e) { try { DriveApp.getFileById(doc.id).setTrashed(true); } catch (e2) { /* gone */ } } }
}
/**
 * Save the quotation as PDF in Drive (IN IDEA NETWORK/ใบเสนอราคา) and keep the link in ทะเบียนราคา.
 * The file is viewable by link so staff can forward it to the customer; only the previous PDF that this app made
 * for the same quotation (same folder, same name) is moved to the bin — never a file someone typed into the sheet.
 */
function quotePdf_(actor, id) {
  const q = getQuote_(id, null);
  if (!q.lines.length) fail_('ใบเสนอราคายังไม่มีรายการ');
  const folder = folder_('INI_QUOTE_FOLDER', ['IN IDEA NETWORK', 'ใบเสนอราคา']);
  const file = folder.createFile(pdfOf_(quoteHtml_(q, true), id, folder).setName(id + (q.status === 'ร่าง' ? ' (ร่าง)' : '') + '.pdf'));
  const shared = share_(file, true);
  const m = /\/d\/([\w-]+)/.exec(String(find_('quotes', 'id', id).pdf_link || ''));
  if (m && m[1] !== file.getId()) {
    try {
      const old = DriveApp.getFileById(m[1]), parents = old.getParents();
      if (old.getName().indexOf(id) === 0 && old.getMimeType() === 'application/pdf' && parents.hasNext() && parents.next().getId() === folder.getId()) old.setTrashed(true);
    } catch (e) { /* not ours or already gone */ }
  }
  return withLock_(() => {
    const row = find_('quotes', 'id', id); row.pdf_link = file.getUrl(); update_('quotes', row);
    audit_(actor, 'ออก PDF ใบเสนอราคา', 'quote', id, shared ? 'แชร์แบบมีลิงก์' : 'ไฟล์ส่วนตัว');
    return { url: file.getUrl(), shared: shared };
  });
}
