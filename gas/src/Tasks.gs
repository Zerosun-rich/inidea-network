/**
 * งานประจำวัน (daily quests): a หัวหน้า gives each ลูกทีม the day's job descriptions; executives may give them to anyone.
 * Hidden tabs: _งานประจำวัน (one row per person per task) and _แบบงาน (reusable job descriptions).
 * The person ticks them off (รอทำ → กำลังทำ → เสร็จ, with a note); the giver is told when a quest is done.
 * Unfinished quests from earlier days stay on the person's list until done or cancelled. Every function ends with "_".
 */
const TASK_STATUS_ = ['รอทำ', 'กำลังทำ', 'เสร็จ', 'ยกเลิก'], TASK_PRIORITY_ = ['ปกติ', 'ด่วน'], TASK_MAX_PEOPLE_ = 30, QUEST_KIND_ = 'เควส', QUEST_PHOTO_MAX_ = 4;
const taskOpen_ = t => t.status === 'รอทำ' || t.status === 'กำลังทำ';
const empById_ = id => id ? find_('employees', 'id', id) : null;
const activeEmp_ = id => { const e = empById_(id); return e && e.status !== 'พ้นสภาพ' ? e : null; };
const teamOf_ = headId => rows_('employees').filter(e => e.lead_id === headId && e.status !== 'พ้นสภาพ');
const tid_ = p => p + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);

/** Who this actor may give quests to: an executive → every active person; a หัวหน้า → themself and their ลูกทีม. */
function assignable_(a) {
  if (a.perms.has('exec:view')) return rows_('employees').filter(e => e.status !== 'พ้นสภาพ');
  if (a.isHead && a.employeeId) { const me = activeEmp_(a.employeeId); return (me ? [me] : []).concat(teamOf_(a.employeeId)); }
  return [];
}
const mayAssignTo_ = (a, empId) => assignable_(a).some(e => e.id === empId);

/** A quest is seen by its person and by whoever may give them quests (their หัวหน้า, executives); anyone else: not found. */
function seesTask_(a, t) { if (!((a.employeeId && t.employee_id === a.employeeId) || mayAssignTo_(a, t.employee_id))) fail_('ไม่พบงาน', 404); return t; }
const questShots_ = () => { const n = {}; rows_('photos').forEach(x => { if (x.kind === QUEST_KIND_) n[x.update_id] = (n[x.update_id] || 0) + 1; }); return n; };
function taskOut_(t, names, projects, shots) {
  return { id: t.id, date: t.date, employee_id: t.employee_id, employee_name: names[t.employee_id] || t.employee_id, title: t.title, detail: t.detail || '',
    priority: t.priority || 'ปกติ', status: t.status || 'รอทำ', project_id: t.project_id || '', project_name: t.project_id ? projects[t.project_id] || t.project_id : '',
    given_by: names[t.giver_emp] || t.giver_name || '', done_at: t.done_at || '', note: t.note || '', created_at: t.created_at,
    need_photo: isTrue_(t.need_photo), photos: shots ? shots[t.id] || 0 : 0 };
}
function nameMaps_() {
  const names = {}; rows_('employees').forEach(e => { names[e.id] = e.name; });
  const projects = {}; rows_('projects').forEach(p => { projects[p.id] = p.name; });
  return { names: names, projects: projects, shots: questShots_() };
}
const byTask_ = (x, y) => (y.priority === 'ด่วน') - (x.priority === 'ด่วน') || String(x.date).localeCompare(String(y.date)) || String(x.created_at).localeCompare(String(y.created_at));

/** My quests: today's (any status) and earlier ones still open. */
function myTasks_(a) {
  if (!a.employeeId) return [];
  const today = bkkDate_(), M = nameMaps_();
  return rows_('tasks').filter(t => t.employee_id === a.employeeId && t.status !== 'ยกเลิก' && (t.date === today || (t.date < today && taskOpen_(t))))
    .map(t => taskOut_(t, M.names, M.projects, M.shots)).sort(byTask_);
}
/** The giver's board for one day: everyone they may assign to, with their quests and a count. */
function taskBoard_(a, date) {
  const day = ymd_(date, { label: 'วันที่' }) || bkkDate_(), people = assignable_(a);
  if (!people.length) fail_('หน้านี้สำหรับหัวหน้าทีมและผู้บริหาร', 403);
  const ids = people.map(e => e.id), M = nameMaps_(), today = bkkDate_();
  const all = rows_('tasks').filter(t => ids.indexOf(t.employee_id) >= 0 && t.status !== 'ยกเลิก' && (t.date === day || (day === today && t.date < today && taskOpen_(t))));
  const head = a.isHead && a.employeeId ? a.employeeId : '';
  return {
    date: day, today: today,
    people: people.map(e => {
      const mine = all.filter(t => t.employee_id === e.id).map(t => taskOut_(t, M.names, M.projects, M.shots)).sort(byTask_);
      return { id: e.id, name: e.name, duty: e.duty || '', is_me: e.id === a.employeeId, lead_id: e.lead_id || '', tasks: mine,
        done: mine.filter(t => t.status === 'เสร็จ' && t.date === day).length, total: mine.filter(t => t.date === day).length, late: mine.filter(t => t.date < day).length };
    }).sort((x, y) => (y.id === head) - (x.id === head) || (y.lead_id === head) - (x.lead_id === head) || String(x.name).localeCompare(String(y.name), 'th')),
    templates: taskTemplates_(a),
    projects: rows_('projects').filter(p => ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง'].indexOf(p.status) >= 0).map(p => ({ id: p.id, name: p.name, owner_id: p.owner_id || '' }))
  };
}

/** Give a quest to one or more people (one row each). Optionally keep it as a reusable job description. */
function createTasks_(a, input) {
  input = input || {};
  const title = text_(input.title, { required: true, max: 120, label: 'ชื่องาน' }), detail = text_(input.detail, { max: 1000, label: 'รายละเอียดงาน (Job Description)' });
  const date = ymd_(input.date, { required: true, label: 'วันที่' }), today = bkkDate_();
  if (date < addDays_(today, -7) || date > addDays_(today, 60)) fail_('เลือกวันที่ได้ตั้งแต่ 7 วันก่อนถึง 60 วันข้างหน้า');
  const priority = oneOf_(input.priority || 'ปกติ', TASK_PRIORITY_, 'ความสำคัญ');
  const project_id = text_(input.project_id, { max: 12 });
  const people = Array.isArray(input.employees) ? input.employees.map(String).filter((x, i, l) => x && l.indexOf(x) === i) : [];
  if (!people.length) fail_('เลือกคนที่จะทำงานนี้อย่างน้อย 1 คน');
  if (people.length > TASK_MAX_PEOPLE_) fail_('มอบงานได้ครั้งละไม่เกิน ' + TASK_MAX_PEOPLE_ + ' คน');
  const res = withLock_(() => once_('tasks', tok_(input.token), () => {
    people.forEach(id => { if (!activeEmp_(id)) fail_('ไม่พบพนักงาน ' + id); if (!mayAssignTo_(a, id)) fail_('มอบงานได้เฉพาะลูกทีมของคุณ', 403); });
    if (project_id && !find_('projects', 'id', project_id)) fail_('ไม่พบโครงการ ' + project_id);
    const now = nowIso_(), batch = tid_('B');
    append_('tasks', people.map((id, i) => ({ id: tid_('T') + i.toString(36), batch: batch, date: date, employee_id: id, giver_user: a.userId, giver_emp: a.employeeId || '', giver_name: a.employeeName || a.username,
      title: title, detail: detail, priority: priority, project_id: project_id, status: 'รอทำ', done_at: '', note: '', created_at: now, need_photo: input.need_photo ? 1 : '' })));
    if (input.save_template) saveTaskTemplate_(a, { title: title, detail: detail, priority: priority });
    audit_(a, 'มอบงานประจำวัน', 'task', batch, date + ' · ' + title + ' → ' + people.join(', '));
    return batch;
  }));
  if (!res.replay) tell_(() => notify_(a, people.map(accountOfEmp_), { kind: 'task', title: (priority === 'ด่วน' ? 'งานด่วน' : 'งาน') + (date === today ? 'วันนี้' : ' ' + thDay_(date)) + ': ' + title,
    body: 'จาก ' + (a.employeeName || a.username) + (detail ? ' · ' + detail.slice(0, 160) : ''), link: '#/me' }));
  return { batch: res.id, count: people.length };
}

/** The person moves their own quest; the giver (or an executive) may also cancel it or change its words. */
function setTask_(a, id, input) {
  input = input || {};
  const shots = cleanPhotos_(input.photos, QUEST_KIND_);
  if (shots.length > QUEST_PHOTO_MAX_) fail_('แนบรูปได้ครั้งละไม่เกิน ' + QUEST_PHOTO_MAX_ + ' รูป');
  let saved = [];
  const out = withLock_(() => {
    const t = find_('tasks', 'id', id) || fail_('ไม่พบงาน', 404);
    // giver = may assign to this person (their หัวหน้า or an executive); for one's own quest only if one gave it oneself
    const mine = !!a.employeeId && t.employee_id === a.employeeId;
    const giver = mayAssignTo_(a, t.employee_id) && (!mine || Number(t.giver_user) === Number(a.userId) || a.perms.has('exec:view'));
    if (!mine && !giver) fail_('ไม่พบงาน', 404);
    const was = t.status;
    if (input.status) {
      const st = oneOf_(input.status, TASK_STATUS_, 'สถานะงาน');
      if (st === 'ยกเลิก' && !giver) fail_('ยกเลิกได้เฉพาะคนที่มอบงาน', 403);
      if (st !== 'ยกเลิก' && !mine) fail_('คนที่ได้รับงานเป็นคนอัปเดตสถานะ', 403);
      if (was === 'ยกเลิก') fail_('งานนี้ถูกยกเลิกแล้ว', 409);
      t.status = st; t.done_at = st === 'เสร็จ' ? nowIso_() : '';
    }
    if (shots.length && !mine) fail_('คนที่ได้รับงานเป็นคนส่งรูป', 403);
    if (shots.length && t.status === 'ยกเลิก') fail_('งานนี้ถูกยกเลิกแล้ว', 409);
    if (t.status === 'เสร็จ' && was !== 'เสร็จ' && isTrue_(t.need_photo) && !shots.length && !rows_('photos').some(x => x.kind === QUEST_KIND_ && x.update_id === id))
      fail_('งานนี้หัวหน้าขอให้แนบรูปตอนเสร็จ — ถ่ายรูปอย่างน้อย 1 รูป');
    if (input.note !== undefined) t.note = text_(input.note, { max: 500, label: 'บันทึก' });
    saved = savePhotos_(a, t.project_id || '', id, shots, shots.length && !t.project_id ? questFolder_(t.date) : null);
    try { if (saved.length) append_('photos', saved); }
    catch (e) { saved.forEach(x => { try { DriveApp.getFileById(x.file_id).setTrashed(true); DriveApp.getFileById(x.thumb_id).setTrashed(true); } catch (e2) { /* gone */ } }); throw e; }
    if (input.title !== undefined || input.detail !== undefined || input.priority !== undefined || input.date !== undefined) {
      if (!giver) fail_('แก้รายละเอียดได้เฉพาะคนที่มอบงาน', 403);
      if (input.title !== undefined) t.title = text_(input.title, { required: true, max: 120, label: 'ชื่องาน' });
      if (input.detail !== undefined) t.detail = text_(input.detail, { max: 1000, label: 'รายละเอียดงาน' });
      if (input.priority !== undefined) t.priority = oneOf_(input.priority, TASK_PRIORITY_, 'ความสำคัญ');
      if (input.date !== undefined) t.date = ymd_(input.date, { required: true, label: 'วันที่' });
    }
    update_('tasks', t);
    audit_(a, 'อัปเดตงานประจำวัน', 'task', id, t.title + (input.status && was !== t.status ? ' · ' + was + ' → ' + t.status : '') + (saved.length ? ' · รูป ' + saved.length : ''));
    return { t: Object.assign({}, t), was: was };
  });
  const t = out.t;
  if (t.status === 'เสร็จ' && out.was !== 'เสร็จ') tell_(() => notify_(a, [Number(t.giver_user)], { kind: 'task', title: 'งานเสร็จแล้ว: ' + t.title,
    body: (a.employeeName || a.username) + (t.note ? ' · ' + t.note : '') + (saved.length ? ' · รูป ' + saved.length + ' รูป' : '') + taskDayLeft_(t), link: '#/tasks' }));
  if (t.status === 'ยกเลิก' && out.was !== 'ยกเลิก') tell_(() => notify_(a, [accountOfEmp_(t.employee_id)], { kind: 'task', title: 'ยกเลิกงาน: ' + t.title, body: 'โดย ' + (a.employeeName || a.username), link: '#/me' }));
  return { id: id, status: t.status, photos: saved.length };
}
/** Quest photos without a project: IN IDEA NETWORK/รูปหน้างาน/งานประจำวัน/<วันที่> (private). */
function questFolder_(date) {
  const root = folder_('INI_QUEST_PHOTO_FOLDER', ['IN IDEA NETWORK', 'รูปหน้างาน', 'งานประจำวัน']), it = root.getFoldersByName(String(date));
  return it.hasNext() ? it.next() : root.createFolder(String(date));
}
/** Thumbnails of a quest's photos (the full photo: /api/app/photos/:id). */
function taskPhotos_(a, id) {
  seesTask_(a, find_('tasks', 'id', id) || fail_('ไม่พบงาน', 404));
  const list = rows_('photos').filter(x => x.kind === QUEST_KIND_ && x.update_id === id), th = thumbsOf_(list.map(x => x.thumb_id || x.file_id));
  return list.map(x => ({ id: x.id, at: x.at, kind: x.kind, thumb: th[x.thumb_id || x.file_id] || '' }));
}
/** "เหลืออีก 1 งานวันนี้" / "ครบทุกงานวันนี้" for the giver's notice. */
function taskDayLeft_(t) {
  const same = rows_('tasks').filter(x => x.employee_id === t.employee_id && x.date === t.date && x.status !== 'ยกเลิก');
  const left = same.filter(taskOpen_).length;
  return ' · ' + (left ? 'เหลืออีก ' + left + ' งานของวันนั้น' : 'ครบทุกงานของวันนั้นแล้ว ✓');
}

/* ---------- แบบงาน (reusable job descriptions) ---------- */
function taskTemplates_(a) {
  const mine = a.employeeId || '';
  return rows_('taskTemplates').filter(x => !x.owner_emp || x.owner_emp === mine || a.perms.has('exec:view'))
    .map(x => ({ id: x.id, title: x.title, detail: x.detail || '', priority: x.priority || 'ปกติ', shared: !x.owner_emp, mine: x.owner_emp === mine }));
}
function saveTaskTemplate_(a, input) {
  if (!assignable_(a).length) fail_('สำหรับหัวหน้าทีมและผู้บริหาร', 403);
  const title = text_(input.title, { required: true, max: 120, label: 'ชื่องาน' });
  const row = { id: tid_('JD'), owner_emp: input.shared && a.perms.has('exec:view') ? '' : (a.employeeId || ''), title: title,
    detail: text_(input.detail, { max: 1000, label: 'รายละเอียดงาน' }), priority: oneOf_(input.priority || 'ปกติ', TASK_PRIORITY_, 'ความสำคัญ'), created_at: nowIso_() };
  return withLock_(() => {
    if (rows_('taskTemplates').some(x => x.title === title && x.owner_emp === row.owner_emp)) return { id: rows_('taskTemplates').find(x => x.title === title && x.owner_emp === row.owner_emp).id };
    append_('taskTemplates', [row]); return { id: row.id };
  });
}
function deleteTaskTemplate_(a, id) {
  return withLock_(() => {
    const x = find_('taskTemplates', 'id', id) || fail_('ไม่พบแบบงาน', 404);
    if (x.owner_emp ? x.owner_emp !== a.employeeId && !a.perms.has('exec:view') : !a.perms.has('exec:view')) fail_('ลบได้เฉพาะแบบงานของคุณ', 403);
    removeRows_('taskTemplates', r => r.id === id); return { ok: true };
  });
}

/** For the daily reminder: open quests from before today, per person. */
function lateTasksByEmp_() {
  const today = bkkDate_(), out = {};
  rows_('tasks').filter(t => t.date < today && taskOpen_(t)).forEach(t => { (out[t.employee_id] = out[t.employee_id] || []).push(t.title); });
  return out;
}

/* ---------- รูปเควสทุกทีม (executives) ---------- */
/** The team a person belongs to: a หัวหน้า's own team, a ลูกน้อง's head's team, or none. */
function teamKeyOf_(e) { return !e ? '' : e.level === 'หัวหน้า' ? e.id : e.lead_id || ''; }
/** Every quest photo of one day (or the last 7 days), by team, newest first; thumbnails for at most `PHOTO_WALL_MAX_` photos. */
const PHOTO_WALL_MAX_ = 60;
function questPhotoWall_(a, q) {
  if (!a.perms.has('exec:view')) fail_('หน้านี้สำหรับผู้บริหาร', 403);
  q = q || {};
  const today = bkkDate_(), week = q.range === '7d', day = ymd_(q.date, { label: 'วันที่' }) || today, from = week ? addDays_(day, -6) : day;
  const team = text_(q.team, { max: 12 });
  const emps = {}; rows_('employees').forEach(e => { emps[e.id] = e; });
  const heads = rows_('employees').filter(e => e.level === 'หัวหน้า' && e.status !== 'พ้นสภาพ').map(e => ({ id: e.id, name: e.name }));
  const tasks = {}; rows_('tasks').forEach(t => { tasks[t.id] = t; });
  const shots = rows_('photos').filter(x => x.kind === QUEST_KIND_ && tasks[x.update_id]).filter(x => {
    const t = tasks[x.update_id]; return t.date >= from && t.date <= day && (!team || (team === 'none' ? !teamKeyOf_(emps[t.employee_id]) : teamKeyOf_(emps[t.employee_id]) === team));
  }).reverse();
  const groups = {}, order = [];
  shots.forEach(x => { if (!groups[x.update_id]) { groups[x.update_id] = []; order.push(x.update_id); } groups[x.update_id].push(x); });
  let budget = PHOTO_WALL_MAX_;
  const items = order.map(id => {
    const t = tasks[id], e = emps[t.employee_id] || {}, key = teamKeyOf_(e), h = key ? emps[key] : null;
    return { task_id: id, title: t.title, date: t.date, status: t.status, note: t.note || '', done_at: t.done_at || '', employee_name: e.name || t.employee_id,
      team_id: key, team_name: h ? 'ทีม' + h.name : 'ยังไม่มีทีม', given_by: (emps[t.giver_emp] || {}).name || t.giver_name || '', project_id: t.project_id || '',
      photos: groups[id].map(x => { const want = budget > 0; if (want) budget--; return { id: x.id, at: x.at, kind: x.kind, thumb: want ? (x.thumb_id || x.file_id) : '' }; }) };
  });
  // the previews of all quests on the page in one go (cache first, Drive for the rest)
  const th = thumbsOf_([].concat.apply([], items.map(i => i.photos.map(p => p.thumb))));
  items.forEach(i => i.photos.forEach(p => { p.thumb = p.thumb ? th[p.thumb] || '' : ''; }));
  const byTeam = {}; items.forEach(i => { const k = i.team_id || 'none'; byTeam[k] = (byTeam[k] || 0) + i.photos.length; });
  return { date: day, from: from, range: week ? '7d' : '1d', team: team, today: today, total: shots.length, shown: Math.min(shots.length, PHOTO_WALL_MAX_),
    teams: heads.map(h => ({ id: h.id, name: 'ทีม' + h.name, photos: byTeam[h.id] || 0 })).concat(byTeam.none ? [{ id: 'none', name: 'ยังไม่มีทีม', photos: byTeam.none }] : []), items: items };
}
/** For the executive overview: how many quest photos came in today, per team (no thumbnails). */
function questPhotoCounts_() {
  const today = bkkDate_(), emps = {}; rows_('employees').forEach(e => { emps[e.id] = e; });
  const tasks = {}; rows_('tasks').forEach(t => { if (t.date === today) tasks[t.id] = t; });
  const out = { today: 0, teams: {} };
  rows_('photos').forEach(x => { const t = x.kind === QUEST_KIND_ && tasks[x.update_id]; if (!t) return; out.today++; const k = teamKeyOf_(emps[t.employee_id]) || 'none'; out.teams[k] = (out.teams[k] || 0) + 1; });
  return out;
}
