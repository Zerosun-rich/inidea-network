/**
 * อุปกรณ์ติดตั้ง: S/N, spot, technician and warranty end of each installed device (the company's tab of the same name,
 * ids INS-00001). Same rules as ../app/src/domain/installs.js — change both together.
 */
const INS_SOON_DAYS = 30;
const INS_STATUS = ['ติดตั้งแล้ว', 'ส่งมอบแล้ว', 'ส่งเคลม', 'ถอดคืน'];
/** yyyy-mm-dd + n months; the 31st becomes the last day of a shorter month. */
function addMonthsYmd_(d, n) {
  const p = d.split('-').map(Number), t = new Date(Date.UTC(p[0], p[1] - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(p[2], last))).toISOString().slice(0, 10);
}
function warrantyOf_(end, today) {
  if (!end) return { warranty: '', days_left: null };
  const days = Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse((today || bkkDate_()) + 'T00:00:00Z')) / 86400000);
  return { warranty: days < 0 ? 'หมดประกัน' : days <= INS_SOON_DAYS ? 'ใกล้หมดประกัน' : 'ในประกัน', days_left: days };
}
const insNorm_ = s => String(s == null ? '' : s).trim().toLowerCase();
function installOut_(i, today) {
  const p = find_('products', 'id', i.product_id) || {}, j = find_('projects', 'id', i.project_id) || {}, c = find_('customers', 'id', j.customer_id) || {};
  const end = i.warranty_end ? String(i.warranty_end).slice(0, 10) : '';
  return Object.assign({ id: i.id, project_id: i.project_id, product_id: i.product_id, serial: String(i.serial == null ? '' : i.serial), spot: i.spot || '', install_date: i.install_date ? String(i.install_date).slice(0, 10) : '',
    tech_id: i.tech_id || null, warranty_end: end, req_doc_no: i.req_doc_no || '', status: i.status || 'ติดตั้งแล้ว', link: i.link || '',
    product_name: p.name || i.product_id, brand: p.brand || '', model: p.model || '', project_name: j.name || '', customer_id: j.customer_id || '', customer_name: c.name || '', customer_phone: String(c.phone || ''),
    tech_name: nameOf_('employees', i.tech_id) }, warrantyOf_(end, today));
}
function listInstalls_(o) {
  o = o || {};
  const today = bkkDate_(), q = insNorm_(o.q);
  return rows_('installs').map(i => installOut_(i, today))
    .filter(r => (!o.project || r.project_id === o.project) && (!o.product || r.product_id === o.product) && (!o.status || r.status === o.status) && (!o.warranty || r.warranty === o.warranty))
    .filter(r => !q || [r.id, r.serial, r.product_id, r.product_name, r.brand, r.model, r.project_id, r.project_name, r.customer_name, r.spot].join(' ').toLowerCase().indexOf(q) >= 0)
    .sort((a, b) => a.id < b.id ? 1 : -1);
}
function getInstall_(id) { return installOut_(find_('installs', 'id', id) || fail_('ไม่พบอุปกรณ์ ' + id, 404)); }
/** Fields both "add" and "edit" share (call inside withLock_). */
function cleanInstall_(input, cur) {
  const project_id = text_(input.project_id, { required: true, max: 12, label: 'โครงการ' }), product_id = text_(input.product_id, { required: true, max: 24, label: 'สินค้า' });
  const project = find_('projects', 'id', project_id) || fail_('ไม่พบโครงการ');
  if (project.status === 'ยกเลิก' && (!cur || cur.project_id !== project_id)) fail_('โครงการนี้ถูกยกเลิกแล้ว');
  if (!find_('products', 'id', product_id)) fail_('ไม่พบสินค้า ' + product_id);
  const install_date = ymd_(input.install_date, { label: 'วันที่ติดตั้ง' }) || (cur && cur.install_date ? String(cur.install_date).slice(0, 10) : bkkDate_());
  if (install_date > bkkDate_()) fail_('วันที่ติดตั้งต้องไม่เกินวันนี้');
  let warranty_end = ymd_(input.warranty_end, { label: 'วันสิ้นสุดประกัน' });
  const months = input.warranty_months === '' || input.warranty_months == null ? null : num_(input.warranty_months, { max: 120, label: 'จำนวนเดือนประกัน ' });
  if (months != null && !warranty_end) warranty_end = months ? addMonthsYmd_(install_date, Math.round(months)) : '';
  if (warranty_end && warranty_end < install_date) fail_('วันสิ้นสุดประกันต้องไม่ก่อนวันที่ติดตั้ง');
  const tech_id = text_(input.tech_id, { max: 12 });
  if (tech_id && !find_('employees', 'id', tech_id)) fail_('ไม่พบช่าง');
  const req_doc_no = text_(input.req_doc_no, { max: 20, label: 'เลขเอกสารเบิก' }).toUpperCase();
  if (req_doc_no) {
    const r = find_('reqs', 'id', req_doc_no) || fail_('ไม่พบใบเบิก ' + req_doc_no);
    if (r.project_id !== project_id) fail_('ใบเบิก ' + req_doc_no + ' เป็นของโครงการ ' + r.project_id + ' ไม่ใช่ ' + project_id);
  }
  return { project_id: project_id, product_id: product_id, install_date: install_date, warranty_end: warranty_end, tech_id: tech_id, req_doc_no: req_doc_no,
    spot: text_(input.spot, { max: 120, label: 'จุดติดตั้ง' }), status: oneOf_(input.status || (cur ? cur.status : 'ติดตั้งแล้ว'), INS_STATUS, 'สถานะอุปกรณ์'), link: link_(input.link, 'ลิงก์รูป / ผลทดสอบ') };
}
/** The same product + S/N is one device: not on the books twice unless the old one was taken back (ถอดคืน). */
function serialTaken_(productId, serial, exceptId) {
  if (!serial) return null;
  return rows_('installs').find(i => i.product_id === productId && insNorm_(i.serial) === insNorm_(serial) && i.status !== 'ถอดคืน' && i.id !== exceptId) || null;
}
function serialList_(v) { return (Array.isArray(v) ? v : String(v || '').split(/[\n,]+/)).map(s => text_(s, { max: 80, label: 'S/N' })).filter(Boolean); }
/** One row per S/N (1–100); without S/N, `count` rows (1–100). */
function addInstalls_(actor, input) {
  const serials = serialList_(input.serials);
  if (serials.length > 100) fail_('บันทึกได้ครั้งละไม่เกิน 100 เครื่อง');
  const count = serials.length || Math.round(num_(input.count == null ? 1 : input.count, { min: 1, max: 100, label: 'จำนวนเครื่อง ' }));
  const seen = {};
  serials.forEach(s => { if (seen[insNorm_(s)]) fail_('S/N ' + s + ' ซ้ำในรายการ'); seen[insNorm_(s)] = 1; });
  return withLock_(() => {
    const base = cleanInstall_(Object.assign({ tech_id: actor.employeeId || '' }, input));
    serials.forEach(s => { const t = serialTaken_(base.product_id, s); if (t) fail_('S/N ' + s + ' บันทึกไว้แล้ว (' + t.id + ' · ' + t.project_id + ')', 409); });
    const first = Number(nextId_('INS', 'installs', 'id', { width: 5 }).slice(4)), ids = [];
    for (let i = 0; i < count; i++) ids.push('INS-' + String(first + i).padStart(5, '0'));
    append_('installs', ids.map((id, i) => Object.assign({ id: id, serial: serials[i] || '' }, base)));
    audit_(actor, 'บันทึกอุปกรณ์ติดตั้ง', 'install', ids[0] + (ids.length > 1 ? '…' + ids[ids.length - 1] : ''), base.project_id + ': ' + base.product_id + ' × ' + count + (serials.length ? ' · S/N ' + serials.join(', ').slice(0, 300) : ''));
    return { ids: ids };
  });
}
function updateInstall_(actor, id, input) {
  return withLock_(() => {
    const cur = find_('installs', 'id', id) || fail_('ไม่พบอุปกรณ์ ' + id, 404);
    const was = cur.status, r = cleanInstall_(input, cur), serial = text_(input.serial, { max: 80, label: 'S/N' });
    const t = serialTaken_(r.product_id, serial, id);
    if (t && r.status !== 'ถอดคืน') fail_('S/N ' + serial + ' บันทึกไว้แล้ว (' + t.id + ' · ' + t.project_id + ')', 409);
    Object.assign(cur, r, { serial: serial }); update_('installs', cur);
    audit_(actor, 'แก้อุปกรณ์ติดตั้ง', 'install', id, [serial && 'S/N ' + serial, was !== r.status ? was + ' → ' + r.status : ''].filter(Boolean).join(' · '));
    return getInstall_(id);
  });
}
function installCounts_() {
  const today = bkkDate_(), soon = addDays_(today, INS_SOON_DAYS), rows = rows_('installs');
  return { warranty_soon: rows.filter(i => { const e = i.warranty_end ? String(i.warranty_end).slice(0, 10) : ''; return i.status !== 'ถอดคืน' && e && e >= today && e <= soon; }).length,
    claims: rows.filter(i => i.status === 'ส่งเคลม').length };
}
