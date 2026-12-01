/** Business rules on top of the sheet (same behaviour as the Node version's src/domain/*). */
const n_ = v => Number(v) || 0;
const EPS_ = 1e-9;
const stockStatus_ = (b, reorder) => b < -EPS_ ? 'ติดลบ' : b <= reorder + EPS_ ? 'ถึงจุดสั่งซื้อ' : 'ปกติ';
const nameOf_ = (key, id) => { const r = id ? find_(key, 'id', id) : null; return r ? r.name : ''; };
const srcOf_ = m => /^RQ-/.test(m.doc_no) ? 'issue' : m.site_label === 'ยอดตั้งต้น' ? 'opening' : m.project_id ? 'return' : 'purchase';
const usernameOf_ = id => { const u = id ? find_('users', 'id', id) : null; return u ? u.username : ''; };

/* ---------- stock ---------- */
function stockMap_() {
  const m = {};
  for (const r of rows_('movements')) {
    const s = m[r.product_id] || (m[r.product_id] = { received: 0, issued: 0, balance: 0, byLoc: {} }), q = n_(r.qty), sign = r.type === 'รับเข้า' ? 1 : r.type === 'เบิกออก' ? -1 : 0;
    if (sign > 0) s.received = r3_(s.received + q); else if (sign < 0) s.issued = r3_(s.issued + q);
    s.byLoc[r.location_id] = r3_((s.byLoc[r.location_id] || 0) + sign * q); s.balance = r3_(s.received - s.issued);
  }
  return m;
}
function reservedMap_() {
  const m = {}, approved = {};
  rows_('reqs').forEach(q => { if (q.status === 'อนุมัติ') approved[q.id] = q.location_id; });
  for (const l of rows_('reqLines')) { if (!(l.req_id in approved)) continue; const s = m[l.product_id] || (m[l.product_id] = { total: 0, byLoc: {} }); s.total = r3_(s.total + n_(l.qty)); s.byLoc[approved[l.req_id]] = r3_((s.byLoc[approved[l.req_id]] || 0) + n_(l.qty)); }
  return m;
}
function balanceAt_(productId, loc) { return r3_(rows_('movements').reduce((a, m) => a + (m.product_id === productId && m.location_id === loc ? (m.type === 'รับเข้า' ? 1 : -1) * n_(m.qty) : 0), 0)); }
function listProducts_(o) {
  o = o || {};
  const stock = stockMap_(), res = reservedMap_(), cats = {}, sups = {}, last = {};
  rows_('categories').forEach(c => { cats[c.code] = c.name; }); rows_('suppliers').forEach(s => { sups[s.id] = s.name; });
  rows_('movements').forEach(m => { if (srcOf_(m) === 'purchase' && m.unit_cost !== '' && m.unit_cost != null) last[m.product_id] = n_(m.unit_cost); });
  const q = String(o.q || '').trim().toLowerCase();
  return rows_('products').filter(p => (o.inactive || !p.inactive) && (!o.category || p.category === o.category) && (!q || [p.id, p.name, p.brand, p.model, p.spec].join(' ').toLowerCase().indexOf(q) >= 0))
    .map(p => {
      const s = stock[p.id] || { received: 0, issued: 0, balance: 0, byLoc: {} }, r = res[p.id] || { total: 0 }, reorder = n_(p.reorder_point);
      return { id: p.id, name: p.name, unit: p.unit, reorder_point: reorder, category: p.category, category_name: cats[p.category] || p.category, brand: p.brand, model: p.model, spec: p.spec,
        supplier_id: p.supplier_id || null, supplier_name: sups[p.supplier_id] || '', cost_ref: n_(p.cost_ref), price_ref: n_(p.price_ref), active: p.inactive ? 0 : 1,
        received: s.received, issued: s.issued, balance: s.balance, by_location: s.byLoc, reserved: r.total, available: r3_(s.balance - r.total), status: stockStatus_(s.balance, reorder),
        stock_value: r2_(Math.max(0, s.balance) * n_(p.cost_ref)), last_cost: p.id in last ? last[p.id] : null };
    }).filter(p => !o.status || p.status === o.status).sort((a, b) => a.category < b.category ? -1 : a.category > b.category ? 1 : a.id < b.id ? -1 : 1);
}
function getProduct_(id) {
  const p = listProducts_({ inactive: true }).find(x => x.id === id) || fail_('ไม่พบสินค้า ' + id, 404);
  p.movements = listMovements_({ product: id, limit: 100 });
  return p;
}
function saveProduct_(actor, input, id) {
  const row = {
    name: text_(input.name, { required: true, max: 160, label: 'ชื่ออุปกรณ์ / รุ่น' }), unit: text_(input.unit, { required: true, max: 20, label: 'หน่วย' }),
    reorder_point: r3_(num_(input.reorder_point == null ? 0 : input.reorder_point, { max: 1e7, label: 'จุดสั่งซื้อ' })), category: text_(input.category, { required: true, max: 12, label: 'หมวด' }),
    brand: text_(input.brand, { max: 60 }), model: text_(input.model, { max: 80 }), spec: text_(input.spec, { max: 300, label: 'สเปก' }), supplier_id: text_(input.supplier_id, { max: 12 }),
    cost_ref: r2_(num_(input.cost_ref == null ? 0 : input.cost_ref, { max: 1e8, label: 'ต้นทุนอ้างอิง' })), price_ref: r2_(num_(input.price_ref == null ? 0 : input.price_ref, { max: 1e8, label: 'ราคาขายอ้างอิง' })),
    inactive: input.active === false || input.active === 0 ? 'เลิกใช้' : ''
  };
  return withLock_(() => {
    if (!find_('categories', 'code', row.category)) fail_('ไม่พบหมวด ' + row.category);
    if (row.supplier_id && !find_('suppliers', 'id', row.supplier_id)) fail_('ไม่พบผู้จำหน่าย');
    if (id) {
      const was = find_('products', 'id', id) || fail_('ไม่พบสินค้า ' + id, 404);
      if (!actor.perms.has('cost:view')) row.cost_ref = n_(was.cost_ref);
      if (!actor.perms.has('price:view')) row.price_ref = n_(was.price_ref);
      if (was.category !== row.category && rows_('movements').some(m => m.product_id === id)) fail_('เปลี่ยนหมวดของสินค้าที่มีความเคลื่อนไหวแล้วไม่ได้');
      Object.assign(was, row); update_('products', was);
      audit_(actor, 'แก้สินค้า', 'product', id, row.name); return id;
    }
    if (!actor.perms.has('cost:view')) row.cost_ref = 0;
    if (!actor.perms.has('price:view')) row.price_ref = 0;
    const nid = nextId_(row.category, 'products', 'id');
    append_('products', [Object.assign({ id: nid }, row)]);
    audit_(actor, 'เพิ่มสินค้า', 'product', nid, row.name); return nid;
  });
}
function listMovements_(o) {
  o = o || {};
  const prods = {}, locs = {};
  rows_('products').forEach(p => { prods[p.id] = p; }); rows_('locations').forEach(l => { locs[l.id] = l.name; });
  return rows_('movements').filter(m => (!o.product || m.product_id === o.product) && (!o.doc || m.doc_no === o.doc) && (!o.project || m.project_id === o.project))
    .map(m => ({ id: m.id, date: m.date, doc_no: m.doc_no, site_label: m.site_label, responsible: m.responsible, product_id: m.product_id, type: m.type, qty: n_(m.qty), note: m.note,
      project_id: m.project_id || null, location_id: m.location_id, employee_id: m.employee_id || null, supplier_id: m.supplier_id || null, unit_cost: m.unit_cost === '' || m.unit_cost == null ? null : n_(m.unit_cost),
      evidence: m.evidence, source: srcOf_(m), product_name: (prods[m.product_id] || {}).name || m.product_id, unit: (prods[m.product_id] || {}).unit || '', location_name: locs[m.location_id] || m.location_id, _row: m._row }))
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b._row - a._row).slice(0, o.limit || 300).map(m => { delete m._row; return m; });
}
function moveRow_(o) {
  return { date: o.date, doc_no: o.doc_no, site_label: o.site_label || '', responsible: o.responsible || '', product_id: o.product_id, type: o.type, qty: o.qty, note: o.note || '', id: o.id,
    project_id: o.project_id || '', location_id: o.location_id, employee_id: o.employee_id || '', supplier_id: o.supplier_id || '', unit_cost: o.unit_cost == null ? '' : o.unit_cost, evidence: o.evidence || '' };
}
function positiveQty_(value, max, label) {
  const qty = r3_(num_(value, { gt: true, max: max, label: label }));
  if (qty === 0) fail_(label + ' ปัดเป็นศูนย์ กรุณาระบุจำนวนอย่างน้อย 0.001');
  return qty;
}
function createReceipt_(actor, input) {
  const source = ['purchase', 'opening', 'return'].indexOf(input.source) >= 0 ? input.source : fail_('ประเภทการรับเข้าไม่ถูกต้อง');
  const location_id = text_(input.location_id, { required: true, max: 12, label: 'จุดเก็บ' }), supplier_id = text_(input.supplier_id, { max: 12 }), project_id = text_(input.project_id, { max: 12 });
  const date = ymd_(input.date) || bkkDate_();
  if (date > bkkDate_()) fail_('วันที่รับเข้าต้องไม่เกินวันนี้');
  const note = text_(input.note, { max: 300 }), evidence = link_(input.evidence, 'ลิงก์หลักฐาน');
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length || lines.length > 100) fail_('ต้องมีรายการ 1–100 บรรทัด');
  return withLock_(() => once_('receipt', tok_(input.token), () => {
    const loc = find_('locations', 'id', location_id);
    if (!loc || loc.inactive) fail_('ไม่พบจุดเก็บ (หรือปิดใช้แล้ว)');
    if (supplier_id && !find_('suppliers', 'id', supplier_id)) fail_('ไม่พบผู้จำหน่าย');
    const project = project_id ? find_('projects', 'id', project_id) || fail_('ไม่พบโครงการ') : null;
    if (source === 'return' && !project) fail_('การคืนของจากหน้างานต้องระบุโครงการ');
    const seen = {};
    const clean = lines.map((l, i) => {
      const pid = text_(l.product_id, { required: true, max: 24, label: 'รหัสสินค้า (บรรทัด ' + (i + 1) + ')' });
      if (seen[pid]) fail_('สินค้า ' + pid + ' ซ้ำในเอกสารเดียวกัน'); seen[pid] = 1;
      const p = find_('products', 'id', pid);
      if (!p || p.inactive) fail_('ไม่พบสินค้า ' + pid + ' (หรือเลิกใช้แล้ว)');
      const qty = positiveQty_(l.qty, 1e7, 'จำนวน ' + p.name + ' ');
      const cost = l.unit_cost === '' || l.unit_cost == null || !actor.perms.has('cost:view') ? null : r2_(num_(l.unit_cost, { max: 1e8, label: 'ต้นทุนต่อหน่วย ' }));
      if (source === 'opening' && rows_('movements').some(m => m.product_id === p.id && m.location_id === loc.id)) fail_('ยอดตั้งต้นของ ' + p.name + ' ที่ ' + loc.name + ' ลงไปแล้ว — ใช้ "ซื้อเข้า" หรือ "คืนของ" แทน');
      return { p: p, qty: qty, cost: cost };
    });
    const doc = nextId_('RC', 'movements', 'doc_no', { monthly: true });
    let mv = nextId_('MV', 'movements', 'id', { width: 6 }), seq = Number(mv.slice(3));
    const label = project ? project.id + ' ' + project.name : source === 'opening' ? 'ยอดตั้งต้น' : '';
    append_('movements', clean.map(c => moveRow_({ date: date, doc_no: doc, site_label: label, responsible: actor.employeeName || actor.username, product_id: c.p.id, type: 'รับเข้า', qty: c.qty,
      note: note, id: 'MV-' + String(seq++).padStart(6, '0'), project_id: project ? project.id : '', location_id: loc.id, employee_id: actor.employeeId || '', supplier_id: supplier_id, unit_cost: c.cost, evidence: evidence })));
    audit_(actor, { purchase: 'รับเข้า (ซื้อ)', opening: 'ยอดตั้งต้น', return: 'คืนของจากหน้างาน' }[source], 'receipt', doc, clean.map(c => c.p.id + '×' + c.qty).join(', '));
    return doc;
  }));
}
function listReceipts_() {
  const g = {}, locs = {}, sups = {};
  rows_('locations').forEach(l => { locs[l.id] = l.name; }); rows_('suppliers').forEach(s => { sups[s.id] = s.name; });
  rows_('movements').filter(m => m.type === 'รับเข้า').forEach(m => {
    const r = g[m.doc_no] || (g[m.doc_no] = { doc_no: m.doc_no, date: m.date, source: srcOf_(m), location_name: locs[m.location_id] || m.location_id, supplier_name: sups[m.supplier_id] || '', site_label: m.site_label, lines: 0, responsible: m.responsible, cost_total: 0, _row: m._row });
    r.lines++; r.cost_total = r2_(r.cost_total + n_(m.unit_cost) * n_(m.qty));
  });
  return Object.keys(g).map(k => g[k]).sort((a, b) => b._row - a._row).slice(0, 100).map(r => { r.created_at = r.date; delete r._row; return r; });
}

/* ---------- requisitions ---------- */
function reqOut_(q) {
  const p = find_('projects', 'id', q.project_id) || {}, c = find_('customers', 'id', p.customer_id) || {}, e = q.requester_id ? find_('employees', 'id', q.requester_id) : null;
  return { id: q.id, project_id: q.project_id, project_name: p.name || q.project_id, project_status: p.status || '', customer_name: c.name || '', location_id: q.location_id, location_name: nameOf_('locations', q.location_id) || q.location_id,
    requester_id: q.requester_id || null, requester_name: e ? e.name : '', requester_user: n_(q.requester_user), requester_username: usernameOf_(q.requester_user), status: q.status, need_date: q.need_date || '', note: q.note || '',
    created_at: q.created_at, approved_by: q.approved_by || null, approved_by_name: usernameOf_(q.approved_by), approved_at: q.approved_at || '', issued_by: q.issued_by || null, issued_by_name: usernameOf_(q.issued_by), issued_at: q.issued_at || '', reason: q.reason || '' };
}
function getRequisition_(id) {
  const q = find_('reqs', 'id', id) || fail_('ไม่พบใบเบิก ' + id, 404), r = reqOut_(q);
  r.lines = rows_('reqLines').filter(l => l.req_id === id).sort((a, b) => n_(a.seq) - n_(b.seq)).map(l => { const p = find_('products', 'id', l.product_id) || {};
    return { seq: n_(l.seq), product_id: l.product_id, qty: n_(l.qty), issued: n_(l.issued), product_name: p.name || l.product_id, unit: p.unit || '', at_location: balanceAt_(l.product_id, q.location_id) }; });
  return r;
}
function listRequisitions_(o) {
  o = o || {};
  const counts = {}; rows_('reqLines').forEach(l => { counts[l.req_id] = (counts[l.req_id] || 0) + 1; });
  return rows_('reqs').filter(q => (!o.status || q.status === o.status) && (!o.mine || n_(q.requester_user) === o.mine) && (!o.project || q.project_id === o.project))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 300).map(q => Object.assign(reqOut_(q), { line_count: counts[q.id] || 0 }));
}
function createRequisition_(actor, input) {
  const project_id = text_(input.project_id, { required: true, max: 12, label: 'โครงการ' }), location_id = text_(input.location_id, { required: true, max: 12, label: 'จุดเก็บที่จะเบิก' });
  const need_date = ymd_(input.need_date, { label: 'วันที่ต้องใช้' }), note = text_(input.note, { max: 300 });
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (!lines.length || lines.length > 50) fail_('ต้องมีรายการ 1–50 บรรทัด');
  return withLock_(() => once_('requisition', tok_(input.token), () => {
    const project = find_('projects', 'id', project_id) || fail_('ไม่พบโครงการ');
    if (project.status === 'ยกเลิก') fail_('โครงการนี้ถูกยกเลิกแล้ว');
    const loc = find_('locations', 'id', location_id);
    if (!loc || loc.inactive) fail_('ไม่พบจุดเก็บ (หรือปิดใช้แล้ว)');
    const seen = {};
    const clean = lines.map((l, i) => {
      const pid = text_(l.product_id, { required: true, max: 24, label: 'สินค้า (บรรทัด ' + (i + 1) + ')' });
      if (seen[pid]) fail_('สินค้า ' + pid + ' ซ้ำในใบเบิก'); seen[pid] = 1;
      const p = find_('products', 'id', pid);
      if (!p || p.inactive) fail_('ไม่พบสินค้า ' + pid + ' (หรือเลิกใช้แล้ว)');
      return { p: p, qty: positiveQty_(l.qty, 1e6, 'จำนวน ' + p.name + ' ') };
    });
    const id = nextId_('RQ', 'reqs', 'id', { monthly: true });
    append_('reqs', [{ id: id, project_id: project.id, location_id: location_id, requester_id: actor.employeeId || '', requester_user: actor.userId, status: 'รออนุมัติ', need_date: need_date, note: note,
      created_at: nowIso_(), approved_by: '', approved_at: '', issued_by: '', issued_at: '', reason: '' }]);
    append_('reqLines', clean.map((c, i) => ({ req_id: id, seq: i + 1, product_id: c.p.id, qty: c.qty, issued: 0 })));
    audit_(actor, 'ขอเบิก', 'requisition', id, project.id + ': ' + clean.map(c => c.p.id + '×' + c.qty).join(', '));
    return id;
  }));
}
function setReq_(id, patch) { const q = find_('reqs', 'id', id); Object.assign(q, patch); update_('reqs', q); }
function approveRequisition_(actor, id) {
  return withLock_(() => {
    const r = getRequisition_(id);
    if (r.status !== 'รออนุมัติ') fail_('ใบเบิกนี้ ' + r.status + ' แล้ว', 409);
    if (r.requester_user === actor.userId && actor.role !== 'owner') fail_('อนุมัติใบเบิกของตัวเองไม่ได้ — ให้ผู้จัดการคนอื่นอนุมัติ', 403);
    setReq_(id, { status: 'อนุมัติ', approved_by: actor.userId, approved_at: nowIso_() });
    audit_(actor, 'อนุมัติใบเบิก', 'requisition', id);
    return getRequisition_(id);
  });
}
function rejectRequisition_(actor, id, reason) {
  const why = text_(reason, { required: true, max: 300, label: 'เหตุผลที่ไม่อนุมัติ' });
  return withLock_(() => {
    const r = getRequisition_(id);
    if (r.status !== 'รออนุมัติ') fail_('ใบเบิกนี้ ' + r.status + ' แล้ว', 409);
    setReq_(id, { status: 'ไม่อนุมัติ', approved_by: actor.userId, approved_at: nowIso_(), reason: why });
    audit_(actor, 'ไม่อนุมัติใบเบิก', 'requisition', id, why);
    return getRequisition_(id);
  });
}
function cancelRequisition_(actor, id, reason) {
  const why = text_(reason, { max: 300 });
  return withLock_(() => {
    const r = getRequisition_(id);
    if (['รออนุมัติ', 'อนุมัติ'].indexOf(r.status) < 0) fail_('ยกเลิกใบเบิกที่ ' + r.status + ' แล้วไม่ได้', 409);
    if (r.requester_user !== actor.userId && !actor.perms.has('req:approve')) fail_('ยกเลิกได้เฉพาะผู้ขอเบิกหรือผู้อนุมัติ', 403);
    setReq_(id, { status: 'ยกเลิก', reason: why });
    audit_(actor, 'ยกเลิกใบเบิก', 'requisition', id, why);
    return getRequisition_(id);
  });
}
function issueRequisition_(actor, id, input) {
  input = input || {};
  return withLock_(() => {
    const r = getRequisition_(id);
    if (r.status !== 'อนุมัติ') fail_(r.status === 'รออนุมัติ' ? 'ใบเบิกยังไม่ได้รับอนุมัติ' : 'ใบเบิกนี้ ' + r.status + ' แล้ว', 409);
    const want = {}; (Array.isArray(input.lines) ? input.lines : []).forEach(l => { want[Number(l.seq)] = l.qty; });
    const plan = r.lines.map(l => {
      const give = Number(l.seq) in want ? r3_(num_(want[l.seq], { max: l.qty, label: 'จำนวนจ่าย ' + l.product_name + ' ' })) : l.qty;
      return Object.assign({}, l, { give: give });
    });
    if (!plan.some(l => l.give > 0)) fail_('ต้องจ่ายอย่างน้อย 1 รายการ');
    for (const l of plan) { const have = balanceAt_(l.product_id, r.location_id); if (l.give > have + EPS_) fail_('สต็อก ' + l.product_name + ' ที่ ' + r.location_name + ' ไม่พอ: มี ' + have + ' ' + l.unit + ' ต้องการ ' + l.give + ' ' + l.unit, 409); }
    let seq = Number(nextId_('MV', 'movements', 'id', { width: 6 }).slice(3));
    const date = bkkDate_(), now = nowIso_();
    append_('movements', plan.filter(l => l.give > 0).map(l => moveRow_({ date: date, doc_no: id, site_label: r.project_id + ' ' + r.project_name, responsible: r.requester_name || r.requester_username,
      product_id: l.product_id, type: 'เบิกออก', qty: l.give, note: r.note, id: 'MV-' + String(seq++).padStart(6, '0'), project_id: r.project_id, location_id: r.location_id, employee_id: r.requester_id || '' })));
    for (const l of plan) { const row = rows_('reqLines').find(x => x.req_id === id && n_(x.seq) === l.seq); row.issued = l.give; update_('reqLines', row); }
    setReq_(id, { status: 'จ่ายแล้ว', issued_by: actor.userId, issued_at: now });
    if (r.project_status === 'รอติดตั้ง') { const p = find_('projects', 'id', r.project_id); p.status = 'กำลังติดตั้ง'; update_('projects', p); }
    audit_(actor, 'จ่ายของตามใบเบิก', 'requisition', id, plan.filter(l => l.give > 0).map(l => l.product_id + '×' + l.give).join(', '));
    return getRequisition_(id);
  });
}

/* ---------- quotations ---------- */
function quoteLines_(id) { return rows_('lines').filter(l => l.quote_id === id).sort((a, b) => n_(a.seq) - n_(b.seq)); }
function quoteTotals_(lines, vat) { const sub = r2_(lines.reduce((a, l) => a + r2_(n_(l.qty) * n_(l.unit_price)), 0)), net = r2_(sub * (1 + n_(vat))); return { subtotal: sub, net: net, vat: r2_(net - sub) }; }
function quoteOut_(q, withLines, perms) {
  const lines = quoteLines_(q.id), t = quoteTotals_(lines, q.vat_rate), p = q.project_id ? find_('projects', 'id', q.project_id) : null;
  const out = { id: q.id, date: q.date, customer_name: q.customer_name, project_name: q.project_name, status: q.status, subtotal: t.subtotal, vat_rate: n_(q.vat_rate), net: t.net, vat: t.vat,
    customer_id: q.customer_id || null, project_id: q.project_id || null, valid_until: q.valid_until, payment_terms: q.payment_terms, author_id: q.author_id || null, author_name: nameOf_('employees', q.author_id),
    pdf_link: q.pdf_link || '', note: q.note || '', sent_at: q.sent_at || '', decided_at: q.decided_at || '', updated_at: q.updated_at || '', created_at: q.updated_at || q.date, project_status: p ? p.status : '' };
  if (withLines) {
    out.lines = lines.map(l => ({ quote_id: l.quote_id, seq: n_(l.seq), description: l.description, unit: l.unit, qty: n_(l.qty), unit_price: n_(l.unit_price), amount: r2_(n_(l.qty) * n_(l.unit_price)), kind: l.kind, product_id: l.product_id || null }));
    if (perms && perms.has('cost:view')) { const cost = r2_(out.lines.reduce((a, l) => { const pr = l.product_id ? find_('products', 'id', l.product_id) : null; return a + (pr ? r2_(l.qty * n_(pr.cost_ref)) : 0); }, 0)); out.cost_total = cost; out.margin = out.subtotal ? r2_((out.subtotal - cost) / out.subtotal * 100) : 0; }
  }
  return out;
}
function getQuote_(id, perms) { return quoteOut_(find_('quotes', 'id', id) || fail_('ไม่พบใบเสนอราคา ' + id, 404), true, perms); }
function listQuotes_(o) {
  o = o || {};
  const q = String(o.q || '').toLowerCase();
  return rows_('quotes').filter(x => (!o.status || x.status === o.status) && (!o.project || x.project_id === o.project) && (!q || [x.id, x.customer_name, x.project_name].join(' ').toLowerCase().indexOf(q) >= 0))
    .sort((a, b) => b._row - a._row).map(x => quoteOut_(x, false));
}
function quoteNames_(customer_id, project_id) {
  const c = find_('customers', 'id', customer_id) || fail_('ไม่พบลูกค้า ' + customer_id);
  const p = project_id ? find_('projects', 'id', project_id) || fail_('ไม่พบโครงการ ' + project_id) : null;
  if (p && p.customer_id !== c.id) fail_('โครงการนี้เป็นของลูกค้ารายอื่น');
  return { c: c, p: p };
}
function quoteHeader_(input, s, cur) {
  cur = cur || {};
  const vat = input.vat_rate === undefined || input.vat_rate === '' ? (cur.vat_rate !== undefined && cur.vat_rate !== '' ? n_(cur.vat_rate) : Number(s.vat_rate)) : num_(input.vat_rate, { max: 0.2, label: 'อัตรา VAT' });
  return { customer_id: text_(input.customer_id == null ? cur.customer_id : input.customer_id, { required: true, max: 12, label: 'ลูกค้า' }),
    project_id: text_(input.project_id === undefined ? cur.project_id : input.project_id, { max: 12 }), date: ymd_(input.date == null ? cur.date : input.date) || bkkDate_(),
    valid_until: ymd_(input.valid_until == null ? cur.valid_until : input.valid_until, { label: 'วันยืนราคา' }),
    payment_terms: text_(input.payment_terms == null ? (cur.payment_terms != null ? cur.payment_terms : s.payment_terms) : input.payment_terms, { max: 300, label: 'เงื่อนไขชำระ' }),
    vat_rate: Math.round(vat * 10000) / 10000, note: text_(input.note == null ? cur.note : input.note, { max: 1000, label: 'หมายเหตุ' }), pdf_link: cur.pdf_link || '' };
}
function cleanQuoteLines_(lines) {
  if (!Array.isArray(lines)) fail_('รายการไม่ถูกต้อง');
  if (lines.length > 200) fail_('ใบเสนอราคามีได้ไม่เกิน 200 บรรทัด');
  return lines.map((l, i) => {
    const n = ' (บรรทัด ' + (i + 1) + ')', pid = text_(l.product_id, { max: 24 }), p = pid ? find_('products', 'id', pid) || fail_('ไม่พบสินค้า ' + pid) : null;
    const qty = positiveQty_(l.qty, 1e7, 'จำนวน' + n), price = r2_(num_(l.unit_price, { max: 1e9, label: 'ราคาต่อหน่วย' + n }));
    return { description: text_(l.description || (p && p.name), { required: true, max: 400, label: 'รายละเอียด' + n }), unit: text_(l.unit || (p && p.unit), { max: 20, label: 'หน่วย' + n }),
      qty: qty, unit_price: price, kind: oneOf_(l.kind || (p ? 'อุปกรณ์' : 'ค่าแรง'), INI.KIND, 'ประเภทรายการ' + n), product_id: pid };
  });
}
function writeQuoteLines_(id, clean) {
  replaceBlock_('lines', rows_('lines').filter(l => l.quote_id === id).map(l => l._row),
    clean.map((l, i) => ({ quote_id: id, description: l.description, unit: l.unit, qty: l.qty, unit_price: l.unit_price, amount: '', seq: i + 1, kind: l.kind, product_id: l.product_id })));
}
function createQuote_(actor, input) {
  const s = settings_(), h = quoteHeader_(input, s);
  if (!h.valid_until) h.valid_until = addDays_(h.date, Number(s.quote_valid_days) || 30);
  return withLock_(() => once_('quote', tok_(input.token), () => {
    const nm = quoteNames_(h.customer_id, h.project_id);
    const lines = input.lines === undefined ? [] : cleanQuoteLines_(input.lines);
    const id = nextId_('QT', 'quotes', 'id', { monthly: true });
    append_('quotes', [{ id: id, date: h.date, customer_name: nm.c.name, project_name: nm.p ? nm.p.name : '', status: 'ร่าง', subtotal: '', vat_rate: h.vat_rate, net: '', customer_id: nm.c.id, project_id: nm.p ? nm.p.id : '',
      valid_until: h.valid_until, payment_terms: h.payment_terms, author_id: actor.employeeId || '', pdf_link: '', note: h.note, sent_at: '', decided_at: '', updated_at: nowIso_() }]);
    if (lines.length) writeQuoteLines_(id, lines);
    audit_(actor, 'สร้างใบเสนอราคา', 'quote', id, nm.c.name + (nm.p ? ' / ' + nm.p.name : ''));
    return id;
  }));
}
function updateQuote_(actor, id, input) {
  const s = settings_();
  return withLock_(() => {
    const q = find_('quotes', 'id', id) || fail_('ไม่พบใบเสนอราคา ' + id, 404);
    if (q.status !== 'ร่าง') fail_('แก้ไขได้เฉพาะใบเสนอราคาที่เป็นร่าง — กด "กลับเป็นร่าง" ก่อน', 409);
    const h = quoteHeader_(input, s, q), nm = quoteNames_(h.customer_id, h.project_id);
    const lines = input.lines === undefined ? null : cleanQuoteLines_(input.lines);
    Object.assign(q, { date: h.date, customer_name: nm.c.name, project_name: nm.p ? nm.p.name : '', vat_rate: h.vat_rate, customer_id: nm.c.id, project_id: nm.p ? nm.p.id : '',
      valid_until: h.valid_until || q.valid_until, payment_terms: h.payment_terms, note: h.note, updated_at: nowIso_() });
    update_('quotes', q);
    if (lines) writeQuoteLines_(id, lines);
    audit_(actor, 'แก้ใบเสนอราคา', 'quote', id);
    return getQuote_(id, actor.perms);
  });
}
const QUOTE_FLOW = { 'ร่าง': ['ส่งแล้ว', 'ยกเลิก'], 'ส่งแล้ว': ['อนุมัติ', 'ยกเลิก', 'ร่าง'], 'อนุมัติ': [], 'ยกเลิก': [] };
function setQuoteStatus_(actor, id, status) {
  oneOf_(status, INI.QUOTE, 'สถานะ');
  return withLock_(() => {
    const q = find_('quotes', 'id', id) || fail_('ไม่พบใบเสนอราคา ' + id, 404);
    if (q.status === status) return getQuote_(id, actor.perms);
    if ((QUOTE_FLOW[q.status] || []).indexOf(status) < 0) fail_('เปลี่ยนจาก ' + q.status + ' เป็น ' + status + ' ไม่ได้', 409);
    if (status === 'ส่งแล้ว' && !quoteLines_(id).length) fail_('ใบเสนอราคายังไม่มีรายการ');
    const now = nowIso_();
    if (status === 'ส่งแล้ว') {
      const nm = quoteNames_(q.customer_id, q.project_id); // names frozen as on the day it is sent
      Object.assign(q, { status: status, sent_at: now, customer_name: nm.c.name, project_name: nm.p ? nm.p.name : '' });
      if (nm.p && nm.p.status === 'สำรวจ') { nm.p.status = 'เสนอราคา'; update_('projects', nm.p); }
    } else if (status === 'อนุมัติ') {
      Object.assign(q, { status: status, decided_at: now });
      const p = q.project_id ? find_('projects', 'id', q.project_id) : null;
      if (p && (p.status === 'สำรวจ' || p.status === 'เสนอราคา')) { p.status = 'รอติดตั้ง'; update_('projects', p); }
    } else Object.assign(q, { status: status, decided_at: status === 'ยกเลิก' ? now : q.decided_at });
    q.updated_at = now;
    update_('quotes', q);
    audit_(actor, 'ใบเสนอราคา → ' + status, 'quote', id);
    return getQuote_(id, actor.perms);
  });
}
function copyQuote_(actor, id) {
  const q = getQuote_(id, null);
  const nid = createQuote_(actor, { customer_id: q.customer_id, project_id: q.project_id, vat_rate: q.vat_rate, payment_terms: q.payment_terms, note: q.note,
    lines: q.lines.map(l => ({ description: l.description, unit: l.unit, qty: l.qty, unit_price: l.unit_price, kind: l.kind, product_id: l.product_id })) }).id;
  audit_(actor, 'คัดลอกใบเสนอราคา', 'quote', nid, 'จาก ' + id);
  return nid;
}
