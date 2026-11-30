/**
 * Routes for the new back office (../inidea/public, bundled by build.mjs): /api/v2/...
 * The same tested functions as /api/admin/... (the sheet stays the database); this file only adapts names and shapes
 * to what the new screens expect, and adds what the old screens never had (installed devices, project page, master data).
 * Every route names its permission like ROUTES_ in Api.gs; answers go through iniStrip_ where they could hold cost or price.
 */
const V2_SERVICE_TH = { cabling: 'เดินสาย LAN/ไฟเบอร์', cctv: 'กล้องวงจรปิด CCTV', wifi: 'Wi-Fi / เราเตอร์', smart: 'Smart Systems' };
const V2_INSTALL = ['ติดตั้งแล้ว', 'ส่งมอบแล้ว', 'ส่งเคลม', 'ถอดคืน'];
const v2SeesAllReqs_ = a => a.perms.has('req:all') || a.perms.has('req:approve');
const v2Lead_ = l => Object.assign({}, l, { services: Array.isArray(l.services) ? l.services.join(',') : String(l.services || '') });

function v2Meta_(a) {
  const s = settings_(), c = p => a.perms.has(p);
  return { today: bkkDate_(), role_label: INI.ROLE_LABEL, project_status: INI.PROJECT, quote_status: INI.QUOTE, req_status: INI.REQ, lead_status: INI.LEAD,
    line_kind: INI.KIND, install_status: V2_INSTALL, emp_status: ['ใช้งาน', 'พ้นสภาพ'], services: INI.SERVICES, service_th: V2_SERVICE_TH, quote_moves: QUOTE_FLOW,
    categories: rows_('categories').map(x => ({ code: x.code, name: x.name, examples: x.examples })),
    locations: listLocations_().map(l => ({ id: l.id, name: l.name, active: l.active })),
    employees: rows_('employees').filter(e => e.status !== 'พ้นสภาพ').map(e => ({ id: e.id, name: e.name, duty: e.duty })),
    suppliers: c('stock:receive') || c('products:edit') ? listSuppliers_().map(v => ({ id: v.id, name: v.name })) : [],
    vat_rate: Number(s.vat_rate), sheet_url: c('export:sheet') ? ss_().getUrl() : '' };
}

/** Home: what needs doing now. Same numbers as the Node version (inidea/src/app.js dashboard). */
function v2Dashboard_(a) {
  const can = p => a.perms.has(p), out = { kpi: {} }, month = bkkDate_().slice(0, 7);
  if (can('stock:view')) {
    const prods = listProducts_();
    out.low = prods.filter(p => p.status !== 'ปกติ').sort((x, y) => (x.balance - x.reorder_point) - (y.balance - y.reorder_point)).slice(0, 12)
      .map(p => ({ id: p.id, name: p.name, unit: p.unit, balance: p.balance, reorder_point: p.reorder_point, status: p.status, available: p.available }));
    out.kpi.products = prods.length; out.kpi.low = prods.filter(p => p.status !== 'ปกติ').length;
  }
  if (can('req:approve') || can('req:all') || can('req:create') || can('team:lead')) {
    const pend = listRequisitions_({ status: 'รออนุมัติ' }).filter(r => seesReq_(a, r)), appr = listRequisitions_({ status: 'อนุมัติ' }).filter(r => seesReq_(a, r));
    out.req_pending = pend.slice(0, 12); out.req_to_issue = appr.slice(0, 12); out.kpi.req_pending = pend.length; out.kpi.req_to_issue = appr.length;
  }
  if (can('quotes:view')) {
    const today = Date.parse(bkkDate_());
    out.quotes_waiting = listQuotes_({ status: 'ส่งแล้ว' }).map(q => Object.assign(q, { days: Math.max(0, Math.round((today - Date.parse(bkkDate_(Date.parse(q.sent_at) || Date.now()))) / 864e5)) }));
    out.kpi.quotes_waiting = out.quotes_waiting.length;
    out.kpi.quotes_waiting_value = r2_(out.quotes_waiting.reduce((s, q) => s + q.net, 0));
    const all = listQuotes_({});
    out.kpi.won_month = r2_(all.filter(q => q.status === 'อนุมัติ' && q.decided_at && bkkDate_(Date.parse(q.decided_at)).slice(0, 7) === month).reduce((s, q) => s + q.net, 0));
    out.kpi.drafts = all.filter(q => q.status === 'ร่าง').length;
  }
  if (can('leads:view')) { const nl = listLeads_('ใหม่'); out.leads = nl.slice(0, 10).map(v2Lead_); out.kpi.leads_new = nl.length; }
  if (can('crm:view') || can('projects:pick')) out.kpi.projects_open = rows_('projects').filter(p => p.status !== 'ส่งมอบ' && p.status !== 'ยกเลิก').length;
  return iniStrip_(out, a.perms);
}

function v2Project_(a, id) {
  const p = getProject_(id), c = find_('customers', 'id', p.customer_id) || {};
  p.customer_phone = String(c.phone || '');
  p.requisitions = listRequisitions_({ project: id, mine: v2SeesAllReqs_(a) ? null : a.userId }).map(r => ({ id: r.id, status: r.status, created_at: r.created_at, need_date: r.need_date }));
  if (a.perms.has('quotes:view')) p.quotes = listQuotes_({ project: id }).map(q => ({ id: q.id, date: q.date, status: q.status, net: q.net }));
  p.installs = v2Installs_({ project: id });
  const used = {};
  rows_('movements').filter(m => m.project_id === id).forEach(m => { used[m.product_id] = r3_((used[m.product_id] || 0) + (m.type === 'เบิกออก' ? 1 : -1) * n_(m.qty)); });
  p.materials = Object.keys(used).sort().map(pid => { const pr = find_('products', 'id', pid) || {}; return { product_id: pid, product_name: pr.name || pid, unit: pr.unit || '', qty: used[pid] }; });
  return p;
}
function v2Quote_(a, id) {
  const q = getQuote_(id, a.perms);
  q.vat_amount = q.vat; q.baht_text = bahtText_(q.net); q.moves = QUOTE_FLOW[q.status] || [];
  q.customer = q.customer_id ? find_('customers', 'id', q.customer_id) : null; q.project = q.project_id ? getProject_(q.project_id) : null;
  return iniStrip_(q, a.perms);
}

/* ---------- installed devices (อุปกรณ์ติดตั้ง): the company tab, one row per device ---------- */
function v2Installs_(o) {
  o = o || {}; const q = String(o.q || '').toLowerCase();
  return rows_('installs').filter(i => (!o.project || i.project_id === o.project)).map(i => ({ id: i.id, project_id: i.project_id, product_id: i.product_id, serial: String(i.serial || ''), spot: i.spot,
    install_date: i.install_date || '', tech_id: i.tech_id || null, warranty_end: i.warranty_end || '', req_doc_no: i.req_doc_no || '', status: i.status || 'ติดตั้งแล้ว', link: i.link || '',
    product_name: nameOf_('products', i.product_id) || i.product_id, project_name: nameOf_('projects', i.project_id) || i.project_id, tech_name: nameOf_('employees', i.tech_id) }))
    .filter(i => !q || [i.id, i.serial, i.spot, i.product_name, i.project_name].join(' ').toLowerCase().indexOf(q) >= 0)
    .sort((x, y) => x.id < y.id ? 1 : -1);
}
function v2SaveInstall_(a, b) {
  const r = { project_id: text_(b.project_id, { required: true, max: 12, label: 'โครงการ' }), product_id: text_(b.product_id, { required: true, max: 24, label: 'สินค้า' }),
    serial: text_(b.serial, { max: 80, label: 'S/N' }), spot: text_(b.spot, { max: 120, label: 'จุดติดตั้ง' }), install_date: ymd_(b.install_date, { label: 'วันที่ติดตั้ง' }),
    tech_id: text_(b.tech_id, { max: 12 }) || a.employeeId || '', warranty_end: ymd_(b.warranty_end, { label: 'สิ้นสุดประกัน' }), req_doc_no: text_(b.req_doc_no, { max: 20, label: 'เลขเอกสารเบิก' }),
    status: oneOf_(b.status || 'ติดตั้งแล้ว', V2_INSTALL, 'สถานะ'), link: link_(b.link, 'ลิงก์รูป / ผลทดสอบ') };
  find_('projects', 'id', r.project_id) || fail_('ไม่พบโครงการ');
  find_('products', 'id', r.product_id) || fail_('ไม่พบสินค้า');
  if (r.req_doc_no && !rows_('reqs').some(q => q.id === r.req_doc_no && q.project_id === r.project_id)) fail_('ไม่พบใบเบิกนี้ในโครงการ');
  return withLock_(() => {
    const id = text_(b.id, { max: 12 });
    if (r.serial && rows_('installs').some(i => String(i.serial) === r.serial && i.product_id === r.product_id && i.id !== id && i.status !== 'ถอดคืน')) fail_('S/N นี้บันทึกติดตั้งไว้แล้ว');
    if (id) { const i = find_('installs', 'id', id) || fail_('ไม่พบรายการ', 404); Object.assign(i, r); update_('installs', i); audit_(a, 'แก้ไขอุปกรณ์ติดตั้ง', 'install', id, r.serial); return id; }
    const nid = nextId_('I', 'installs', 'id');
    append_('installs', [Object.assign({ id: nid }, r)]);
    audit_(a, 'บันทึกอุปกรณ์ติดตั้ง', 'install', nid, r.project_id + ' ' + r.product_id + ' ' + r.serial);
    return nid;
  });
}
function v2SaveCategory_(a, b) {
  const code = text_(b.code, { required: true, max: 12, label: 'รหัสหมวด' }).toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,11}$/.test(code)) fail_('รหัสหมวดใช้ A-Z 0-9 ขึ้นต้นด้วยตัวอักษร (2–12 ตัว)');
  const r = { name: text_(b.name, { required: true, max: 80, label: 'ชื่อหมวด' }), examples: text_(b.examples, { max: 200, label: 'ตัวอย่างอุปกรณ์' }) };
  return withLock_(() => {
    const c = find_('categories', 'code', code);
    if (c) { Object.assign(c, r); update_('categories', c); audit_(a, 'แก้หมวดระบบ', 'category', code, r.name); }
    else { append_('categories', [Object.assign({ code: code }, r)]); audit_(a, 'เพิ่มหมวดระบบ', 'category', code, r.name); }
    return code;
  });
}

const V2_MASTER_ = {
  employees: { list: () => listEmployees_(false), save: (a, b) => saveEmployee_(a, b, b.id || undefined) },
  suppliers: { list: () => listSuppliers_(), save: (a, b) => saveSupplier_(a, b, b.id || undefined) },
  locations: { list: () => listLocations_(), save: (a, b) => saveLocation_(a, Object.assign({}, b, { active: b.active !== false }), b.id || undefined) },
  categories: { list: () => rows_('categories').map(x => ({ code: x.code, name: x.name, examples: x.examples })), save: v2SaveCategory_ }
};

let V2_ROUTES_MEMO_ = null;
/** Built on first use (Apps Script may load V2.gs before Api.gs, where route_ lives). */
function v2Routes_() { return V2_ROUTES_MEMO_ || (V2_ROUTES_MEMO_ = v2Build_()); }
function v2Build_() {
  return (() => {
  const R = (m, p, perm, fn) => route_(m, '/api/v2' + p, perm, fn), S = (x, d) => iniStrip_(d, x.a.perms);
  return [
    R('GET', '/meta', null, x => v2Meta_(x.a)),
    R('GET', '/dashboard', 'dash:view', x => v2Dashboard_(x.a)),
    R('GET', '/leads', 'leads:view', x => listLeads_(x.q.status).map(v2Lead_)),
    R('POST', '/leads/:id', 'leads:edit', x => v2Lead_(updateLead_(x.a, x.p.id, x.b))),
    R('POST', '/leads/:id/convert', 'leads:edit', x => { if (!x.a.perms.has('crm:edit')) fail_('ไม่มีสิทธิ์', 403); return convertLead_(x.a, x.p.id, x.b); }),
    R('GET', '/customers', 'crm:view', x => {
      const won = {}; rows_('quotes').filter(q => q.status === 'อนุมัติ').forEach(q => { won[q.customer_id] = r2_((won[q.customer_id] || 0) + n_(q.net)); });
      return listCustomers_({ q: x.q.q }).map(c => Object.assign(c, { project_count: c.projects, won_total: won[c.id] || 0 }));
    }),
    R('GET', '/customers/:id', 'crm:view', x => { const c = listCustomers_({}).find(y => y.id === x.p.id) || fail_('ไม่พบลูกค้า', 404); c.projects = listProjects_({ customer: c.id }); return c; }),
    R('POST', '/customers', 'crm:edit', x => ({ id: saveCustomer_(x.a, x.b, x.b.id || undefined) })),
    R('GET', '/projects', ['crm:view', 'projects:pick'], x => {
      const rows = listProjects_({ q: x.q.q, status: x.q.status }).filter(p => x.q.open !== '1' || (p.status !== 'ส่งมอบ' && p.status !== 'ยกเลิก'));
      return x.a.perms.has('crm:view') ? rows : rows.map(p => ({ id: p.id, name: p.name, customer_name: p.customer_name, status: p.status, address: p.address }));
    }),
    R('GET', '/projects/:id', ['crm:view', 'projects:pick'], x => v2Project_(x.a, x.p.id)),
    R('POST', '/projects', 'crm:edit', x => ({ id: saveProject_(x.a, x.b, x.b.id || undefined) })),
    R('GET', '/products', 'stock:view', x => S(x, listProducts_({ q: x.q.q, category: x.q.category, status: x.q.status, inactive: x.q.inactive === '1' }))),
    R('GET', '/products/:id', 'stock:view', x => S(x, getProduct_(x.p.id))),
    R('POST', '/products', 'products:edit', x => ({ id: saveProduct_(x.a, x.b, x.b.id || undefined) })),
    R('GET', '/movements', 'stock:view', x => S(x, listMovements_({ product: x.q.product, doc: x.q.doc, project: x.q.project }))),
    R('POST', '/receipts', 'stock:receive', x => ({ doc: createReceipt_(x.a, x.b).id })),
    // everyone who handles requisitions sees all; others their own, and a หัวหน้า also their ลูกทีม's (seesReq_)
    R('GET', '/requisitions', ['req:create', 'req:all', 'req:approve', 'team:lead'], x => listRequisitions_({ status: x.q.status, project: x.q.project }).filter(r => seesReq_(x.a, r))),
    R('GET', '/requisitions/:id', ['req:create', 'req:all', 'req:approve', 'team:lead'], x => { const r = getRequisition_(x.p.id); if (!seesReq_(x.a, r)) fail_('ไม่ใช่ใบเบิกของคุณ', 403); return r; }),
    R('POST', '/requisitions', 'req:create', x => ({ id: createRequisition_(x.a, x.b).id })),
    R('POST', '/requisitions/:id/approve', ['req:approve', 'team:lead'], x => { mayApprove_(x.a, x.p.id); return approveRequisition_(x.a, x.p.id); }),
    R('POST', '/requisitions/:id/reject', ['req:approve', 'team:lead'], x => { mayApprove_(x.a, x.p.id); return rejectRequisition_(x.a, x.p.id, x.b.reason); }),
    R('POST', '/requisitions/:id/issue', 'req:issue', x => issueRequisition_(x.a, x.p.id, x.b)),
    R('POST', '/requisitions/:id/cancel', ['req:create', 'req:approve'], x => cancelRequisition_(x.a, x.p.id, x.b.reason)),
    R('GET', '/quotes', 'quotes:view', x => listQuotes_({ status: x.q.status, q: x.q.q, project: x.q.project })),
    R('GET', '/quotes/:id', 'quotes:view', x => v2Quote_(x.a, x.p.id)),
    R('POST', '/quotes', 'quotes:edit', x => x.b.id ? ({ id: (updateQuote_(x.a, x.b.id, x.b), x.b.id) }) : ({ id: createQuote_(x.a, x.b).id })),
    R('POST', '/quotes/:id/status', 'quotes:edit', x => (setQuoteStatus_(x.a, x.p.id, x.b.status), v2Quote_(x.a, x.p.id))),
    R('POST', '/quotes/:id/copy', 'quotes:edit', x => ({ id: copyQuote_(x.a, x.p.id) })),
    R('GET', '/quotes/:id/print', 'quotes:view', x => ({ html: quoteHtml_(getQuote_(x.p.id, null), false) })),
    R('POST', '/quotes/:id/pdf', 'quotes:edit', x => quotePdf_(x.a, x.p.id)),
    R('GET', '/installs', ['installs:edit', 'crm:view'], x => v2Installs_({ project: x.q.project, q: x.q.q })),
    R('POST', '/installs', 'installs:edit', x => ({ id: v2SaveInstall_(x.a, x.b) })),
    R('GET', '/master/:kind', null, x => (V2_MASTER_[x.p.kind] || fail_('ไม่พบประเภทข้อมูล', 404)).list()),
    R('POST', '/master/:kind', 'settings:edit', x => ({ id: (V2_MASTER_[x.p.kind] || fail_('ไม่พบประเภทข้อมูล', 404)).save(x.a, x.b) })),
    R('GET', '/portfolio', 'portfolio:edit', () => listPortfolio_(false, true)),
    R('POST', '/portfolio', 'portfolio:edit', x => ({ id: addPortfolio_(x.a, x.b) })),
    R('POST', '/portfolio/:id', 'portfolio:edit', x => { if (x.b.delete) deletePortfolio_(x.a, x.p.id); else updatePortfolio_(x.a, x.p.id, { published: !!x.b.published }); return { ok: true }; }),
    R('GET', '/users', 'users:manage', () => listUsers_()),
    R('POST', '/users', 'users:manage', x => createUser_(x.a, { username: x.b.username, role: x.b.role, employee_id: x.b.employee_id })),
    R('POST', '/users/:id', 'users:manage', x => x.b.reset ? resetPassword_(x.a, Number(x.p.id)) : updateUser_(x.a, Number(x.p.id), { role: x.b.role, active: x.b.active })),
    R('GET', '/settings', 'settings:edit', () => settings_()),
    R('POST', '/settings', 'settings:edit', x => saveSettings_(x.a, x.b)),
    R('GET', '/audit', 'audit:view', x => rows_('audit').slice(-500).reverse().map(r => ({ at: r.at, username: r.username, action: r.action, entity: r.entity, entity_id: r.entity_id, detail: r.detail }))),
    R('GET', '/export', 'export:sheet', () => Object.keys(TABS).filter(k => !TABS[k].app).map(k => ({ tab: TABS[k].name, columns: TABS[k].cols.length, rows: rows_(k).length })))
  ];
  })();
}
