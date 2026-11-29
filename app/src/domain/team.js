// Team structure (หัวหน้า / ลูกน้อง) and the people pages: ภาพรวมผู้บริหาร (owner / manager), ทีมของฉัน (a หัวหน้า, or an
// executive looking at one team) and งานของฉัน (everyone). Numbers are worked out in JS from whole tables, with the same
// shape as the sheet version (../gas/src/Team.gs) so both give the same answers. Money only with price:view / cost:view.
import { fail, round2, bkkDate } from '../util.js';
import { listProducts } from './stock.js';

const OPEN_JOB = ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง'];
const OPEN_LEAD = ['ใหม่', 'ติดต่อแล้ว', 'นัดสำรวจ'];
const OPEN_REQ = ['รออนุมัติ', 'อนุมัติ'];
const PIPELINE = ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง', 'ส่งมอบ'];
const BKK = 7 * 3600_000, DAY = 86400_000;
/** yyyy-mm of a Bangkok date (yyyy-mm-dd) or of a UTC timestamp (…T…Z) */
const monthOf = v => !v ? '' : String(v).includes('T') ? new Date(Date.parse(v) + BKK).toISOString().slice(0, 7) : String(v).slice(0, 7);
const addMonths = (ym, n) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const sumNet = list => round2(list.reduce((a, q) => a + (Number(q.net) || 0), 0));
const newest = (a, b) => String(b.created_at).localeCompare(String(a.created_at));

/** Everything the three pages read, as plain rows (small tables, one read each). */
export function load(db, { stock = false } = {}) {
  const D = {
    today: bkkDate(),
    emps: db.prepare('SELECT id, name, duty, phone, status, level, lead_id FROM employees ORDER BY id').all(),
    users: db.prepare('SELECT id, username, role, active, employee_id, last_login FROM users ORDER BY id').all(),
    projects: db.prepare(`SELECT p.id, p.name, p.status, p.owner_id, p.due_date, p.start_date, p.customer_id, c.name AS customer_name
      FROM projects p LEFT JOIN customers c ON c.id=p.customer_id ORDER BY p.id`).all(),
    reqs: db.prepare(`SELECT q.id, q.project_id, q.status, q.requester_id, q.requester_user, q.created_at, q.need_date, q.reason, p.name AS project_name,
      (SELECT COUNT(*) FROM requisition_lines x WHERE x.req_id=q.id) AS line_count FROM requisitions q LEFT JOIN projects p ON p.id=q.project_id`).all(),
    leads: db.prepare('SELECT id, name, area, services, status, assigned_to, created_at, preferred_date FROM leads').all().map(l => ({ ...l, services: JSON.parse(l.services) })),
    quotes: db.prepare('SELECT id, date, customer_id, customer_name, project_name, status, net, author_id, sent_at, decided_at, valid_until FROM quotes').all()
  };
  if (stock) {
    D.products = listProducts(db).map(p => ({ id: p.id, status: p.status, stock_value: p.stock_value }));
    D.issues = db.prepare("SELECT m.date, m.qty, p.cost_ref FROM movements m JOIN products p ON p.id=m.product_id WHERE m.type='เบิกออก'").all();
  }
  return D;
}

/* ---------- who is who ---------- */
const empName = (D, id) => (id && (D.emps.find(e => e.id === id) || {}).name) || '';
const userOf = (D, uid) => D.users.find(u => Number(u.id) === Number(uid)) || null;
const userOfEmp = (D, eid) => D.users.find(u => u.employee_id === eid) || null;
/** The employee who asked for a requisition (saved on it, or the account's employee). */
const reqOwner = (D, r) => r.requester_id || (userOf(D, r.requester_user) || {}).employee_id || null;
const members = (D, headId) => D.emps.filter(e => e.lead_id === headId && e.status === 'ใช้งาน');
const isOverdue = (D, p) => OPEN_JOB.includes(p.status) && !!p.due_date && p.due_date < D.today;

/* ---------- list items ---------- */
const jobOut = (D, p) => {
  const late = isOverdue(D, p);
  return { id: p.id, name: p.name, customer_name: p.customer_name || '', status: p.status, start_date: p.start_date || '', due_date: p.due_date || '',
    owner_id: p.owner_id || null, owner_name: empName(D, p.owner_id), overdue: late, days_late: late ? Math.round((Date.parse(D.today) - Date.parse(p.due_date)) / DAY) : 0 };
};
const byDue = (a, b) => (a.due_date || '9999-99').localeCompare(b.due_date || '9999-99') || String(a.id).localeCompare(String(b.id));
const reqOut = (D, r) => ({ id: r.id, project_id: r.project_id, project_name: r.project_name || r.project_id, status: r.status, created_at: r.created_at,
  need_date: r.need_date || '', line_count: Number(r.line_count) || 0, requester_name: empName(D, reqOwner(D, r)) || (userOf(D, r.requester_user) || {}).username || '', reason: r.reason || '' });
const leadOut = l => ({ id: l.id, name: l.name, area: l.area, services: l.services, status: l.status, created_at: l.created_at, preferred_date: l.preferred_date || '' });
const quoteOut = (D, q) => ({ id: q.id, customer_name: q.customer_name, project_name: q.project_name || '', status: q.status, net: Number(q.net) || 0,
  sent_at: q.sent_at || '', valid_until: q.valid_until || '', days: q.sent_at ? Math.max(0, Math.floor((Date.now() - Date.parse(q.sent_at)) / DAY)) : 0 });

/**
 * Workload of a group of people (one person, or a whole team): open jobs, late jobs, requisitions, survey requests,
 * quotations and — with price:view — what their approved quotations are worth this month.
 */
function stats(D, empIds, userIds, can, month) {
  const inE = id => !!id && empIds.includes(id);
  const reqMine = r => { const o = reqOwner(D, r); return o ? inE(o) : userIds.includes(Number(r.requester_user)); };
  const jobs = D.projects.filter(p => inE(p.owner_id) && OPEN_JOB.includes(p.status)), reqs = D.reqs.filter(reqMine);
  const o = { jobs_open: jobs.length, jobs_overdue: jobs.filter(p => isOverdue(D, p)).length,
    reqs_pending: reqs.filter(r => r.status === 'รออนุมัติ').length, reqs_open: reqs.filter(r => OPEN_REQ.includes(r.status)).length };
  if (can('leads:view')) o.leads_open = D.leads.filter(l => inE(l.assigned_to) && OPEN_LEAD.includes(l.status)).length;
  if (can('quotes:view')) {
    const q = D.quotes.filter(x => inE(x.author_id));
    o.quotes_waiting = q.filter(x => x.status === 'ส่งแล้ว').length;
    if (can('price:view')) o.sales_month = sumNet(q.filter(x => x.status === 'อนุมัติ' && monthOf(x.decided_at || x.date) === month));
  }
  return o;
}

/* ---------- งานของฉัน ---------- */
export function myWork(D, actor, can) {
  const month = monthOf(D.today), uid = Number(actor.userId);
  const e = actor.employeeId ? D.emps.find(x => x.id === actor.employeeId) || null : null;
  const lead = e && e.level === 'ลูกน้อง' && e.lead_id ? D.emps.find(x => x.id === e.lead_id) || null : null;
  const mine = D.reqs.filter(r => Number(r.requester_user) === uid || (e && r.requester_id === e.id)).sort(newest);
  const out = {
    employee: e ? { id: e.id, name: e.name, duty: e.duty || '', level: e.level || '', team_size: e.level === 'หัวหน้า' ? members(D, e.id).length : 0,
      lead: lead ? { id: lead.id, name: lead.name, duty: lead.duty || '', phone: lead.phone || '' } : null } : null,
    cards: stats(D, e ? [e.id] : [], [uid], can, month),
    jobs: e ? D.projects.filter(p => p.owner_id === e.id && OPEN_JOB.includes(p.status)).map(p => jobOut(D, p)).sort(byDue) : [],
    reqs: [...mine.filter(r => OPEN_REQ.includes(r.status)), ...mine.filter(r => !OPEN_REQ.includes(r.status)).slice(0, 5)].map(r => reqOut(D, r))
  };
  if (can('leads:view')) out.leads = e ? D.leads.filter(l => l.assigned_to === e.id && OPEN_LEAD.includes(l.status)).sort(newest).map(leadOut) : [];
  if (can('quotes:view')) out.quotes = e ? D.quotes.filter(q => q.author_id === e.id && (q.status === 'ร่าง' || q.status === 'ส่งแล้ว'))
    .sort((a, b) => String(b.date).localeCompare(String(a.date))).map(q => quoteOut(D, q)) : [];
  return out;
}

/* ---------- ทีมของฉัน: the head and their ลูกทีม ---------- */
/** May this actor approve / reject this requisition as the requester's หัวหน้า? */
export function leadsRequisition(D, actor, r) {
  if (!actor.isHead || !actor.employeeId) return false;
  const o = reqOwner(D, r);
  return !!o && o !== actor.employeeId && (D.emps.find(e => e.id === o) || {}).lead_id === actor.employeeId;
}
/** Requisition ids from this head's ลูกทีม (for the requisition list and the home page). */
export const teamRequisitions = (D, actor) => D.reqs.filter(r => leadsRequisition(D, actor, r));

export function teamView(D, headId, actor, can) {
  const head = D.emps.find(e => e.id === headId);
  if (!head || head.level !== 'หัวหน้า') fail('ไม่พบหัวหน้าทีมนี้', 404);
  const month = monthOf(D.today), ms = members(D, head.id), people = [head, ...ms];
  const ids = people.map(e => e.id), uids = D.users.filter(u => ids.includes(u.employee_id)).map(u => Number(u.id));
  const person = (e, isHead) => {
    const u = userOfEmp(D, e.id);
    return { id: e.id, name: e.name, duty: e.duty || '', phone: e.phone || '', head: isHead, username: u ? u.username : '', role: u ? u.role : '',
      last_login: u ? u.last_login || '' : '', ...stats(D, [e.id], u ? [Number(u.id)] : [], can, month) };
  };
  const teamReqs = D.reqs.filter(r => ids.includes(reqOwner(D, r))).sort(newest);
  const approver = can('req:approve'), own = Number(actor.userId);
  return {
    head: { id: head.id, name: head.name, duty: head.duty || '', phone: head.phone || '' },
    mine: actor.employeeId === head.id,
    cards: { people: people.length, members: ms.length, ...stats(D, ids, uids, can, month) },
    members: [person(head, true), ...ms.map(e => person(e, false))],
    // waiting for approval: the head approves their ลูกทีม; a manager approves anyone but themself (the owner may)
    pending: teamReqs.filter(r => r.status === 'รออนุมัติ').reverse().map(r => ({ ...reqOut(D, r),
      can_approve: approver ? Number(r.requester_user) !== own || actor.role === 'owner' : leadsRequisition(D, actor, r) })),
    jobs: D.projects.filter(p => ids.includes(p.owner_id) && OPEN_JOB.includes(p.status)).map(p => jobOut(D, p)).sort(byDue),
    reqs: teamReqs.filter(r => r.status !== 'รออนุมัติ').slice(0, 10).map(r => reqOut(D, r))
  };
}

/* ---------- ภาพรวมผู้บริหาร ---------- */
export function execView(D, can) {
  const month = monthOf(D.today), prev = addMonths(month, -1), year = month.slice(0, 4);
  const won = q => q.status === 'อนุมัติ', decided = q => monthOf(q.decided_at || q.date);
  const waiting = D.quotes.filter(q => q.status === 'ส่งแล้ว');
  const since = Date.parse(D.today) - 90 * DAY;
  // quotations the customer answered in the last 90 days (sent first; drafts that were dropped do not count)
  const answered = D.quotes.filter(q => (q.status === 'อนุมัติ' || q.status === 'ยกเลิก') && q.sent_at && Date.parse(q.decided_at || q.sent_at) >= since);
  const leadsMonth = D.leads.filter(l => monthOf(l.created_at) === month);
  const open = D.projects.filter(p => OPEN_JOB.includes(p.status)), late = open.filter(p => isOverdue(D, p));
  const cards = {
    sales_month: sumNet(D.quotes.filter(q => won(q) && decided(q) === month)), sales_prev: sumNet(D.quotes.filter(q => won(q) && decided(q) === prev)),
    won_month: D.quotes.filter(q => won(q) && decided(q) === month).length,
    quotes_waiting: waiting.length, quotes_waiting_value: sumNet(waiting),
    win_rate: answered.length ? Math.round(answered.filter(won).length / answered.length * 100) : null, answered_90: answered.length,
    leads_month: leadsMonth.length, leads_converted: leadsMonth.filter(l => l.status === 'เป็นโครงการ').length, leads_new: D.leads.filter(l => l.status === 'ใหม่').length,
    jobs_open: open.length, jobs_installing: open.filter(p => p.status === 'กำลังติดตั้ง').length, jobs_waiting: open.filter(p => p.status === 'รอติดตั้ง').length, jobs_overdue: late.length,
    req_pending: D.reqs.filter(r => r.status === 'รออนุมัติ').length, req_to_issue: D.reqs.filter(r => r.status === 'อนุมัติ').length,
    low_stock: (D.products || []).filter(p => p.status !== 'ปกติ').length
  };
  if (can('cost:view')) {
    cards.stock_value = round2((D.products || []).reduce((a, p) => a + (Number(p.stock_value) || 0), 0));
    cards.issued_cost_month = round2((D.issues || []).filter(m => monthOf(m.date) === month).reduce((a, m) => a + (Number(m.qty) || 0) * (Number(m.cost_ref) || 0), 0));
  }
  const months = [5, 4, 3, 2, 1, 0].map(n => addMonths(month, -n));
  const out = {
    month, today: D.today, cards,
    sales_6m: months.map(m => { const w = D.quotes.filter(q => won(q) && decided(q) === m); return { month: m, won: sumNet(w), count: w.length }; }),
    pipeline: PIPELINE.map(s => ({ status: s, count: D.projects.filter(p => p.status === s).length })),
    overdue: late.map(p => jobOut(D, p)).sort((a, b) => b.days_late - a.days_late).slice(0, 8)
  };
  // teams: every active หัวหน้า with their ลูกทีม; people without a team (owners / managers left out) at the end
  const active = D.emps.filter(e => e.status === 'ใช้งาน'), heads = active.filter(e => e.level === 'หัวหน้า'), headIds = heads.map(e => e.id);
  const bosses = D.users.filter(u => u.role === 'owner' || u.role === 'admin').map(u => u.employee_id).filter(Boolean);
  const row = (head, people) => {
    const ids = people.map(e => e.id);
    return { head: head ? { id: head.id, name: head.name, duty: head.duty || '' } : null, size: people.length, names: people.map(e => e.name),
      ...stats(D, ids, D.users.filter(u => ids.includes(u.employee_id)).map(u => Number(u.id)), can, month) };
  };
  out.teams = heads.map(h => row(h, [h, ...members(D, h.id)]));
  const loose = active.filter(e => e.level !== 'หัวหน้า' && !headIds.includes(e.lead_id) && !bosses.includes(e.id));
  if (loose.length) out.teams.push(row(null, loose));
  if (can('price:view')) {
    const byCustomer = {};
    D.quotes.filter(q => won(q) && decided(q).slice(0, 4) === year).forEach(q => {
      const k = q.customer_id || q.customer_name, c = byCustomer[k] || (byCustomer[k] = { id: q.customer_id || '', name: q.customer_name, value: 0, count: 0 });
      c.value = round2(c.value + (Number(q.net) || 0)); c.count++;
    });
    out.top_customers = Object.values(byCustomer).sort((a, b) => b.value - a.value).slice(0, 5);
    out.big_waiting = waiting.map(q => quoteOut(D, q)).sort((a, b) => b.net - a.net).slice(0, 5);
  }
  return out;
}
