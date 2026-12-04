/**
 * ระบบแจ้งงาน: notifications in the app (hidden tab _แจ้งเตือน) and, when switched on, by e-mail to the person's work e-mail
 * (ทีมงาน column E), plus job updates from the field (hidden tab _อัปเดตงาน).
 * Who hears about what (never the person who did it, never money):
 *   ใบเบิกใหม่ → the requester's หัวหน้า, else everyone with req:approve · อนุมัติ → requester + คลัง · ไม่อนุมัติ / จ่ายแล้ว / ยกเลิก (by someone else) → requester
 *   งานถูกมอบหมาย / เปลี่ยนสถานะ → the person on the job · อัปเดตงาน → their หัวหน้า + executives
 *   คำขอสำรวจใหม่ (website) → leads:edit · มอบหมายคำขอ → that person · ลูกค้าอนุมัติใบเสนอราคา → executives + author
 *   Daily (first app open of the Bangkok day): งานเกินกำหนด, ครบกำหนดพรุ่งนี้, งานที่ไม่ได้อัปเดต 3 วัน, ใบเบิกค้างอนุมัติเกิน 1 วัน.
 * Every function ends with "_" (not callable from the page).
 */
const NOTICE_KEEP_DAYS_ = 60, STALE_JOB_DAYS_ = 3;

/* ---------- who ---------- */
const activeUsers_ = () => rows_('users').filter(u => isTrue_(u.active));
const usersWithPerm_ = perm => activeUsers_().filter(u => (ROLE_PERMS[u.role] || []).indexOf(perm) >= 0).map(u => Number(u.id));
const accountOfEmp_ = eid => { const u = eid ? activeUsers_().find(x => x.employee_id === eid) : null; return u ? Number(u.id) : null; };
const headOfEmp_ = eid => { const e = eid ? find_('employees', 'id', eid) : null, h = e && e.lead_id ? find_('employees', 'id', e.lead_id) : null;
  return h && h.status !== 'พ้นสภาพ' && h.level === 'หัวหน้า' ? h.id : null; };
const reqOwnerEmp_ = r => r.requester_id || ((activeUsers_().find(u => Number(u.id) === n_(r.requester_user)) || {}).employee_id) || null;

/* ---------- send ---------- */
/** One notice per person. `to` = account ids; the actor never notifies themself. Returns how many were made. */
function notify_(actor, to, n) {
  const me = actor && actor.userId != null ? Number(actor.userId) : null;
  const ids = (to || []).map(Number).filter((x, i, a) => x && !isNaN(x) && a.indexOf(x) === i && x !== me);
  if (!ids.length) return 0;
  const at = nowIso_(), base = Date.now().toString(36);
  const rows = ids.map((u, i) => ({ id: 'N' + base + i.toString(36) + Math.floor(Math.random() * 1296).toString(36), at: at, user_id: u, kind: n.kind,
    title: String(n.title || '').slice(0, 120), body: String(n.body || '').slice(0, 300), link: String(n.link || '').slice(0, 60), read_at: '', emailed: '' }));
  mailOut_(rows);
  if (INI_NOTICE_BATCH) INI_NOTICE_BATCH.push.apply(INI_NOTICE_BATCH, rows); // dailyNotices_: one append at the end
  else withLock_(() => append_('notices', rows));
  return rows.length;
}
/** E-mail, best effort: a missing address, a full quota or a mail error never stops the work itself. */
function mailOut_(rows) {
  try {
    if (settings_().notify_email === '0' || typeof MailApp === 'undefined') return;
    const users = {}; activeUsers_().forEach(u => { users[Number(u.id)] = u; });
    const company = settings_().company_name || 'IN IDEA NETWORK', url = webUrl_();
    for (const r of rows) {
      const u = users[r.user_id], e = u && u.employee_id ? find_('employees', 'id', u.employee_id) : null, to = e ? String(e.email || '').trim() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) continue;
      if (MailApp.getRemainingDailyQuota() < 5) return;
      MailApp.sendEmail({ to: to, subject: '[' + company + '] ' + r.title, name: company,
        body: r.title + '\n' + (r.body ? r.body + '\n' : '') + (url ? '\nเปิดในแอป: ' + url + '?page=admin' + (r.link || '') + '\n' : '') +
          '\n— อีเมลนี้ส่งอัตโนมัติจากระบบทีมงาน ' + company + ' (ปิดได้ที่แอป → บัญชี โดยเจ้าของ)' });
      r.emailed = nowIso_();
    }
  } catch (e) { console.warn('notify mail', e && e.message); }
}

/* ---------- read ---------- */
function myNotices_(a, limit) {
  const uid = Number(a.userId), mine = rows_('notices').filter(x => Number(x.user_id) === uid);
  const unread = mine.filter(x => !x.read_at).length;
  if (limit === 0) return { unread: unread };
  return { unread: unread, items: mine.slice(-(limit || 50)).reverse().map(x => ({ id: x.id, at: x.at, kind: x.kind, title: x.title, body: x.body, link: x.link, read: !!x.read_at })) };
}
function readNotices_(a, input) {
  const uid = Number(a.userId), all = !!(input && input.all), ids = Array.isArray(input && input.ids) ? input.ids.map(String).slice(0, 200) : [];
  return withLock_(() => {
    const now = nowIso_(); let n = 0;
    const hit = rows_('notices').filter(x => Number(x.user_id) === uid && !x.read_at && (all || ids.indexOf(String(x.id)) >= 0));
    hit.forEach(x => { x.read_at = now; });
    updateColumn_('notices', 'read_at', hit); // one write, however many
    return { marked: hit.length, unread: myNotices_(a, 0).unread };
  });
}

/* ---------- requisitions ---------- */
function reqSummary_(id) {
  const r = getRequisition_(id);
  return { r: r, body: (r.requester_name || r.requester_username) + ' · ' + r.project_id + ' ' + r.project_name + ' · ' + r.lines.length + ' รายการ · เบิกจาก ' + r.location_name };
}
function onReqCreated_(a, id) {
  const s = reqSummary_(id), head = headOfEmp_(reqOwnerEmp_(s.r)), headUser = head ? accountOfEmp_(head) : null;
  notify_(a, headUser ? [headUser] : usersWithPerm_('req:approve'), { kind: 'req', title: 'ใบเบิก ' + id + ' รอคุณอนุมัติ', body: s.body, link: '#/req/' + id });
}
function onReqDecided_(a, id, approved) {
  const s = reqSummary_(id);
  notify_(a, [s.r.requester_user], { kind: 'req', title: 'ใบเบิก ' + id + (approved ? ' อนุมัติแล้ว รอจ่ายของ' : ' ไม่อนุมัติ'), body: approved ? s.body : 'เหตุผล: ' + s.r.reason, link: '#/req/' + id });
  if (approved) notify_(a, usersWithPerm_('req:issue').filter(u => usersWithPerm_('req:approve').indexOf(u) < 0),
    { kind: 'req', title: 'ใบเบิก ' + id + ' อนุมัติแล้ว รอจ่ายของ', body: s.body, link: '#/req/' + id });
}
function onReqIssued_(a, id) {
  const s = reqSummary_(id);
  notify_(a, [s.r.requester_user], { kind: 'req', title: 'จ่ายของตามใบเบิก ' + id + ' แล้ว', body: 'รับของได้ที่ ' + s.r.location_name + ' · ' + s.r.project_id + ' ' + s.r.project_name, link: '#/req/' + id });
}
function onReqCancelled_(a, id) {
  const s = reqSummary_(id);
  notify_(a, [s.r.requester_user], { kind: 'req', title: 'ใบเบิก ' + id + ' ถูกยกเลิก', body: s.r.reason ? 'เหตุผล: ' + s.r.reason : s.body, link: '#/req/' + id });
}

/* ---------- jobs ---------- */
const TH_MON_ = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thDay_ = ymd => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '')); return m ? Number(m[3]) + ' ' + TH_MON_[Number(m[2]) - 1] + ' ' + String(Number(m[1]) + 543).slice(2) : String(ymd || ''); };
const jobLine_ = p => p.id + ' ' + p.name + (p.due_date ? ' · กำหนดส่ง ' + thDay_(p.due_date) : '');
/** After the back office saves a job: tell the new person on it, or the person on it when someone else changed its status. */
function onProjectSaved_(a, id, before) {
  const p = find_('projects', 'id', id);
  if (!p) return;
  const owner = accountOfEmp_(p.owner_id);
  if (p.owner_id && (!before || before.owner_id !== p.owner_id)) notify_(a, [owner], { kind: 'job', title: 'งานใหม่ถึงคุณ: ' + p.name, body: jobLine_(p) + ' · สถานะ ' + p.status, link: '#/me' });
  else if (before && before.status !== p.status) notify_(a, [owner], { kind: 'job', title: 'งาน ' + p.id + ' เปลี่ยนเป็น ' + p.status, body: jobLine_(p), link: '#/me' });
}
/** อัปเดตงาน from the field: a note and/or one step forward (รอติดตั้ง → กำลังติดตั้ง → ส่งมอบ).
 *  Allowed for the person on the job, their หัวหน้า, or crm:edit. Tells their หัวหน้า and the executives. */
function jobUpdate_(a, id, input) {
  input = input || {};
  const status = input.status ? oneOf_(input.status, INI.PROJECT, 'สถานะโครงการ') : '', note = text_(input.note, { max: 500, label: 'บันทึก' });
  const shots = cleanPhotos_(input.photos);
  if (!status && !note && !shots.length) fail_('กรุณาพิมพ์ความคืบหน้า หรือแนบรูป');
  let saved = [];
  const res = withLock_(() => {
    const p = find_('projects', 'id', id) || fail_('ไม่พบโครงการ ' + id, 404);
    const owner = p.owner_id ? find_('employees', 'id', p.owner_id) : null;
    const mine = !!a.employeeId && p.owner_id === a.employeeId, myTeam = !!owner && a.isHead && owner.lead_id === a.employeeId;
    if (!mine && !myTeam && !a.perms.has('crm:edit')) fail_('อัปเดตได้เฉพาะงานที่คุณหรือลูกทีมของคุณดูแล', 403);
    const was = p.status || 'สำรวจ';
    if (status) {
      if (FIELD_FLOW_[was] !== status) fail_('เปลี่ยนสถานะจาก "' + was + '" เป็น "' + status + '" ในแอปไม่ได้ — ใช้หลังบ้าน', 409);
      const need = settings_().job_photos === '0' ? '' : PHOTO_FOR_[status];
      if (need && !shots.some(x => x.kind === need) && !rows_('photos').some(x => x.project_id === id && x.kind === need))
        fail_(status === 'กำลังติดตั้ง' ? 'ถ่ายรูปหน้างาน "ก่อนเริ่ม" อย่างน้อย 1 รูปก่อนเริ่มติดตั้ง' : 'ถ่ายรูปงาน "หลังเสร็จ" อย่างน้อย 1 รูปก่อนส่งมอบ');
    }
    const uid = 'U' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    saved = savePhotos_(a, id, uid, shots); // Drive first; if the sheet write fails the files are removed again
    if (status) {
      p.status = status;
      if (status === 'กำลังติดตั้ง' && !p.start_date) p.start_date = bkkDate_();
      update_('projects', p);
    }
    try {
      if (saved.length) append_('photos', saved);
    } catch (e) { saved.forEach(x => { try { DriveApp.getFileById(x.file_id).setTrashed(true); DriveApp.getFileById(x.thumb_id).setTrashed(true); } catch (e2) { /* gone */ } }); throw e; }
    append_('updates', [{ id: uid, at: nowIso_(), project_id: id, employee_id: a.employeeId || '', user_id: a.userId, status_from: status ? was : '', status_to: status || '', note: note }]);
    audit_(a, status ? 'อัปเดตงาน (แอป)' : 'บันทึกความคืบหน้า (แอป)', 'project', id, (status ? was + ' → ' + status : '') + (status && note ? ' · ' : '') + note.slice(0, 120) + (saved.length ? ' · รูป ' + saved.length : ''));
    return { id: id, status: p.status, was: was, name: p.name, owner_id: p.owner_id || '' };
  });
  const head = headOfEmp_(res.owner_id), who = a.employeeName || a.username;
  notify_(a, [head ? accountOfEmp_(head) : null].concat(usersWithPerm_('exec:view')).concat(mine_(a, res.owner_id) ? [] : [accountOfEmp_(res.owner_id)]), {
    kind: 'update', title: (status ? (status === 'ส่งมอบ' ? 'ส่งมอบงานแล้ว: ' : 'เริ่มติดตั้ง: ') : 'อัปเดตงาน: ') + res.name,
    body: who + ' · ' + id + (status ? ' · ' + res.was + ' → ' + status : '') + (note ? ' · ' + note : '') + photoCount_(saved), link: '#/job/' + id });
  return { id: id, status: res.status, photos: saved.length };
}

/* ---------- รูปหน้างาน: ก่อนเริ่ม / ระหว่างทำ / หลังเสร็จ (Drive: IN IDEA NETWORK/รูปหน้างาน/<โครงการ>, private) ---------- */
const PHOTO_KINDS_ = ['ก่อนเริ่ม', 'ระหว่างทำ', 'หลังเสร็จ'], PHOTO_FOR_ = { 'กำลังติดตั้ง': 'ก่อนเริ่ม', 'ส่งมอบ': 'หลังเสร็จ' }, PHOTO_MAX_ = 6;
const photoCount_ = list => { if (!list.length) return ''; const c = {}; list.forEach(x => { c[x.kind] = (c[x.kind] || 0) + 1; }); return ' · รูป ' + Object.keys(c).map(k => k + ' ' + c[k]).join(', '); };
/** Photos as the page sends them: { kind, image: data URL (≤1600 px, re-encoded on the phone), thumb: data URL (≤360 px) }. */
function cleanPhotos_(list, forceKind) {
  if (list == null) return [];
  if (!Array.isArray(list)) fail_('รูปไม่ถูกต้อง');
  if (list.length > PHOTO_MAX_) fail_('แนบรูปได้ครั้งละไม่เกิน ' + PHOTO_MAX_ + ' รูป');
  return list.map((x, i) => {
    const kind = forceKind || oneOf_(x && x.kind, PHOTO_KINDS_, 'ประเภทรูป (รูปที่ ' + (i + 1) + ')');
    const img = decodeImage_(x.image), thumb = decodeImage_(x.thumb || x.image);
    return { kind: kind, img: img, thumb: thumb };
  });
}
function photoFolder_(projectId) {
  const root = folder_('INI_JOB_PHOTO_FOLDER', ['IN IDEA NETWORK', 'รูปหน้างาน']), it = root.getFoldersByName(projectId);
  return it.hasNext() ? it.next() : root.createFolder(projectId);
}
const extOf_ = mime => mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.jpg';
function savePhotos_(a, projectId, updateId, shots, folderIn) {
  if (!shots.length) return [];
  const folder = folderIn || photoFolder_(projectId), day = bkkDate_(), at = nowIso_(), out = [];
  try {
    shots.forEach((s, i) => {
      const pid = 'PH' + Date.now().toString(36) + i.toString(36) + Math.floor(Math.random() * 1296).toString(36), name = (projectId || updateId) + ' ' + s.kind + ' ' + day + ' ' + pid;
      const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(s.img.b64), s.img.mime, name + extOf_(s.img.mime)));
      const th = folder.createFile(Utilities.newBlob(Utilities.base64Decode(s.thumb.b64), s.thumb.mime, name + ' (ย่อ)' + extOf_(s.thumb.mime)));
      out.push({ id: pid, at: at, project_id: projectId, update_id: updateId, kind: s.kind, file_id: file.getId(), thumb_id: th.getId(), user_id: a.userId, employee_id: a.employeeId || '' });
      try { const url = 'data:' + s.thumb.mime + ';base64,' + s.thumb.b64; if (url.length < 90000) cache_().put('ini:th:' + th.getId(), url, 21600); } catch (e) { /* fine */ }
    });
  } catch (e) { out.forEach(x => { try { DriveApp.getFileById(x.file_id).setTrashed(true); DriveApp.getFileById(x.thumb_id).setTrashed(true); } catch (e2) { /* gone */ } }); throw e; }
  return out;
}
const dataUrlOf_ = fileId => { const b = DriveApp.getFileById(fileId).getBlob(); return 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); };
/** Small previews (≤ ~40 KB each): from the script cache in ONE call, Drive only for the ones not there (then cached 6 h). */
function thumbsOf_(fileIds) {
  const ids = fileIds.filter(Boolean), out = {};
  if (!ids.length) return out;
  let hit = {};
  try { hit = cache_().getAll(ids.map(id => 'ini:th:' + id)); } catch (e) { /* cache down */ }
  const fresh = {};
  ids.forEach(id => {
    const c = hit['ini:th:' + id];
    if (c) { out[id] = c; return; }
    try { out[id] = dataUrlOf_(id); if (out[id].length < 90000) fresh['ini:th:' + id] = out[id]; } catch (e) { out[id] = ''; }
  });
  try { if (Object.keys(fresh).length) cache_().putAll(fresh, 21600); } catch (e) { /* fine */ }
  return out;
}
/** The full photo, for whoever may see the job. */
function jobPhoto_(a, photoId) {
  const ph = find_('photos', 'id', photoId) || fail_('ไม่พบรูป', 404);
  if (ph.kind === QUEST_KIND_) seesTask_(a, find_('tasks', 'id', ph.update_id) || fail_('ไม่พบรูป', 404)); // the person and their หัวหน้า / executives
  else jobUpdates_(a, ph.project_id, true); // same visibility as the job
  try { return { id: ph.id, kind: ph.kind, image: dataUrlOf_(ph.file_id) }; } catch (e) { fail_('รูปนี้ถูกลบออกจาก Drive แล้ว', 404); }
}
const mine_ = (a, empId) => !!a.employeeId && a.employeeId === empId;

/** Latest updates: per job (for list items) and as a feed. */
function updatesOut_(limit) {
  const emps = {}; rows_('employees').forEach(e => { emps[e.id] = e.name; });
  const users = {}; rows_('users').forEach(u => { users[Number(u.id)] = u.username; });
  const projects = {}; rows_('projects').forEach(p => { projects[p.id] = p.name; });
  const shots = {}; rows_('photos').forEach(x => { shots[x.update_id] = (shots[x.update_id] || 0) + 1; });
  return rows_('updates').slice(-(limit || 500)).reverse().map(u => ({ id: u.id, at: u.at, project_id: u.project_id, project_name: projects[u.project_id] || u.project_id,
    by: emps[u.employee_id] || users[Number(u.user_id)] || '', status_from: u.status_from || '', status_to: u.status_to || '', note: u.note || '', photos: shots[u.id] || 0 }));
}
function jobUpdates_(a, id, checkOnly) {
  const p = find_('projects', 'id', id) || fail_('ไม่พบโครงการ ' + id, 404);
  const owner = p.owner_id ? find_('employees', 'id', p.owner_id) : null;
  const sees = a.perms.has('crm:view') || a.perms.has('exec:view') || (a.employeeId && (p.owner_id === a.employeeId || (owner && a.isHead && owner.lead_id === a.employeeId)));
  if (!sees) fail_('ไม่พบโครงการ', 404);
  if (checkOnly) return null;
  const c = find_('customers', 'id', p.customer_id) || {};
  const can = (!!a.employeeId && p.owner_id === a.employeeId) || (!!owner && a.isHead && owner.lead_id === a.employeeId) || a.perms.has('crm:edit');
  return { can_update: can, next_status: can ? FIELD_FLOW_[p.status || 'สำรวจ'] || '' : '', project: { id: p.id, name: p.name, status: p.status || 'สำรวจ', customer_name: c.name || '', address: p.address || '', due_date: p.due_date || '', start_date: p.start_date || '',
    owner_id: p.owner_id || '', owner_name: owner ? owner.name : '', coordinator: p.coordinator || '', site_phone: String(p.site_phone || ''), map_link: p.map_link || '' },
    updates: updatesOut_(5000).filter(u => u.project_id === id).slice(0, 50),
    photo_rule: settings_().job_photos !== '0',
    photos: (list => { const th = thumbsOf_(list.map(x => x.thumb_id || x.file_id));
      return list.map(x => ({ id: x.id, at: x.at, kind: x.kind, update_id: x.update_id, thumb: th[x.thumb_id || x.file_id] || '' })); })(
      rows_('photos').filter(x => x.project_id === id && x.kind !== QUEST_KIND_).slice(-30).reverse()) };
}
/** Put the latest update on each job of a list (in place). */
function withLastUpdate_(jobs, latest) { (jobs || []).forEach(j => { const u = latest[j.id]; if (u) j.last_update = { at: u.at, by: u.by, note: u.note || (u.status_to ? u.status_from + ' → ' + u.status_to : '') }; }); return jobs; }

/* ---------- leads and quotations ---------- */
function onPublicLead_(id) {
  const l = find_('leads', 'id', id);
  if (l) notify_(null, usersWithPerm_('leads:edit'), { kind: 'lead', title: 'คำขอสำรวจใหม่ ' + id, body: l.name + ' · ' + l.area + ' · ' + String(l.services || '').split(',').map(s => INI.SERVICE_LABEL[s] || s).join(', '), link: '#/dash' });
}
function onLeadSaved_(a, id, before) {
  const l = find_('leads', 'id', id);
  if (l && l.assigned_to && (!before || before.assigned_to !== l.assigned_to))
    notify_(a, [accountOfEmp_(l.assigned_to)], { kind: 'lead', title: 'คำขอสำรวจ ' + id + ' ถึงคุณ', body: l.name + ' · ' + l.area + (l.preferred_date ? ' · สะดวก ' + thDay_(l.preferred_date) : ''), link: '#/me' });
}
function onQuoteStatus_(a, id) {
  const q = find_('quotes', 'id', id);
  if (q && q.status === 'อนุมัติ') notify_(a, usersWithPerm_('exec:view').concat([accountOfEmp_(q.author_id)]), { kind: 'quote', title: 'ลูกค้าอนุมัติใบเสนอราคา ' + id, body: q.customer_name + (q.project_name ? ' · ' + q.project_name : ''), link: '#/exec' });
}

/* ---------- daily reminders: once per Bangkok day, on the first app open ---------- */
let INI_NOTICE_BATCH = null;
function dailyNotices_() {
  const today = bkkDate_(), props = PropertiesService.getScriptProperties();
  if (props.getProperty('INI_DAILY_NOTICE') === today) return 0;
  props.setProperty('INI_DAILY_NOTICE', today);
  INI_NOTICE_BATCH = [];
  try { return dailyNoticesRun_(today); }
  finally { const rows = INI_NOTICE_BATCH; INI_NOTICE_BATCH = null; if (rows.length) withLock_(() => append_('notices', rows)); }
}
function dailyNoticesRun_(today) {
  let n = 0;
  const tomorrow = addDays_(today, 1), sys = { userId: null };
  const last = {}; rows_('updates').forEach(u => { last[u.project_id] = u.at; });
  rows_('projects').filter(p => ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง'].indexOf(p.status) >= 0 && p.owner_id).forEach(p => {
    const owner = accountOfEmp_(p.owner_id), head = headOfEmp_(p.owner_id);
    if (p.due_date && p.due_date < today) {
      const late = Math.round((Date.parse(today) - Date.parse(p.due_date)) / 86400000);
      n += notify_(sys, [owner, head ? accountOfEmp_(head) : null], { kind: 'remind', title: 'งานเกินกำหนด ' + late + ' วัน: ' + p.name, body: jobLine_(p) + ' · กรุณาอัปเดตงาน', link: '#/job/' + p.id });
    } else if (p.due_date === today || p.due_date === tomorrow) {
      n += notify_(sys, [owner], { kind: 'remind', title: 'ครบกำหนดส่ง' + (p.due_date === today ? 'วันนี้' : 'พรุ่งนี้') + ': ' + p.name, body: jobLine_(p), link: '#/job/' + p.id });
    } else if (p.status === 'กำลังติดตั้ง' && (Date.now() - Date.parse(last[p.id] || p.start_date || 0)) > STALE_JOB_DAYS_ * 86400000) {
      n += notify_(sys, [owner], { kind: 'remind', title: 'อัปเดตงานหน่อย: ' + p.name, body: 'ไม่มีความคืบหน้ามา ' + STALE_JOB_DAYS_ + ' วันแล้ว · ' + jobLine_(p), link: '#/job/' + p.id });
    }
  });
  const late = lateTasksByEmp_();
  Object.keys(late).forEach(eid => {
    n += notify_(sys, [accountOfEmp_(eid)], { kind: 'remind', title: 'งานประจำวันค้าง ' + late[eid].length + ' งาน', body: late[eid].slice(0, 5).join(' · '), link: '#/me' });
  });
  const old = rows_('reqs').filter(r => r.status === 'รออนุมัติ' && Date.now() - Date.parse(r.created_at) > 86400000);
  if (old.length) {
    const byHead = {};
    old.forEach(r => { const h = headOfEmp_(reqOwnerEmp_(r)), u = h ? accountOfEmp_(h) : null; (byHead[u || 'all'] = byHead[u || 'all'] || []).push(r.id); });
    Object.keys(byHead).forEach(k => {
      n += notify_(sys, k === 'all' ? usersWithPerm_('req:approve') : [Number(k)], { kind: 'remind', title: 'ใบเบิกค้างอนุมัติเกิน 1 วัน: ' + byHead[k].length + ' ใบ', body: byHead[k].join(', '), link: '#/approve' });
    });
  }
  // keep the tab small: read notices older than NOTICE_KEEP_DAYS_ go
  const cut = Date.now() - NOTICE_KEEP_DAYS_ * 86400000;
  if (rows_('notices').some(x => x.read_at && Date.parse(x.at) < cut)) withLock_(() => removeRows_('notices', x => !!x.read_at && Date.parse(x.at) < cut));
  return n;
}
