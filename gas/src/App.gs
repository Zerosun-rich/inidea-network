/**
 * The new web app (App.html): แดชบอร์ดกลาง · แอปพนักงาน · แอปผู้บริหาร, one page that adapts to the account's rights.
 * Every function here ends with "_" (not callable from the page); the page reaches them only through api() routes in Api.gs.
 * Numbers come from the same functions as the back office (dashboard_, myWork_, teamView_, execView_) so both always agree.
 */

/** Everything the home screens need in ONE round trip (each google.script.run call costs ~1 s). */
function appHome_(a) {
  const can = canFn_(a), exec = a.perms.has('exec:view');
  const D = teamData_(exec);
  const out = {
    me: meOut_(a),
    today: D.today,
    web_url: webUrl_(),
    dash: dashboard_(a),
    my: myWork_(D, a, can)
  };
  if (exec) out.exec = execView_(D, can);
  if (a.isHead && a.employeeId) { try { out.team = teamView_(D, a.employeeId, a, can); } catch (e) { /* not a head any more */ } }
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

/** Field progress on a job, for the person who looks after it (or their หัวหน้า, or anyone with crm:edit).
 *  Only one step forward along รอติดตั้ง → กำลังติดตั้ง → ส่งมอบ; other changes stay in the back office. */
const FIELD_FLOW_ = { 'รอติดตั้ง': 'กำลังติดตั้ง', 'กำลังติดตั้ง': 'ส่งมอบ' };
function projectProgress_(a, id, input) {
  const status = oneOf_(input && input.status, INI.PROJECT, 'สถานะโครงการ');
  return withLock_(() => {
    const p = find_('projects', 'id', id) || fail_('ไม่พบโครงการ ' + id, 404);
    const D = teamData_(false), owner = p.owner_id ? D.emps.find(e => e.id === p.owner_id) : null;
    const mine = !!a.employeeId && p.owner_id === a.employeeId, myTeam = !!owner && a.isHead && owner.lead_id === a.employeeId;
    if (!mine && !myTeam && !a.perms.has('crm:edit')) fail_('อัปเดตได้เฉพาะงานที่คุณหรือลูกทีมของคุณดูแล', 403);
    const was = p.status || 'สำรวจ';
    if (FIELD_FLOW_[was] !== status) fail_('เปลี่ยนสถานะจาก "' + was + '" เป็น "' + status + '" ในแอปไม่ได้ — ใช้หลังบ้าน', 409);
    p.status = status;
    if (status === 'กำลังติดตั้ง' && !p.start_date) p.start_date = bkkDate_();
    update_('projects', p);
    audit_(a, 'อัปเดตงาน (แอป)', 'project', id, was + ' → ' + status);
    return { id: id, status: status };
  });
}
