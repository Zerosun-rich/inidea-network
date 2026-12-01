/** ลูกค้า · โครงการ · ผู้จำหน่าย · ทีมงาน · จุดเก็บ · คำขอสำรวจ · ข้อมูลบริษัท · ผลงานหน้าเว็บ · หน้าแรก */
function listCustomers_(o) {
  const q = String((o && o.q) || '').toLowerCase(), cnt = {};
  rows_('projects').forEach(p => { cnt[p.customer_id] = (cnt[p.customer_id] || 0) + 1; });
  return rows_('customers').filter(c => !q || [c.id, c.name, c.phone, c.contact, c.tax_id].join(' ').toLowerCase().indexOf(q) >= 0)
    .map(c => ({ id: c.id, name: c.name, tax_id: String(c.tax_id || ''), branch: c.branch, contact: c.contact, phone: String(c.phone || ''), email: c.email, address: c.address, note: c.note, projects: cnt[c.id] || 0 }))
    .sort((a, b) => a.id < b.id ? 1 : -1);
}
function saveCustomer_(actor, input, id) {
  const r = { name: text_(input.name, { required: true, max: 160, label: 'ชื่อบุคคล / นิติบุคคล' }), tax_id: text_(input.tax_id, { max: 20 }).replace(/[\s-]/g, ''), branch: text_(input.branch, { max: 40 }),
    contact: text_(input.contact, { max: 80 }), phone: phone_(input.phone, { required: false }), email: email_(input.email), address: text_(input.address, { max: 400, label: 'ที่อยู่ออกเอกสาร' }), note: text_(input.note, { max: 500 }) };
  if (r.tax_id && !/^\d{13}$/.test(r.tax_id)) fail_('เลขผู้เสียภาษีต้องมี 13 หลัก');
  return withLock_(() => {
    if (id) { const c = find_('customers', 'id', id) || fail_('ไม่พบลูกค้า', 404); Object.assign(c, r); update_('customers', c); audit_(actor, 'แก้ลูกค้า', 'customer', id, r.name); return id; }
    const nid = nextId_('C', 'customers', 'id');
    append_('customers', [Object.assign({ id: nid }, r)]); audit_(actor, 'เพิ่มลูกค้า', 'customer', nid, r.name); return nid;
  });
}
function projectOut_(p) {
  const c = find_('customers', 'id', p.customer_id) || {}, k = p.system ? find_('categories', 'code', p.system) : null;
  return { id: p.id, customer_id: p.customer_id, customer_name: c.name || '', name: p.name, system: p.system || null, system_name: k ? k.name : '', address: p.address, map_link: p.map_link, coordinator: p.coordinator,
    site_phone: String(p.site_phone || ''), owner_id: p.owner_id || null, owner_name: nameOf_('employees', p.owner_id), start_date: p.start_date || '', due_date: p.due_date || '', status: p.status || 'สำรวจ', doc_link: p.doc_link, lead_id: p.lead_id || '' };
}
function listProjects_(o) {
  o = o || {};
  const q = String(o.q || '').toLowerCase();
  return rows_('projects').map(projectOut_).filter(p => (!o.status || p.status === o.status) && (!o.customer || p.customer_id === o.customer) && (!q || [p.id, p.name, p.customer_name, p.address].join(' ').toLowerCase().indexOf(q) >= 0))
    .sort((a, b) => a.id < b.id ? 1 : -1);
}
function getProject_(id) { return projectOut_(find_('projects', 'id', id) || fail_('ไม่พบโครงการ ' + id, 404)); }
function saveProject_(actor, input, id) {
  const r = { customer_id: text_(input.customer_id, { required: true, max: 12, label: 'ลูกค้า' }), name: text_(input.name, { required: true, max: 160, label: 'ชื่อโครงการ' }), system: text_(input.system, { max: 12 }),
    address: text_(input.address, { max: 400, label: 'ที่อยู่ติดตั้ง' }), map_link: link_(input.map_link, 'ลิงก์แผนที่'), coordinator: text_(input.coordinator, { max: 80 }),
    site_phone: phone_(input.site_phone, { required: false, label: 'โทรศัพท์หน้างาน' }), owner_id: text_(input.owner_id, { max: 12 }), start_date: ymd_(input.start_date, { label: 'วันเริ่ม' }),
    due_date: ymd_(input.due_date, { label: 'กำหนดส่ง' }), status: oneOf_(input.status || 'สำรวจ', INI.PROJECT, 'สถานะโครงการ'), doc_link: link_(input.doc_link, 'ลิงก์เอกสาร') };
  if (r.start_date && r.due_date && r.due_date < r.start_date) fail_('กำหนดส่งต้องไม่ก่อนวันเริ่ม');
  return withLock_(() => {
    if (!find_('customers', 'id', r.customer_id)) fail_('ไม่พบลูกค้า');
    if (r.system && !find_('categories', 'code', r.system)) fail_('ไม่พบหมวดระบบ');
    if (r.owner_id && !find_('employees', 'id', r.owner_id)) fail_('ไม่พบผู้ดูแล');
    if (id) {
      const p = find_('projects', 'id', id) || fail_('ไม่พบโครงการ', 404);
      if (p.customer_id !== r.customer_id && rows_('quotes').some(q => q.project_id === id && (q.status === 'ส่งแล้ว' || q.status === 'อนุมัติ'))) fail_('โครงการนี้มีใบเสนอราคาที่ส่งแล้ว เปลี่ยนลูกค้าไม่ได้');
      const was = p.status; Object.assign(p, r); update_('projects', p);
      audit_(actor, 'แก้โครงการ', 'project', id, r.name + (was !== r.status ? ' · ' + was + ' → ' + r.status : '')); return id;
    }
    const nid = nextId_('P', 'projects', 'id');
    append_('projects', [Object.assign({ id: nid, lead_id: text_(input.lead_id, { max: 20 }) }, r)]); audit_(actor, 'เพิ่มโครงการ', 'project', nid, r.name); return nid;
  });
}
function listSuppliers_() { return rows_('suppliers').map(v => ({ id: v.id, name: v.name, contact: v.contact, phone: String(v.phone || ''), email: v.email, tax_id: String(v.tax_id || ''), address: v.address, payment_terms: v.payment_terms, claim_channel: v.claim_channel })); }
function saveSupplier_(actor, input, id) {
  const r = {}; ['name', 'contact', 'phone', 'email', 'tax_id', 'address', 'payment_terms', 'claim_channel'].forEach(k => { r[k] = text_(input[k], { max: k === 'address' ? 400 : 160, required: k === 'name', label: k === 'name' ? 'ชื่อผู้จำหน่าย' : k }); });
  if (r.email) r.email = email_(r.email);
  return withLock_(() => {
    if (id) { const v = find_('suppliers', 'id', id) || fail_('ไม่พบผู้จำหน่าย', 404); Object.assign(v, r); update_('suppliers', v); audit_(actor, 'แก้ผู้จำหน่าย', 'supplier', id, r.name); return id; }
    const nid = nextId_('V', 'suppliers', 'id'); append_('suppliers', [Object.assign({ id: nid }, r)]); audit_(actor, 'เพิ่มผู้จำหน่าย', 'supplier', nid, r.name); return nid;
  });
}
function listEmployees_(full) {
  return rows_('employees').map(e => { const u = find_('users', 'employee_id', e.id);
    const o = { id: e.id, name: e.name, duty: e.duty, phone: String(e.phone || ''), email: e.email, status: e.status || 'ใช้งาน', level: String(e.level || ''), lead_id: e.lead_id || null,
      lead_name: nameOf_('employees', e.lead_id), role: u ? u.role : null };
    if (full) Object.assign(o, { username: u ? u.username : null, user_active: u ? (isTrue_(u.active) ? 1 : 0) : null });
    return o; });
}
/**
 * Team structure: level หัวหน้า / ลูกน้อง; a ลูกน้อง may name one active หัวหน้า (lead_id). A หัวหน้า who still has
 * ลูกทีม cannot step down or leave until the ลูกทีม are moved (no one is left pointing at a head who is not one).
 */
function saveEmployee_(actor, input, id) {
  const r = { name: text_(input.name, { required: true, max: 80, label: 'ชื่อแสดงผล' }), duty: text_(input.duty, { max: 60 }), phone: phone_(input.phone, { required: false, label: 'โทรศัพท์งาน' }),
    email: email_(input.email), status: oneOf_(input.status || 'ใช้งาน', ['ใช้งาน', 'พ้นสภาพ'], 'สถานะ') };
  return withLock_(() => {
    const cur = id ? find_('employees', 'id', id) || fail_('ไม่พบพนักงาน', 404) : null;
    const level = input.level === undefined ? (cur ? String(cur.level || '') : '') : oneOf_(input.level || '', [''].concat(INI.LEVELS), 'ระดับ');
    let lead = input.lead_id === undefined ? (cur ? String(cur.lead_id || '') : '') : text_(input.lead_id, { max: 12 });
    if (level === 'หัวหน้า') lead = '';
    if (lead) {
      const l = find_('employees', 'id', lead);
      if (!l || l.status === 'พ้นสภาพ' || l.level !== 'หัวหน้า') fail_('หัวหน้าที่เลือกต้องเป็นพนักงานระดับ "หัวหน้า" ที่ยังทำงานอยู่');
      if (lead === id) fail_('เป็นหัวหน้าของตัวเองไม่ได้');
    }
    if (cur && cur.level === 'หัวหน้า' && (level !== 'หัวหน้า' || r.status !== 'ใช้งาน')) {
      const n = rows_('employees').filter(e => e.lead_id === id && e.status !== 'พ้นสภาพ').length;
      if (n) fail_(cur.name + ' ยังเป็นหัวหน้าของลูกทีม ' + n + ' คน — ย้ายลูกทีมไปหัวหน้าคนอื่น (หรือเลือก "ไม่มีหัวหน้า") ก่อน', 409);
    }
    Object.assign(r, { level: level, lead_id: lead });
    const team = (level ? ' · ' + level : '') + (lead ? ' · หัวหน้า ' + lead : '');
    if (cur) {
      Object.assign(cur, r); update_('employees', cur);
      if (r.status === 'พ้นสภาพ') rows_('users').filter(u => u.employee_id === id).forEach(u => { u.active = 0; u.tv = n_(u.tv) + 1; update_('users', u); }); // a person who left cannot sign in
      audit_(actor, 'แก้ทีมงาน', 'employee', id, r.name + ' · ' + r.status + team); return id;
    }
    const nid = nextId_('E', 'employees', 'id'); append_('employees', [Object.assign({ id: nid }, r)]); audit_(actor, 'เพิ่มทีมงาน', 'employee', nid, r.name + team); return nid;
  });
}
function listLocations_() { return rows_('locations').map(l => ({ id: l.id, name: l.name, address: l.address, keeper_id: l.keeper_id || null, keeper_name: nameOf_('employees', l.keeper_id), note: l.note, active: l.inactive ? 0 : 1 })); }
function saveLocation_(actor, input, id) {
  const r = { name: text_(input.name, { required: true, max: 80, label: 'ชื่อคลัง / รถช่าง' }), address: text_(input.address, { max: 300 }), keeper_id: text_(input.keeper_id, { max: 12 }), note: text_(input.note, { max: 300 }),
    inactive: input.active === false || input.active === 0 ? 'ปิดใช้' : '' };
  return withLock_(() => {
    if (r.keeper_id && !find_('employees', 'id', r.keeper_id)) fail_('ไม่พบผู้ดูแล');
    if (id) { const l = find_('locations', 'id', id) || fail_('ไม่พบจุดเก็บ', 404); Object.assign(l, r); update_('locations', l); audit_(actor, 'แก้จุดเก็บ', 'location', id, r.name); return id; }
    const nid = nextId_('W', 'locations', 'id', { width: 2 }); append_('locations', [Object.assign({ id: nid }, r)]); audit_(actor, 'เพิ่มจุดเก็บ', 'location', nid, r.name); return nid;
  });
}

/* ---------- คำขอสำรวจหน้างาน ---------- */
const leadOut_ = l => ({ id: l.id, created_at: l.created_at, name: l.name, phone: String(l.phone || ''), line_id: String(l.line_id || ''), email: l.email, area: l.area, address: l.address,
  services: String(l.services || '').split(',').filter(Boolean), detail: l.detail, preferred_date: l.preferred_date || '', consent_at: l.consent_at, status: l.status || 'ใหม่',
  assigned_to: l.assigned_to || null, assigned_name: nameOf_('employees', l.assigned_to), customer_id: l.customer_id || '', project_id: l.project_id || '', note: l.note || '' });
function createLead_(input) {
  const services = Array.isArray(input.services) ? input.services.map(String).filter((s, i, a) => a.indexOf(s) === i) : [];
  if (!services.length) fail_('เลือกบริการที่สนใจอย่างน้อย 1 อย่าง');
  services.forEach(s => oneOf_(s, INI.SERVICES, 'บริการ'));
  if (input.consent !== true) fail_('กรุณายินยอมให้ติดต่อกลับเพื่อสำรวจหน้างาน');
  const r = { name: text_(input.name, { required: true, max: 80, label: 'ชื่อผู้ติดต่อ' }), phone: phone_(input.phone), line_id: text_(input.line_id, { max: 40 }), email: email_(input.email),
    area: text_(input.area, { required: true, max: 120, label: 'พื้นที่ / อำเภอ' }), address: text_(input.address, { max: 300 }), detail: text_(input.detail, { max: 1000, label: 'รายละเอียด' }),
    preferred_date: ymd_(input.preferred_date, { label: 'วันที่สะดวก' }) };
  if (r.preferred_date && r.preferred_date < bkkDate_()) fail_('วันที่สะดวกต้องเป็นวันนี้หรือหลังจากนี้');
  return withLock_(() => once_('lead', tok_(input.token), () => {
    const id = nextId_('SR', 'leads', 'id', { monthly: true });
    append_('leads', [Object.assign({ id: id, created_at: nowIso_(), services: services.join(','), consent_at: nowIso_(), status: 'ใหม่', assigned_to: '', customer_id: '', project_id: '', note: '' }, r)]);
    audit_({ public: true }, 'คำขอสำรวจใหม่', 'lead', id, services.join(','));
    return id;
  })).id;
}
function listLeads_(status) { return rows_('leads').map(leadOut_).filter(l => !status || l.status === status).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))); }
function updateLead_(actor, id, input) {
  return withLock_(() => {
    const l = find_('leads', 'id', id) || fail_('ไม่พบคำขอ ' + id, 404);
    const status = input.status ? oneOf_(input.status, INI.LEAD, 'สถานะ') : l.status;
    if (status === 'เป็นโครงการ' && !l.project_id) fail_('ใช้ปุ่ม "สร้างโครงการ" เพื่อเปลี่ยนเป็นโครงการ');
    const assigned = input.assigned_to === undefined ? l.assigned_to : text_(input.assigned_to, { max: 12 });
    if (assigned && !find_('employees', 'id', assigned)) fail_('ไม่พบพนักงาน');
    const was = l.status;
    Object.assign(l, { status: status, assigned_to: assigned || '', note: input.note === undefined ? l.note : text_(input.note, { max: 1000 }) });
    update_('leads', l); audit_(actor, 'อัปเดตคำขอสำรวจ', 'lead', id, was !== status ? was + ' → ' + status : '');
    return leadOut_(l);
  });
}
function convertLead_(actor, id, input) {
  input = input || {};
  return withLock_(() => {
    const l = leadOut_(find_('leads', 'id', id) || fail_('ไม่พบคำขอ ' + id, 404));
    if (l.project_id) fail_('คำขอนี้เป็นโครงการ ' + l.project_id + ' แล้ว', 409);
    const customer_id = text_(input.customer_id, { max: 12 }) || saveCustomer_(actor, { name: input.customer_name || l.name, contact: l.name, phone: l.phone, email: l.email, address: l.address, note: 'จากคำขอสำรวจ ' + l.id });
    const project_id = saveProject_(actor, { customer_id: customer_id, name: text_(input.project_name, { max: 160 }) || (l.services.map(s => INI.SERVICE_LABEL[s] || s).join(' + ') + ' — ' + l.area),
      system: INI.SERVICE_CATEGORY[l.services[0]] || '', address: l.address || l.area, coordinator: l.name, site_phone: l.phone, owner_id: l.assigned_to || actor.employeeId || '',
      start_date: l.preferred_date || '', status: 'สำรวจ', lead_id: l.id });
    const row = find_('leads', 'id', id); Object.assign(row, { status: 'เป็นโครงการ', customer_id: customer_id, project_id: project_id }); update_('leads', row);
    audit_(actor, 'คำขอสำรวจ → โครงการ', 'lead', id, project_id);
    return { customer_id: customer_id, project_id: project_id };
  });
}

/* ---------- company details ---------- */
const PUBLIC_KEYS = ['company_name', 'company_phone', 'company_email', 'company_line', 'service_area'];
function publicSettings_() { const s = settings_(), o = {}; PUBLIC_KEYS.forEach(k => { o[k] = s[k]; }); return o; }
function saveSettings_(actor, input) {
  const out = {};
  Object.keys(DEFAULT_SETTINGS).forEach(k => {
    if (input[k] === undefined) return;
    let v = text_(input[k], { max: /address|footer|payment/.test(k) ? 600 : 160, label: k });
    if (k === 'company_email') v = email_(v);
    if (k === 'company_phone' && v) v = phone_(v, { required: false });
    if (k === 'company_tax_id' && v && !/^\d{13}$/.test(v.replace(/[\s-]/g, ''))) fail_('เลขผู้เสียภาษีต้องมี 13 หลัก');
    if (k === 'vat_rate') v = String(num_(v, { max: 0.2, label: 'อัตรา VAT' }));
    if (k === 'quote_valid_days') v = String(Math.floor(num_(v, { min: 1, max: 365, label: 'จำนวนวันยืนราคา' })));
    out[k] = v;
  });
  if (out.company_name === '') fail_('กรุณากรอกชื่อบริษัท');
  return withLock_(() => { Object.keys(out).forEach(k => setSetting_(k, out[k])); audit_(actor, 'แก้ข้อมูลบริษัท', 'settings', '', Object.keys(out).join(', ')); return settings_(); });
}

/* ---------- website photos: a Drive folder; published photos are viewable by link, the rest stay private ---------- */
function folder_(propKey, names) {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty(propKey);
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* recreate */ } }
  let f = DriveApp.getRootFolder();
  for (const n of names) { const it = f.getFoldersByName(n); f = it.hasNext() ? it.next() : f.createFolder(n); }
  p.setProperty(propKey, f.getId());
  return f;
}
function decodeImage_(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) fail_('รองรับเฉพาะรูป JPEG, PNG หรือ WebP');
  const b = Utilities.base64Decode(m[2]).map(x => (x + 256) % 256);
  if (!b.length || b.length > 3 * 1024 * 1024) fail_('รูปต้องไม่เกิน 3 MB');
  const ok = m[1] === 'image/jpeg' ? b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF : m[1] === 'image/png' ? b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47
    : String.fromCharCode.apply(null, b.slice(0, 4)) === 'RIFF' && String.fromCharCode.apply(null, b.slice(8, 12)) === 'WEBP';
  if (!ok) fail_('ไฟล์ไม่ใช่รูปตามที่ระบุ');
  return { mime: m[1], b64: m[2] };
}
const publicImage_ = fileId => 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(fileId) + '=w1600';
/** Link sharing on/off. Returns false when the Google account does not allow sharing by link (some Workspace domains). */
function share_(file, on) {
  try { file.setSharing(on ? DriveApp.Access.ANYONE_WITH_LINK : DriveApp.Access.PRIVATE, on ? DriveApp.Permission.VIEW : DriveApp.Permission.NONE); return true; }
  catch (e) { console.warn('share', e); return false; }
}
function listPortfolio_(publishedOnly, admin) {
  return rows_('portfolio').filter(p => !publishedOnly || isTrue_(p.published)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(p => {
    const o = { id: p.id, service: p.service, title: p.title, caption: p.caption, place: p.place, media_id: p.file_id, published: isTrue_(p.published) ? 1 : 0, created_at: p.created_at, image: publicImage_(p.file_id),
      image2: 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(p.file_id) + '&sz=w1600' }; // second address if the first is refused
    if (admin && !o.published) { try { const blob = DriveApp.getFileById(p.file_id).getBlob(); o.image = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()); } catch (e) { o.image = ''; } }
    return o;
  });
}
function addPortfolio_(actor, input) {
  const service = oneOf_(input.service, INI.SERVICES, 'บริการ'), title = text_(input.title, { required: true, max: 120, label: 'ชื่อผลงาน' });
  const img = decodeImage_(input.image), id = 'PF-' + Utilities.getUuid().slice(0, 8);
  const file = folder_('INI_PHOTO_FOLDER', ['IN IDEA NETWORK', 'ผลงานหน้าเว็บ']).createFile(Utilities.newBlob(Utilities.base64Decode(img.b64), img.mime, id + (img.mime === 'image/png' ? '.png' : img.mime === 'image/webp' ? '.webp' : '.jpg')));
  if (input.published !== false && !share_(file, true)) { file.setTrashed(true); fail_('บัญชี Google ของระบบไม่อนุญาตให้แชร์ไฟล์แบบมีลิงก์ รูปจึงแสดงบนหน้าเว็บไม่ได้'); }
  return withLock_(() => {
    append_('portfolio', [{ id: id, service: service, title: title, caption: text_(input.caption, { max: 300 }), place: text_(input.place, { max: 120 }), file_id: file.getId(), published: input.published === false ? 0 : 1, created_at: nowIso_() }]);
    audit_(actor, 'เพิ่มผลงาน', 'portfolio', id, title); return id;
  });
}
function updatePortfolio_(actor, id, input) {
  return withLock_(() => {
    const p = find_('portfolio', 'id', id) || fail_('ไม่พบผลงาน', 404);
    if (input.service) p.service = oneOf_(input.service, INI.SERVICES, 'บริการ');
    if (input.title !== undefined) p.title = text_(input.title, { required: true, max: 120, label: 'ชื่อผลงาน' });
    if (input.caption !== undefined) p.caption = text_(input.caption, { max: 300 });
    if (input.place !== undefined) p.place = text_(input.place, { max: 120 });
    if (input.published !== undefined) { if (!share_(DriveApp.getFileById(p.file_id), !!input.published) && input.published) fail_('บัญชี Google ของระบบไม่อนุญาตให้แชร์ไฟล์แบบมีลิงก์'); p.published = input.published ? 1 : 0; }
    update_('portfolio', p); audit_(actor, 'แก้ผลงาน', 'portfolio', id); return id;
  });
}
function deletePortfolio_(actor, id) {
  return withLock_(() => {
    const p = find_('portfolio', 'id', id) || fail_('ไม่พบผลงาน', 404);
    try { DriveApp.getFileById(p.file_id).setTrashed(true); } catch (e) { /* already gone */ }
    removeRows_('portfolio', x => x.id === id); audit_(actor, 'ลบผลงาน', 'portfolio', id, p.title);
  });
}

/* ---------- หน้าแรก ---------- */
function dashboard_(actor) {
  const can = p => actor.perms.has(p), all = can('req:all') || can('req:approve'), out = { cards: {} };
  const products = listProducts_();
  const low = products.filter(p => p.status !== 'ปกติ').sort((a, b) => (a.balance - a.reorder_point) - (b.balance - b.reorder_point));
  out.cards.low_stock = low.length;
  out.low_stock = low.slice(0, 8).map(p => ({ id: p.id, name: p.name, unit: p.unit, balance: p.balance, reorder_point: p.reorder_point, reserved: p.reserved, status: p.status }));
  const reqs = st => listRequisitions_({ status: st, mine: all ? null : actor.userId }).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const pend = reqs('รออนุมัติ'), appr = reqs('อนุมัติ');
  out.req_pending = pend.slice(0, 8); out.req_to_issue = appr.slice(0, 8); out.cards.req_pending = pend.length; out.cards.req_to_issue = appr.length;
  if (can('quotes:view')) {
    const w = listQuotes_({ status: 'ส่งแล้ว' }).sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
    out.cards.quotes_waiting = w.length; out.cards.quotes_waiting_value = r2_(w.reduce((a, q) => a + q.net, 0));
    out.quotes_waiting = w.slice(0, 8).map(q => ({ id: q.id, customer_name: q.customer_name, project_name: q.project_name, net: q.net, sent_at: q.sent_at, valid_until: q.valid_until, days: Math.max(0, Math.floor((Date.now() - Date.parse(q.sent_at)) / 86400000)) || 0 }));
    out.cards.quotes_draft = rows_('quotes').filter(q => q.status === 'ร่าง').length;
  }
  if (can('leads:view')) { const nl = listLeads_('ใหม่'); out.cards.leads_new = nl.length; out.leads_new = nl.slice(0, 5); }
  if (can('cost:view')) out.cards.stock_value = r2_(products.reduce((a, p) => a + p.stock_value, 0));
  if (can('stock:view')) Object.assign(out.cards, installCounts_()); // warranty ending within 30 days · devices out for a claim
  out.cards.projects_active = rows_('projects').filter(p => p.status === 'รอติดตั้ง' || p.status === 'กำลังติดตั้ง').length;
  if (actor.isHead) { // a หัวหน้า: requisitions from their ลูกทีม waiting for them
    const D = teamData_(false), ids = D.reqs.filter(r => r.status === 'รออนุมัติ' && leadsRequisition_(D, actor, r)).map(r => r.id);
    const t = listRequisitions_({ status: 'รออนุมัติ' }).filter(r => ids.indexOf(r.id) >= 0).reverse();
    out.cards.team_pending = t.length; out.team_pending = t.slice(0, 8);
  }
  return out;
}
