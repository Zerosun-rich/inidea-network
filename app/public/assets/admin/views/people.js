// People pages: ภาพรวมผู้บริหาร (owner / manager), ทีมของฉัน (a หัวหน้า — an executive opens any team from the overview)
// and งานของฉัน (everyone). Money appears only when the server sent it (price:view / cost:view). Charts are plain HTML:
// marks in --primary, every value in text inks, hover + keyboard focus show the value, a table view under each chart.
import { h, icon, kpi, card, badge, btn, empty, pageHead, table, baht, dateTh, ago, busy, toast, confirmBox, SERVICE, ROLE, quoteBadge } from '../ui.js';

const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const monthTh = (ym, year = true) => MON[Number(ym.slice(5, 7)) - 1] + (year ? ' ' + String(Number(ym.slice(0, 4)) + 543).slice(2) : '');
const MONTH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const monthLong = ym => MONTH_FULL[Number(ym.slice(5, 7)) - 1] + ' ' + (Number(ym.slice(0, 4)) + 543);
/** 0 / 950 / 9,500 / 12K / 1.2M — one style per axis */
const compact = n => n >= 1e6 ? +(n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n.toLocaleString('th-TH');
function niceMax(v) {
  if (!(v > 0)) return 4;
  const raw = v / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= raw);
  return step * 4;
}
const tel = phone => phone ? h('a', { href: 'tel:' + String(phone).replace(/[^\d+]/g, ''), class: 'nowrap' }, phone) : null;
const lateBadge = j => j.overdue ? badge('เกิน ' + j.days_late + ' วัน', 'err') : j.due_date ? h('span', { class: 'muted nowrap' }, 'ส่ง ' + dateTh(j.due_date)) : null;

/* ---------- charts ---------- */
/** Columns over time (one series): value on the latest and the highest cap, tooltip on hover / focus, table under it. */
function columns(rows, { label, value, money = true, sub }) {
  const max = niceMax(Math.max(...rows.map(value))), fmt = money ? baht : n => n.toLocaleString('th-TH');
  const last = rows.length - 1, top = rows.reduce((b, r, i) => value(r) > value(rows[b]) ? i : b, 0);
  const tip = h('div', { class: 'cc-tip', hidden: true, role: 'presentation' });
  const show = (col, r) => {
    tip.replaceChildren(h('b', null, fmt(value(r))), h('span', null, label(r) + (sub ? ' · ' + sub(r) : '')));
    tip.hidden = false;
    tip.style.left = (col.offsetLeft + col.offsetWidth / 2 + plot.offsetLeft) + 'px';
    tip.style.top = Math.max(0, plot.offsetTop + col.querySelector('.cc-bar').offsetTop - 8) + 'px';
  };
  const hide = () => { tip.hidden = true; };
  const plot = h('div', { class: 'cc-plot' },
    h('div', { class: 'cc-grid', 'aria-hidden': 'true' }, [0, 1, 2, 3, 4].map(i => h('div', { style: { bottom: (i * 25) + '%' } }, h('span', null, compact(max * i / 4))))),
    h('div', { class: 'cc-bars', role: 'list' }, rows.map((r, i) => {
      const v = value(r), pct = Math.max(0, Math.min(100, v / max * 100));
      const col = h('div', { class: 'cc-col', role: 'listitem', tabindex: '0', 'aria-label': label(r) + ': ' + fmt(v) + (sub ? ' (' + sub(r) + ')' : '') },
        (i === last || i === top) && v > 0 ? h('div', { class: 'cc-cap' }, compact(v)) : null,
        h('div', { class: 'cc-bar', style: { height: pct + '%' } }));
      col.addEventListener('pointerenter', () => show(col, r)); col.addEventListener('focus', () => show(col, r));
      col.addEventListener('pointerleave', hide); col.addEventListener('blur', hide);
      return col;
    })));
  return h('div', { class: 'cc' }, plot, h('div', { class: 'cc-x', 'aria-hidden': 'true' }, rows.map(r => h('span', null, label(r).split(' ')[0]))), tip,
    h('details', { class: 'cc-table' }, h('summary', null, 'ดูเป็นตาราง'),
      table([{ title: 'เดือน', get: r => label(r) }, { title: 'ยอด', cls: 'r', get: r => fmt(value(r)) }, ...(sub ? [{ title: 'รายละเอียด', cls: 'r', get: r => sub(r) }] : [])], rows)));
}
/** Horizontal bars for an ordered list (the project pipeline): one color, the count at each bar's end. */
const hbars = (rows, max = Math.max(1, ...rows.map(r => r.value))) => h('div', { class: 'hbars', role: 'list' }, rows.map(r =>
  h(r.href ? 'a' : 'div', { class: 'hb', role: 'listitem', href: r.href, 'aria-label': r.label + ' ' + r.value },
    h('span', { class: 'hb-l' }, r.label), h('div', { class: 'hb-t' }, h('div', { class: 'hb-b', style: { width: (r.value / max * 100) + '%' } })), h('b', { class: 'hb-v' }, r.value))));

/* ---------- list rows ---------- */
const jobRow = (ctx, j, withOwner) => h(ctx.can('crm:view') ? 'a' : 'div', { class: 'li', href: ctx.can('crm:view') ? '#/projects/' + j.id : null },
  h('div', { class: 't' }, h('b', null, j.id + ' · ' + j.name), h('small', null, [j.customer_name, withOwner && j.owner_name ? 'ผู้ดูแล ' + j.owner_name : ''].filter(Boolean).join(' · '))),
  h('div', { class: 'end' }, lateBadge(j), badge(j.status)));
const reqRow = (r, { who = true } = {}) => h('a', { class: 'li', href: '#/reqs/' + r.id },
  h('div', { class: 't' }, h('b', null, r.id + ' · ' + r.project_name), h('small', null, [who ? r.requester_name : '', r.line_count + ' รายการ', ago(r.created_at), r.status === 'ไม่อนุมัติ' && r.reason ? 'เหตุผล: ' + r.reason : ''].filter(Boolean).join(' · '))),
  badge(r.status));

/* ---------- ภาพรวมผู้บริหาร ---------- */
export async function exec(ctx) {
  ctx.title('ภาพรวมผู้บริหาร');
  const d = await ctx.api('GET', '/api/admin/exec'), c = d.cards;
  const delta = c.sales_prev > 0 ? Math.round((c.sales_month - c.sales_prev) / c.sales_prev * 100) : null;
  const k = [
    kpi({ label: 'ยอดขายเดือนนี้', value: baht(c.sales_month), ic: 'trending-up', href: '#/quotes',
      sub: delta == null ? (c.won_month ? 'ลูกค้าอนุมัติ ' + c.won_month + ' ใบ' : 'ยังไม่มีใบที่ลูกค้าอนุมัติ') : (delta >= 0 ? '▲ ' : '▼ ') + Math.abs(delta) + '% จากเดือนก่อน (' + baht(c.sales_prev) + ')' }),
    kpi({ label: 'รอลูกค้าตอบ', value: c.quotes_waiting, sub: c.quotes_waiting ? 'รวม ' + baht(c.quotes_waiting_value) : 'ไม่มีใบค้าง', ic: 'receipt', href: '#/quotes', tone: c.quotes_waiting ? 'info' : '' }),
    kpi({ label: 'อัตราปิดการขาย 90 วัน', value: c.win_rate == null ? '—' : c.win_rate + '%', ic: 'target', sub: c.answered_90 ? 'จากใบที่ลูกค้าตอบแล้ว ' + c.answered_90 + ' ใบ' : 'ยังไม่มีใบที่ลูกค้าตอบ' }),
    kpi({ label: 'คำขอสำรวจเดือนนี้', value: c.leads_month, ic: 'inbox', href: '#/leads', tone: c.leads_new ? 'info' : '',
      sub: 'เป็นโครงการแล้ว ' + c.leads_converted + (c.leads_new ? ' · ยังไม่ได้ติดต่อ ' + c.leads_new : '') }),
    kpi({ label: 'งานที่ยังไม่ปิด', value: c.jobs_open, sub: 'กำลังติดตั้ง ' + c.jobs_installing + ' · รอติดตั้ง ' + c.jobs_waiting, ic: 'folder-kanban', href: '#/projects' }),
    kpi({ label: 'งานเกินกำหนดส่ง', value: c.jobs_overdue, sub: c.jobs_overdue ? 'ดูรายการด้านล่าง' : 'ทุกงานยังอยู่ในกำหนด', ic: 'triangle-alert', tone: c.jobs_overdue ? 'err' : '' }),
    c.stock_value != null ? kpi({ label: 'มูลค่าสต็อก (ทุน)', value: baht(c.stock_value), sub: c.low_stock ? 'ใกล้หมด ' + c.low_stock + ' รายการ' : 'สต็อกปกติทั้งหมด', ic: 'warehouse', href: '#/stock' }) : null,
    c.issued_cost_month != null ? kpi({ label: 'เบิกวัสดุเดือนนี้ (ทุน)', value: baht(c.issued_cost_month), sub: 'ใบเบิกรออนุมัติ ' + c.req_pending + ' · รอจ่าย ' + c.req_to_issue, ic: 'package-minus', href: '#/reqs' }) : null
  ];
  const sales = card('ยอดขาย 6 เดือนล่าสุด', d.sales_6m.some(m => m.won > 0)
    ? columns(d.sales_6m, { label: m => monthTh(m.month), value: m => m.won, sub: m => m.count ? 'ลูกค้าอนุมัติ ' + m.count + ' ใบ' : 'ไม่มีใบอนุมัติ' })
    : empty('chart-column', 'ยังไม่มียอดขาย', 'ยอดขาย = ใบเสนอราคาที่ลูกค้าอนุมัติ นับตามเดือนที่ลูกค้าตอบ'), { sub: 'ใบเสนอราคาที่ลูกค้าอนุมัติ (ยอดสุทธิรวม VAT) นับตามเดือนที่ลูกค้าตอบ' });
  const pipe = card('โครงการตามขั้นตอน', hbars(d.pipeline.map(p => ({ label: p.status, value: p.count, href: '#/projects' }))), { sub: 'ไม่นับโครงการที่ยกเลิก' });

  const hasLeads = d.teams.some(t => t.leads_open != null), hasSales = d.teams.some(t => t.sales_month != null);
  const teams = card('ทีมงาน', d.teams.length ? table([
    { title: 'ทีม', get: t => h('div', null, h('b', null, t.head ? 'ทีม' + t.head.name : 'ยังไม่อยู่ในทีม'),
      h('div', { class: 'muted', style: { fontSize: '13px' } }, t.head ? (t.head.duty ? t.head.duty + ' · ' : '') + t.size + ' คน' : t.names.join(', '))) },
    { title: 'งานที่ยังไม่ปิด', cls: 'r', get: t => t.jobs_open },
    { title: 'เกินกำหนด', cls: 'r', get: t => t.jobs_overdue ? badge(String(t.jobs_overdue), 'err') : '0' },
    { title: 'ใบเบิกรออนุมัติ', cls: 'r', get: t => t.reqs_pending },
    ...(hasLeads ? [{ title: 'คำขอที่ถืออยู่', cls: 'r', get: t => t.leads_open }] : []),
    ...(hasSales ? [{ title: 'ยอดขายเดือนนี้', cls: 'r', get: t => baht(t.sales_month) }] : [])
  ], d.teams, { onRow: t => ctx.go(t.head ? '#/team/' + t.head.id : '#/team') })
    : empty('users-round', 'ยังไม่ได้จัดทีม', 'ตั้งหัวหน้าและลูกน้องได้ที่ ทีมงาน & บัญชี → แก้ไขพนักงาน'),
  { sub: 'กดที่ทีมเพื่อดูงานของแต่ละคน', action: btn('จัดทีม', { kind: 'ghost', size: 'sm', ic: 'users', href: '#/team' }) });

  const late = card('งานเกินกำหนดส่ง', d.overdue.length ? h('div', { class: 'list wrap' }, d.overdue.map(j => jobRow(ctx, j, true))) : empty('circle-check', 'ไม่มีงานเกินกำหนด'));
  const panels = [late];
  if (d.top_customers) panels.push(card('ลูกค้ายอดสูงสุดปีนี้', d.top_customers.length ? h('div', { class: 'list wrap' }, d.top_customers.map((x, i) => h('div', { class: 'li' },
    h('span', { class: 'rank' }, i + 1), h('div', { class: 't' }, h('b', null, x.name), h('small', null, 'อนุมัติ ' + x.count + ' ใบ')), h('b', { class: 'mono nowrap' }, baht(x.value)))))
    : empty('building-2', 'ปีนี้ยังไม่มีใบที่ลูกค้าอนุมัติ')));
  if (d.big_waiting) panels.push(card('รอลูกค้าตอบ มูลค่าสูงสุด', d.big_waiting.length ? h('div', { class: 'list wrap' }, d.big_waiting.map(q => h('a', { class: 'li', href: '#/quotes/' + q.id },
    h('div', { class: 't' }, h('b', null, q.id + ' · ' + q.customer_name), h('small', null, (q.project_name ? q.project_name + ' · ' : '') + 'ส่งเมื่อ ' + (q.days ? q.days + ' วันที่แล้ว' : 'วันนี้'))),
    h('b', { class: 'mono nowrap' }, baht(q.net))))) : empty('circle-check', 'ไม่มีใบเสนอราคาค้าง')));

  return h('div', null,
    pageHead('ภาพรวมผู้บริหาร', 'เดือน' + monthLong(d.month) + ' · ตัวเลขจากระบบ ณ ' + dateTh(d.today)),
    h('div', { class: 'kpis' }, k),
    h('div', { class: 'stack' },
      h('div', { class: 'grid two' }, sales, pipe),
      teams,
      h('div', { class: 'grid ' + (panels.length > 2 ? 'three' : 'two') }, panels)));
}

/* ---------- ทีมของฉัน / ทีมของหัวหน้าคนหนึ่ง ---------- */
export async function team(ctx, id) {
  const d = await ctx.api('GET', '/api/admin/team' + (id ? '?lead=' + encodeURIComponent(id) : ''));
  const mine = d.mine, c = d.cards;
  ctx.title(mine ? 'ทีมของฉัน' : 'ทีม' + d.head.name);
  const reload = () => ctx.go(location.hash);
  const act = async (r, path, body, msg) => { await ctx.api('POST', `/api/admin/requisitions/${r.id}/${path}`, body); ctx.dirty(); toast(msg); reload(); };
  const canApprove = d.pending.filter(r => r.can_approve);
  // on my own team page "รอคุณอนุมัติ" holds only what I can approve; my own requests wait for a manager and sit with the rest
  const waiting = mine ? canApprove : d.pending;
  const recentReqs = (mine ? [...d.pending.filter(r => !r.can_approve), ...d.reqs] : d.reqs).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const k = [
    kpi({ label: 'คนในทีม', value: c.people, sub: 'หัวหน้า 1 · ลูกทีม ' + c.members + ' คน', ic: 'users-round' }),
    kpi({ label: 'งานที่ยังไม่ปิด', value: c.jobs_open, sub: c.jobs_overdue ? 'เกินกำหนด ' + c.jobs_overdue + ' งาน' : 'ไม่มีงานเกินกำหนด', ic: 'folder-kanban', tone: c.jobs_overdue ? 'err' : '' }),
    kpi({ label: mine ? 'รอคุณอนุมัติ' : 'ใบเบิกรออนุมัติ', value: mine ? canApprove.length : d.pending.length, sub: 'ใบเบิกของทีมที่ยังค้าง ' + c.reqs_open + ' ใบ', ic: 'clipboard-list', tone: canApprove.length ? 'warn' : '' }),
    c.leads_open != null ? kpi({ label: 'คำขอสำรวจที่ทีมถืออยู่', value: c.leads_open, ic: 'inbox', href: '#/leads' }) : null,
    c.sales_month != null ? kpi({ label: 'ยอดขายทีมเดือนนี้', value: baht(c.sales_month), sub: 'รอลูกค้าตอบ ' + c.quotes_waiting + ' ใบ', ic: 'trending-up' }) : null
  ];
  const pending = card(mine ? 'รอคุณอนุมัติ' : 'ใบเบิกรออนุมัติ', waiting.length ? h('div', { class: 'list wrap' }, waiting.map(r => {
    if (!r.can_approve) return reqRow(r);
    const ok = btn('อนุมัติ', { kind: 'ok', size: 'sm', ic: 'check', onclick: e => { e.preventDefault(); busy(ok, () => act(r, 'approve', {}, 'อนุมัติ ' + r.id + ' แล้ว — คลังจะจ่ายของต่อ')); } });
    const no = btn('', { kind: 'ghost', size: 'sm', ic: 'x', title: 'ไม่อนุมัติ', onclick: async e => {
      e.preventDefault();
      const reason = await confirmBox('ไม่อนุมัติ ' + r.id, 'บอกเหตุผลให้ ' + r.requester_name + ' ทราบ', { ok: 'ไม่อนุมัติ', kind: 'danger', input: 'เหตุผล เช่น ใช้ของในรถช่างก่อน' });
      if (reason) await busy(null, () => act(r, 'reject', { reason }, 'บันทึกว่าไม่อนุมัติแล้ว'));
    } });
    return h('div', { class: 'li approve' }, h('a', { class: 't', href: '#/reqs/' + r.id }, h('b', null, r.id + ' · ' + r.project_name),
      h('small', null, r.requester_name + ' · ' + r.line_count + ' รายการ · ' + ago(r.created_at) + (r.need_date ? ' · ใช้ ' + dateTh(r.need_date) : ''))), h('div', { class: 'end' }, no, ok));
  })) : empty('circle-check', mine ? 'ไม่มีใบเบิกรอคุณอนุมัติ' : 'ไม่มีใบเบิกรออนุมัติ'));

  const hasLeads = c.leads_open != null, hasSales = c.sales_month != null;
  const people = card('คนในทีม', table([
    { title: 'ชื่อ', get: p => h('div', null, h('div', { class: 'row', style: { gap: '6px' } }, h('b', null, p.name), p.head ? badge('หัวหน้า', 'info') : null),
      h('div', { class: 'muted', style: { fontSize: '13px' } }, [p.duty, p.username ? ROLE[p.role] : 'ยังไม่มีบัญชีเข้าระบบ'].filter(Boolean).join(' · '))) },
    { title: 'โทร', get: p => tel(p.phone) },
    { title: 'งานที่ยังไม่ปิด', cls: 'r', get: p => p.jobs_open },
    { title: 'เกินกำหนด', cls: 'r', get: p => p.jobs_overdue ? badge(String(p.jobs_overdue), 'err') : '0' },
    { title: 'ใบเบิกค้าง', cls: 'r', get: p => p.reqs_open },
    ...(hasLeads ? [{ title: 'คำขอที่ถือ', cls: 'r', get: p => p.leads_open }] : []),
    ...(hasSales ? [{ title: 'ยอดขายเดือนนี้', cls: 'r', get: p => baht(p.sales_month) }] : []),
    { title: 'เข้าใช้ล่าสุด', get: p => p.username ? (p.last_login ? ago(p.last_login) : 'ยังไม่เคย') : '—' }
  ], d.members), { sub: c.members ? null : 'ยังไม่มีลูกทีม — เจ้าของระบบตั้งได้ที่ ทีมงาน & บัญชี → แก้ไขพนักงาน → ระดับ "ลูกน้อง" แล้วเลือกหัวหน้า' });
  const jobs = card('งานของทีม', d.jobs.length ? h('div', { class: 'list wrap' }, d.jobs.map(j => jobRow(ctx, j, true))) : empty('folder-kanban', 'ยังไม่มีงานที่ทีมดูแล', 'งานจะขึ้นเมื่อโครงการระบุ "ผู้ดูแล" เป็นคนในทีม'),
    { sub: 'เรียงตามกำหนดส่ง' });
  const recent = card('ใบเบิกล่าสุดของทีม', recentReqs.length ? h('div', { class: 'list wrap' }, recentReqs.map(r => reqRow(r))) : empty('clipboard-list', 'ยังไม่มีใบเบิก'));
  return h('div', null,
    mine ? null : h('a', { class: 'back', href: '#/exec' }, icon('chevron-left'), 'ภาพรวมผู้บริหาร'),
    pageHead(mine ? 'ทีมของฉัน' : 'ทีม' + d.head.name, [d.head.duty, 'หัวหน้า ' + d.head.name, 'ลูกทีม ' + c.members + ' คน'].filter(Boolean).join(' · '),
      ctx.can('req:create') && mine ? btn('ขอเบิกของ', { kind: 'outline', ic: 'plus', href: '#/reqs/new' }) : null),
    h('div', { class: 'kpis' }, k),
    h('div', { class: 'stack' }, h('div', { class: 'grid two' }, pending, jobs), people, recent));
}

/* ---------- งานของฉัน ---------- */
export async function mine(ctx) {
  ctx.title('งานของฉัน');
  const d = await ctx.api('GET', '/api/admin/my'), e = d.employee, c = d.cards, me = ctx.state.me;
  const who = e ? [e.duty, e.level === 'หัวหน้า' ? 'หัวหน้าทีม · ลูกทีม ' + e.team_size + ' คน' : e.lead ? 'หัวหน้า: ' + e.lead.name : 'ยังไม่ได้อยู่ในทีมของหัวหน้าคนใด'].filter(Boolean).join(' · ')
    : 'บัญชีนี้ยังไม่ได้ผูกกับรายชื่อพนักงาน';
  const k = [
    kpi({ label: 'งานที่รับผิดชอบ', value: c.jobs_open, sub: c.jobs_overdue ? 'เกินกำหนด ' + c.jobs_overdue + ' งาน' : 'ไม่มีงานเกินกำหนด', ic: 'folder-kanban', tone: c.jobs_overdue ? 'err' : '' }),
    kpi({ label: 'ใบเบิกที่ยังค้าง', value: c.reqs_open, sub: c.reqs_pending ? 'รออนุมัติ ' + c.reqs_pending + ' ใบ' : 'ไม่มีใบรออนุมัติ', ic: 'clipboard-list', href: '#/reqs', tone: c.reqs_pending ? 'warn' : '' }),
    c.leads_open != null ? kpi({ label: 'คำขอสำรวจที่ได้รับมอบหมาย', value: c.leads_open, ic: 'inbox', href: '#/leads', tone: c.leads_open ? 'info' : '' }) : null,
    c.quotes_waiting != null ? kpi({ label: 'ใบเสนอราคารอลูกค้าตอบ', value: c.quotes_waiting, ic: 'receipt', href: '#/quotes' }) : null,
    c.sales_month != null ? kpi({ label: 'ยอดขายของฉันเดือนนี้', value: baht(c.sales_month), ic: 'trending-up' }) : null
  ];
  const panels = [];
  if (!e) panels.push(h('p', { class: 'note-box' }, 'ให้เจ้าของระบบผูกบัญชีนี้กับชื่อพนักงานที่ ทีมงาน & บัญชี → บัญชีผู้ใช้ → ผูกกับพนักงาน แล้วงานที่คุณดูแลจะขึ้นที่หน้านี้'));
  panels.push(card('งานที่รับผิดชอบ', d.jobs.length ? h('div', { class: 'list wrap' }, d.jobs.map(j => jobRow(ctx, j, false))) : empty('folder-kanban', 'ยังไม่มีงานที่ดูแล', 'งานจะขึ้นเมื่อโครงการระบุคุณเป็น "ผู้ดูแล"'), { sub: 'เรียงตามกำหนดส่ง' }));
  panels.push(card('ใบเบิกของฉัน', d.reqs.length ? h('div', { class: 'list wrap' }, d.reqs.map(r => reqRow(r, { who: false }))) : empty('clipboard-list', 'ยังไม่มีใบเบิก'),
    { action: ctx.can('req:create') ? btn('ขอเบิกของ', { kind: 'ghost', size: 'sm', ic: 'plus', href: '#/reqs/new' }) : null }));
  if (d.leads) panels.push(card('คำขอสำรวจที่ได้รับมอบหมาย', d.leads.length ? h('div', { class: 'list wrap' }, d.leads.map(l => h('a', { class: 'li', href: '#/leads' },
    h('div', { class: 't' }, h('b', null, l.name + ' · ' + l.area), h('small', null, l.services.map(s => SERVICE[s] || s).join(' + ') + ' · ' + ago(l.created_at) + (l.preferred_date ? ' · สะดวก ' + dateTh(l.preferred_date) : ''))),
    badge(l.status)))) : empty('inbox', 'ไม่มีคำขอที่ค้าง')));
  if (d.quotes) panels.push(card('ใบเสนอราคาของฉัน', d.quotes.length ? h('div', { class: 'list wrap' }, d.quotes.map(q => h('a', { class: 'li', href: '#/quotes/' + q.id },
    h('div', { class: 't' }, h('b', null, q.id + ' · ' + q.customer_name), h('small', null, [q.project_name, q.status === 'ส่งแล้ว' ? 'ส่งเมื่อ ' + (q.days ? q.days + ' วันที่แล้ว' : 'วันนี้') : 'ยังไม่ได้ส่ง'].filter(Boolean).join(' · '))),
    h('div', { class: 'end' }, q.net != null ? h('b', { class: 'mono nowrap' }, baht(q.net)) : null, quoteBadge(q.status))))) : empty('receipt', 'ไม่มีใบเสนอราคาที่ค้าง')));
  if (e && e.lead) panels.push(card('หัวหน้าของฉัน', h('div', { class: 'who' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, e.lead.name.slice(0, 1)),
    h('div', { class: 't grow' }, h('b', null, e.lead.name), h('div', { class: 'muted', style: { fontSize: '13px' } }, e.lead.duty || 'หัวหน้าทีม')),
    e.lead.phone ? btn('โทร', { kind: 'outline', size: 'sm', ic: 'phone', href: 'tel:' + e.lead.phone.replace(/[^\d+]/g, '') }) : null),
    { sub: 'อนุมัติใบเบิกของคุณได้' }));
  return h('div', null,
    pageHead('งานของฉัน', (me.name || me.username).replace(/\s*\(ตัวอย่าง\)/, '') + (who ? ' · ' + who : ''),
      ctx.can('team:lead') ? btn('ทีมของฉัน', { kind: 'outline', ic: 'users-round', href: '#/myteam' }) : null),
    h('div', { class: 'kpis' }, k),
    h('div', { class: 'grid two' }, panels));
}
