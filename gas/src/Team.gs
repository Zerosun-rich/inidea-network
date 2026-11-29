/**
 * Team structure (หัวหน้า / ลูกน้อง, columns "(ระบบ)" G:H in ทีมงาน) and the people pages: ภาพรวมผู้บริหาร (owner /
 * manager), ทีมของฉัน (a หัวหน้า; an executive may open any team) and งานของฉัน (everyone). Same shape and numbers as
 * ../app/src/domain/team.js. Money only with price:view / cost:view.
 */
const OPEN_JOB_ = ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง'], OPEN_LEAD_ = ['ใหม่', 'ติดต่อแล้ว', 'นัดสำรวจ'], OPEN_REQ_ = ['รออนุมัติ', 'อนุมัติ'];
const PIPELINE_ = ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง', 'ส่งมอบ'];
const DAY_MS_ = 86400000;
/** yyyy-mm of a Bangkok date (yyyy-mm-dd) or of a UTC timestamp (…T…Z) */
const monthOf_ = v => !v ? '' : String(v).indexOf('T') >= 0 ? new Date(Date.parse(v) + 7 * 3600000).toISOString().slice(0, 7) : String(v).slice(0, 7);
const addMonths_ = (ym, n) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
const sumNet_ = list => r2_(list.reduce((a, q) => a + (Number(q.net) || 0), 0));
const newest_ = (a, b) => String(b.created_at).localeCompare(String(a.created_at));

/** Everything the three pages read, as plain rows. */
function teamData_(withStock) {
  const lines = {}; rows_('reqLines').forEach(l => { lines[l.req_id] = (lines[l.req_id] || 0) + 1; });
  const D = {
    today: bkkDate_(),
    emps: rows_('employees').map(e => ({ id: e.id, name: e.name, duty: e.duty || '', phone: String(e.phone || ''), status: e.status || 'ใช้งาน', level: String(e.level || ''), lead_id: e.lead_id || null })),
    users: rows_('users').map(u => ({ id: Number(u.id), username: u.username, role: u.role, active: isTrue_(u.active) ? 1 : 0, employee_id: u.employee_id || null, last_login: u.last_login || '' })),
    projects: rows_('projects').map(p => ({ id: p.id, name: p.name, status: p.status || 'สำรวจ', owner_id: p.owner_id || null, due_date: p.due_date || '', start_date: p.start_date || '',
      customer_id: p.customer_id, customer_name: nameOf_('customers', p.customer_id) })),
    reqs: rows_('reqs').map(q => ({ id: q.id, project_id: q.project_id, status: q.status, requester_id: q.requester_id || null, requester_user: n_(q.requester_user), created_at: q.created_at,
      need_date: q.need_date || '', reason: q.reason || '', project_name: nameOf_('projects', q.project_id) || q.project_id, line_count: lines[q.id] || 0 })),
    leads: rows_('leads').map(leadOut_),
    quotes: rows_('quotes').map(q => ({ id: q.id, date: q.date, customer_id: q.customer_id || '', customer_name: q.customer_name, project_name: q.project_name || '', status: q.status, net: n_(q.net),
      author_id: q.author_id || null, sent_at: q.sent_at || '', decided_at: q.decided_at || '', valid_until: q.valid_until || '' }))
  };
  if (withStock) {
    const cost = {}; rows_('products').forEach(p => { cost[p.id] = n_(p.cost_ref); });
    D.products = listProducts_().map(p => ({ id: p.id, status: p.status, stock_value: p.stock_value }));
    D.issues = rows_('movements').filter(m => m.type === 'เบิกออก').map(m => ({ date: m.date, qty: n_(m.qty), cost_ref: cost[m.product_id] || 0 }));
  }
  return D;
}

/* ---------- who is who ---------- */
const empName_ = (D, id) => (id && (D.emps.find(e => e.id === id) || {}).name) || '';
const userOf_ = (D, uid) => D.users.find(u => u.id === Number(uid)) || null;
const userOfEmp_ = (D, eid) => D.users.find(u => u.employee_id === eid) || null;
/** The employee who asked for a requisition (saved on it, or the account's employee). */
const reqOwner_ = (D, r) => r.requester_id || (userOf_(D, r.requester_user) || {}).employee_id || null;
const members_ = (D, headId) => D.emps.filter(e => e.lead_id === headId && e.status !== 'พ้นสภาพ');
const isOverdue_ = (D, p) => OPEN_JOB_.indexOf(p.status) >= 0 && !!p.due_date && p.due_date < D.today;

/* ---------- list items ---------- */
function jobOut_(D, p) {
  const late = isOverdue_(D, p);
  return { id: p.id, name: p.name, customer_name: p.customer_name || '', status: p.status, start_date: p.start_date || '', due_date: p.due_date || '',
    owner_id: p.owner_id || null, owner_name: empName_(D, p.owner_id), overdue: late, days_late: late ? Math.round((Date.parse(D.today) - Date.parse(p.due_date)) / DAY_MS_) : 0 };
}
const byDue_ = (a, b) => (a.due_date || '9999-99').localeCompare(b.due_date || '9999-99') || String(a.id).localeCompare(String(b.id));
const teamReqOut_ = (D, r) => ({ id: r.id, project_id: r.project_id, project_name: r.project_name || r.project_id, status: r.status, created_at: r.created_at,
  need_date: r.need_date || '', line_count: Number(r.line_count) || 0, requester_name: empName_(D, reqOwner_(D, r)) || (userOf_(D, r.requester_user) || {}).username || '', reason: r.reason || '' });
const teamLeadOut_ = l => ({ id: l.id, name: l.name, area: l.area, services: l.services, status: l.status, created_at: l.created_at, preferred_date: l.preferred_date || '' });
const teamQuoteOut_ = q => ({ id: q.id, customer_name: q.customer_name, project_name: q.project_name || '', status: q.status, net: Number(q.net) || 0,
  sent_at: q.sent_at || '', valid_until: q.valid_until || '', days: q.sent_at ? Math.max(0, Math.floor((Date.now() - Date.parse(q.sent_at)) / DAY_MS_)) || 0 : 0 });

/** Workload of a group of people (one person, or a whole team). */
function teamStats_(D, empIds, userIds, can, month) {
  const inE = id => !!id && empIds.indexOf(id) >= 0;
  const reqMine = r => { const o = reqOwner_(D, r); return o ? inE(o) : userIds.indexOf(Number(r.requester_user)) >= 0; };
  const jobs = D.projects.filter(p => inE(p.owner_id) && OPEN_JOB_.indexOf(p.status) >= 0), reqs = D.reqs.filter(reqMine);
  const o = { jobs_open: jobs.length, jobs_overdue: jobs.filter(p => isOverdue_(D, p)).length,
    reqs_pending: reqs.filter(r => r.status === 'รออนุมัติ').length, reqs_open: reqs.filter(r => OPEN_REQ_.indexOf(r.status) >= 0).length };
  if (can('leads:view')) o.leads_open = D.leads.filter(l => inE(l.assigned_to) && OPEN_LEAD_.indexOf(l.status) >= 0).length;
  if (can('quotes:view')) {
    const q = D.quotes.filter(x => inE(x.author_id));
    o.quotes_waiting = q.filter(x => x.status === 'ส่งแล้ว').length;
    if (can('price:view')) o.sales_month = sumNet_(q.filter(x => x.status === 'อนุมัติ' && monthOf_(x.decided_at || x.date) === month));
  }
  return o;
}

/* ---------- งานของฉัน ---------- */
function myWork_(D, actor, can) {
  const month = monthOf_(D.today), uid = Number(actor.userId);
  const e = actor.employeeId ? D.emps.find(x => x.id === actor.employeeId) || null : null;
  const lead = e && e.level === 'ลูกน้อง' && e.lead_id ? D.emps.find(x => x.id === e.lead_id) || null : null;
  const mine = D.reqs.filter(r => Number(r.requester_user) === uid || (e && r.requester_id === e.id)).sort(newest_);
  const out = {
    employee: e ? { id: e.id, name: e.name, duty: e.duty || '', level: e.level || '', team_size: e.level === 'หัวหน้า' ? members_(D, e.id).length : 0,
      lead: lead ? { id: lead.id, name: lead.name, duty: lead.duty || '', phone: lead.phone || '' } : null } : null,
    cards: teamStats_(D, e ? [e.id] : [], [uid], can, month),
    jobs: e ? D.projects.filter(p => p.owner_id === e.id && OPEN_JOB_.indexOf(p.status) >= 0).map(p => jobOut_(D, p)).sort(byDue_) : [],
    reqs: mine.filter(r => OPEN_REQ_.indexOf(r.status) >= 0).concat(mine.filter(r => OPEN_REQ_.indexOf(r.status) < 0).slice(0, 5)).map(r => teamReqOut_(D, r))
  };
  if (can('leads:view')) out.leads = e ? D.leads.filter(l => l.assigned_to === e.id && OPEN_LEAD_.indexOf(l.status) >= 0).sort(newest_).map(teamLeadOut_) : [];
  if (can('quotes:view')) out.quotes = e ? D.quotes.filter(q => q.author_id === e.id && (q.status === 'ร่าง' || q.status === 'ส่งแล้ว'))
    .sort((a, b) => String(b.date).localeCompare(String(a.date))).map(teamQuoteOut_) : [];
  return out;
}

/* ---------- ทีมของฉัน ---------- */
/** May this actor approve / reject this requisition as the requester's หัวหน้า? */
function leadsRequisition_(D, actor, r) {
  if (!actor.isHead || !actor.employeeId) return false;
  const o = reqOwner_(D, r);
  return !!o && o !== actor.employeeId && (D.emps.find(e => e.id === o) || {}).lead_id === actor.employeeId;
}
function teamView_(D, headId, actor, can) {
  const head = D.emps.find(e => e.id === headId);
  if (!head || head.level !== 'หัวหน้า') fail_('ไม่พบหัวหน้าทีมนี้', 404);
  const month = monthOf_(D.today), ms = members_(D, head.id), people = [head].concat(ms);
  const ids = people.map(e => e.id), uids = D.users.filter(u => ids.indexOf(u.employee_id) >= 0).map(u => u.id);
  const person = (e, isHead) => {
    const u = userOfEmp_(D, e.id);
    return Object.assign({ id: e.id, name: e.name, duty: e.duty || '', phone: e.phone || '', head: isHead, username: u ? u.username : '', role: u ? u.role : '',
      last_login: u ? u.last_login || '' : '' }, teamStats_(D, [e.id], u ? [u.id] : [], can, month));
  };
  const teamReqs = D.reqs.filter(r => ids.indexOf(reqOwner_(D, r)) >= 0).sort(newest_);
  const approver = can('req:approve'), own = Number(actor.userId);
  return {
    head: { id: head.id, name: head.name, duty: head.duty || '', phone: head.phone || '' },
    mine: actor.employeeId === head.id,
    cards: Object.assign({ people: people.length, members: ms.length }, teamStats_(D, ids, uids, can, month)),
    members: [person(head, true)].concat(ms.map(e => person(e, false))),
    // waiting for approval: the head approves their ลูกทีม; a manager approves anyone but themself (the owner may)
    pending: teamReqs.filter(r => r.status === 'รออนุมัติ').reverse().map(r => Object.assign(teamReqOut_(D, r),
      { can_approve: approver ? Number(r.requester_user) !== own || actor.role === 'owner' : leadsRequisition_(D, actor, r) })),
    jobs: D.projects.filter(p => ids.indexOf(p.owner_id) >= 0 && OPEN_JOB_.indexOf(p.status) >= 0).map(p => jobOut_(D, p)).sort(byDue_),
    reqs: teamReqs.filter(r => r.status !== 'รออนุมัติ').slice(0, 10).map(r => teamReqOut_(D, r))
  };
}

/* ---------- ภาพรวมผู้บริหาร ---------- */
function execView_(D, can) {
  const month = monthOf_(D.today), prev = addMonths_(month, -1), year = month.slice(0, 4);
  const won = q => q.status === 'อนุมัติ', decided = q => monthOf_(q.decided_at || q.date);
  const waiting = D.quotes.filter(q => q.status === 'ส่งแล้ว');
  const since = Date.parse(D.today) - 90 * DAY_MS_;
  const answered = D.quotes.filter(q => (q.status === 'อนุมัติ' || q.status === 'ยกเลิก') && q.sent_at && Date.parse(q.decided_at || q.sent_at) >= since);
  const leadsMonth = D.leads.filter(l => monthOf_(l.created_at) === month);
  const open = D.projects.filter(p => OPEN_JOB_.indexOf(p.status) >= 0), late = open.filter(p => isOverdue_(D, p));
  const cards = {
    sales_month: sumNet_(D.quotes.filter(q => won(q) && decided(q) === month)), sales_prev: sumNet_(D.quotes.filter(q => won(q) && decided(q) === prev)),
    won_month: D.quotes.filter(q => won(q) && decided(q) === month).length,
    quotes_waiting: waiting.length, quotes_waiting_value: sumNet_(waiting),
    win_rate: answered.length ? Math.round(answered.filter(won).length / answered.length * 100) : null, answered_90: answered.length,
    leads_month: leadsMonth.length, leads_converted: leadsMonth.filter(l => l.status === 'เป็นโครงการ').length, leads_new: D.leads.filter(l => l.status === 'ใหม่').length,
    jobs_open: open.length, jobs_installing: open.filter(p => p.status === 'กำลังติดตั้ง').length, jobs_waiting: open.filter(p => p.status === 'รอติดตั้ง').length, jobs_overdue: late.length,
    req_pending: D.reqs.filter(r => r.status === 'รออนุมัติ').length, req_to_issue: D.reqs.filter(r => r.status === 'อนุมัติ').length,
    low_stock: (D.products || []).filter(p => p.status !== 'ปกติ').length
  };
  if (can('cost:view')) {
    cards.stock_value = r2_((D.products || []).reduce((a, p) => a + (Number(p.stock_value) || 0), 0));
    cards.issued_cost_month = r2_((D.issues || []).filter(m => monthOf_(m.date) === month).reduce((a, m) => a + (Number(m.qty) || 0) * (Number(m.cost_ref) || 0), 0));
  }
  const months = [5, 4, 3, 2, 1, 0].map(n => addMonths_(month, -n));
  const out = {
    month: month, today: D.today, cards: cards,
    sales_6m: months.map(m => { const w = D.quotes.filter(q => won(q) && decided(q) === m); return { month: m, won: sumNet_(w), count: w.length }; }),
    pipeline: PIPELINE_.map(s => ({ status: s, count: D.projects.filter(p => p.status === s).length })),
    overdue: late.map(p => jobOut_(D, p)).sort((a, b) => b.days_late - a.days_late).slice(0, 8)
  };
  const active = D.emps.filter(e => e.status !== 'พ้นสภาพ'), heads = active.filter(e => e.level === 'หัวหน้า'), headIds = heads.map(e => e.id);
  const bosses = D.users.filter(u => u.role === 'owner' || u.role === 'admin').map(u => u.employee_id).filter(Boolean);
  const row = (head, people) => {
    const ids = people.map(e => e.id);
    return Object.assign({ head: head ? { id: head.id, name: head.name, duty: head.duty || '' } : null, size: people.length, names: people.map(e => e.name) },
      teamStats_(D, ids, D.users.filter(u => ids.indexOf(u.employee_id) >= 0).map(u => u.id), can, month));
  };
  out.teams = heads.map(h => row(h, [h].concat(members_(D, h.id))));
  const loose = active.filter(e => e.level !== 'หัวหน้า' && headIds.indexOf(e.lead_id) < 0 && bosses.indexOf(e.id) < 0);
  if (loose.length) out.teams.push(row(null, loose));
  if (can('price:view')) {
    const byCustomer = {};
    D.quotes.filter(q => won(q) && decided(q).slice(0, 4) === year).forEach(q => {
      const k = q.customer_id || q.customer_name, c = byCustomer[k] || (byCustomer[k] = { id: q.customer_id || '', name: q.customer_name, value: 0, count: 0 });
      c.value = r2_(c.value + (Number(q.net) || 0)); c.count++;
    });
    out.top_customers = Object.keys(byCustomer).map(k => byCustomer[k]).sort((a, b) => b.value - a.value).slice(0, 5);
    out.big_waiting = waiting.map(teamQuoteOut_).sort((a, b) => b.net - a.net).slice(0, 5);
  }
  return out;
}
