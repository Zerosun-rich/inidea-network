// หน้าแรก: what needs attention now — what is running low, requisitions waiting, quotations waiting for the customer.
import { h, icon, kpi, card, badge, btn, empty, pageHead, qty, baht, ago, dateTh, today, SERVICE } from '../ui.js';
import { createDialog as newQuote } from './quotes.js';

export async function view(ctx) {
  ctx.title('หน้าแรก');
  const d = await ctx.api('GET', '/api/admin/dashboard');
  ctx.state.dash = d; ctx.state.countsAt = Date.now();
  const c = d.cards, can = ctx.can, me = ctx.state.me;
  const approver = can('req:approve'), issuer = can('req:issue');

  const k = [];
  k.push(kpi({ label: 'สินค้าใกล้หมด', value: c.low_stock, sub: c.low_stock ? 'ถึงจุดสั่งซื้อหรือติดลบ' : 'สต็อกปกติทั้งหมด', ic: 'triangle-alert', href: '#/stock', tone: c.low_stock ? 'warn' : '' }));
  if (approver || can('req:create')) k.push(kpi({ label: approver ? 'ใบเบิกรออนุมัติ' : 'ใบเบิกของฉันรออนุมัติ', value: c.req_pending, ic: 'clipboard-list', href: '#/reqs', tone: c.req_pending ? 'warn' : '' }));
  if (c.team_pending != null) k.push(kpi({ label: 'ลูกทีมรอคุณอนุมัติ', value: c.team_pending, ic: 'users-round', href: '#/myteam', tone: c.team_pending ? 'warn' : '' }));
  if (issuer || can('req:create')) k.push(kpi({ label: issuer ? 'อนุมัติแล้ว รอจ่ายของ' : 'อนุมัติแล้ว รอรับของ', value: c.req_to_issue, ic: 'package-minus', href: '#/reqs', tone: c.req_to_issue ? 'info' : '' }));
  if (can('quotes:view')) k.push(kpi({ label: 'ใบเสนอราคารอลูกค้าตอบ', value: c.quotes_waiting, sub: c.quotes_waiting ? 'รวม ' + baht(c.quotes_waiting_value) : 'ไม่มีที่ค้าง', ic: 'receipt', href: '#/quotes', tone: c.quotes_waiting ? 'info' : '' }));
  if (can('leads:view')) k.push(kpi({ label: 'คำขอสำรวจใหม่', value: c.leads_new, ic: 'inbox', href: '#/leads', tone: c.leads_new ? 'info' : '' }));
  if (c.warranty_soon || c.claims) k.push(kpi({ label: 'ประกันใกล้หมด (30 วัน)', value: c.warranty_soon || 0, sub: c.claims ? 'ส่งเคลมอยู่ ' + c.claims + ' เครื่อง' : 'อุปกรณ์ที่ติดตั้งให้ลูกค้า', ic: 'shield-check', href: c.warranty_soon ? '#/installs/soon' : '#/installs/claim', tone: 'warn' }));
  k.push(kpi({ label: 'งานกำลังติดตั้ง', value: c.projects_active, sub: 'รอติดตั้ง + กำลังติดตั้ง', ic: 'folder-kanban', href: can('crm:view') ? '#/projects' : null }));
  if (can('cost:view')) k.push(kpi({ label: 'มูลค่าสต็อก (ทุน)', value: baht(c.stock_value), ic: 'warehouse', href: '#/stock' }));

  const actions = [];
  if (can('req:create')) actions.push(btn('ขอเบิกของ', { ic: 'plus', href: '#/reqs/new' }));
  if (can('stock:receive')) actions.push(btn('รับของเข้า', { kind: 'outline', ic: 'package-plus', href: '#/receive' }));
  if (can('quotes:edit')) actions.push(btn('สร้างใบเสนอราคา', { kind: can('req:create') ? 'outline' : 'primary', ic: 'plus', onclick: () => newQuote(ctx) }));

  const low = card('อะไรใกล้หมด', d.low_stock.length ? h('div', { class: 'list' }, d.low_stock.map(p => h('a', { class: 'li', href: '#/stock/' + p.id },
    h('div', { class: 't' }, h('b', null, p.name), h('small', null, 'เหลือ ' + qty(p.balance) + ' ' + p.unit + ' · จุดสั่งซื้อ ' + qty(p.reorder_point) + (p.reserved ? ' · จองแล้ว ' + qty(p.reserved) : ''))),
    badge(p.status)))) : empty('circle-check', 'สต็อกปกติ', 'ยังไม่มีสินค้าถึงจุดสั่งซื้อ'), { action: btn('ดูทั้งหมด', { kind: 'ghost', size: 'sm', href: '#/stock' }) });

  const reqList = (rows, none) => rows.length ? h('div', { class: 'list' }, rows.map(r => h('a', { class: 'li', href: '#/reqs/' + r.id },
    h('div', { class: 't' }, h('b', null, r.id + ' · ' + r.project_name), h('small', null, (r.requester_name || r.requester_username || '') + ' · ' + r.line_count + ' รายการ · ' + r.location_name + ' · ' + ago(r.created_at))),
    badge(r.status)))) : empty('circle-check', none);
  const panels = [low];
  if (d.team_pending && d.team_pending.length) panels.push(card('ใบเบิกของลูกทีมรออนุมัติ', reqList(d.team_pending, ''), { action: btn('ทีมของฉัน', { kind: 'ghost', size: 'sm', href: '#/myteam' }) }));
  if (approver) panels.push(card('ใบเบิกรออนุมัติ', reqList(d.req_pending, 'ไม่มีใบเบิกรออนุมัติ'), { action: btn('ทั้งหมด', { kind: 'ghost', size: 'sm', href: '#/reqs' }) }));
  if (issuer) panels.push(card('อนุมัติแล้ว รอจ่ายของ', reqList(d.req_to_issue, 'ไม่มีใบเบิกรอจ่าย'), { action: btn('ทั้งหมด', { kind: 'ghost', size: 'sm', href: '#/reqs' }) }));
  if (!approver && !issuer && can('req:create')) panels.push(card('ใบเบิกของฉัน', reqList([...d.req_pending, ...d.req_to_issue], 'ยังไม่มีใบเบิกที่ค้าง'), { action: btn('ขอเบิกของ', { kind: 'ghost', size: 'sm', ic: 'plus', href: '#/reqs/new' }) }));
  if (can('quotes:view')) panels.push(card('ใบเสนอราคารอลูกค้าตอบ', d.quotes_waiting.length ? h('div', { class: 'list' }, d.quotes_waiting.map(q => h('a', { class: 'li', href: '#/quotes/' + q.id },
    h('div', { class: 't' }, h('b', null, q.id + ' · ' + q.customer_name), h('small', null, (q.project_name ? q.project_name + ' · ' : '') + 'ส่งเมื่อ ' + (q.days ? q.days + ' วันที่แล้ว' : 'วันนี้') + (q.valid_until && q.valid_until < today() ? ' · เกินวันยืนราคา' : ''))),
    h('b', { class: 'mono nowrap' }, baht(q.net))))) : empty('circle-check', 'ไม่มีใบเสนอราคาค้าง'), { action: btn('ทั้งหมด', { kind: 'ghost', size: 'sm', href: '#/quotes' }) }));
  if (can('leads:view')) panels.push(card('คำขอสำรวจใหม่', d.leads_new.length ? h('div', { class: 'list' }, d.leads_new.map(l => h('a', { class: 'li', href: '#/leads' },
    h('div', { class: 't' }, h('b', null, l.name + ' · ' + l.area), h('small', null, l.services.map(s => SERVICE[s]).join(' + ') + ' · ' + ago(l.created_at) + (l.preferred_date ? ' · สะดวก ' + dateTh(l.preferred_date) : ''))),
    icon('chevron-right')))) : empty('inbox', 'ยังไม่มีคำขอใหม่'), { action: btn('ทั้งหมด', { kind: 'ghost', size: 'sm', href: '#/leads' }) }));

  const hour = new Date(Date.now() + 7 * 3600_000).getUTCHours();
  return h('div', null,
    pageHead((hour < 12 ? 'สวัสดีตอนเช้า' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น') + ', ' + (me.name || me.username).replace(/\s*\(ตัวอย่าง\)/, ''), dateTh(today()) + ' · สิ่งที่ต้องดูวันนี้', ...actions),
    h('div', { class: 'kpis' }, k),
    h('div', { class: 'grid two' }, panels));
}
