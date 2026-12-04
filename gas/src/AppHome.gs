/**
 * The new web app (App.html): แดชบอร์ดกลาง · แอปพนักงาน · แอปผู้บริหาร, one page that adapts to the account's rights.
 * Every function here ends with "_" (not callable from the page); the page reaches them only through api() routes in Api.gs.
 * Numbers come from the same functions as the back office (dashboard_, myWork_, teamView_, execView_) so both always agree.
 */

/** Everything the home screens need in ONE round trip (each google.script.run call costs ~1 s). */
function appHome_(a) {
  const can = canFn_(a), exec = a.perms.has('exec:view');
  tell_(dailyNotices_); // first: it may write (once a day), and everything read after it then goes into the cache
  const D = teamData_(exec);
  const out = {
    me: meOut_(a),
    today: D.today,
    web_url: webUrl_(),
    dash: dashboard_(a),
    my: myWork_(D, a, can),
    notices: myNotices_(a, 0)
  };
  const ups = updatesOut_(800), latest = {};
  ups.forEach(u => { if (!latest[u.project_id]) latest[u.project_id] = u; });
  withLastUpdate_(out.my.jobs, latest);
  out.my.tasks = myTasks_(a);
  if (assignable_(a).length) {
    const ids = assignable_(a).map(e => e.id), day = rows_('tasks').filter(t => ids.indexOf(t.employee_id) >= 0 && t.date === D.today && t.status !== 'ยกเลิก');
    out.task_summary = { total: day.length, done: day.filter(t => t.status === 'เสร็จ').length, people: ids.length };
  }
  if (exec) { out.exec = execView_(D, can); withLastUpdate_(out.exec.overdue, latest); out.exec.updates = ups.slice(0, 8); out.exec.quest_photos = questPhotoCounts_(); }
  if (a.isHead && a.employeeId) { try { out.team = teamView_(D, a.employeeId, a, can); withLastUpdate_(out.team.jobs, latest); } catch (e) { /* not a head any more */ } }
  if (exec || a.perms.has('req:approve')) out.approvals = approvalInbox_(D, a);
  else if (a.isHead && out.team) out.approvals = out.team.pending.filter(r => r.can_approve);
  return iniStrip_(out, a.perms);
}

/** Requisitions waiting for this approver (a manager approves anyone but themself; the owner may approve their own). */
function approvalInbox_(D, a) {
  const own = Number(a.userId);
  return D.reqs.filter(r => r.status === 'รออนุมัติ').sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)))
    .map(r => Object.assign(teamReqOut_(D, r), { can_approve: Number(r.requester_user) !== own || a.role === 'owner' }));
}

/** Field progress on a job (Notify.gs jobUpdate_): one step forward only; other changes stay in the back office. */
const FIELD_FLOW_ = { 'รอติดตั้ง': 'กำลังติดตั้ง', 'กำลังติดตั้ง': 'ส่งมอบ' };
