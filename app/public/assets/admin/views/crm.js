// คำขอสำรวจ (จากหน้าเว็บ) · โครงการ · ลูกค้า
import { h, icon, btn, card, badge, quoteBadge, tabs, table, field, input, select, textarea, toast, sheet, busy, pageHead, empty, qty, money, dateTh, today, ago, SERVICE } from '../ui.js';
import { createDialog as newQuote } from './quotes.js';
import { projectCard as installsCard } from './installs.js';

const remember = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch { return null; } };

export async function leads(ctx) {
  ctx.title('คำขอสำรวจ');
  const [all, look] = await Promise.all([ctx.api('GET', '/api/admin/leads'), ctx.look()]);
  let tab = all.some(l => l.status === 'ใหม่') ? 'ใหม่' : '';
  const box = h('div', { class: 'stack' });
  const edit = ctx.can('leads:edit');
  const draw = () => {
    const rows = all.filter(l => !tab || l.status === tab);
    box.replaceChildren(tabs([...look.lists.lead.map(s => [s, s, all.filter(l => l.status === s).length]), ['', 'ทั้งหมด', all.length]], tab, k => { tab = k; draw(); }),
      ...(rows.length ? rows.map(l => leadCard(ctx, l, look, edit)) : [card(null, empty('inbox', 'ไม่มีคำขอในสถานะนี้', 'คำขอใหม่มาจากฟอร์ม "ขอสำรวจหน้างาน" บนหน้าเว็บ'))]));
  };
  draw();
  return h('div', null, pageHead('คำขอสำรวจหน้างาน', 'จากฟอร์มบนหน้าเว็บลูกค้า — โทรกลับ นัดสำรวจ แล้วสร้างเป็นโครงการ'), box);
}
function leadCard(ctx, l, look, edit) {
  const status = select(look.lists.lead.filter(s => s !== 'เป็นโครงการ' || l.project_id), l.status, { disabled: !edit || !!l.project_id });
  const who = select([['', '— ยังไม่มอบหมาย —'], ...look.employees.map(e => [e.id, e.name])], l.assigned_to || '', { disabled: !edit });
  const note = textarea({ rows: 2, value: l.note, maxlength: 1000, placeholder: 'บันทึกการคุย เช่น นัดสำรวจวันเสาร์ 10 โมง', disabled: !edit });
  const save = btn('บันทึก', { kind: 'outline', size: 'sm', onclick: () => busy(save, async () => {
    await ctx.api('PUT', '/api/admin/leads/' + l.id, { status: status.value, assigned_to: who.value, note: note.value }); ctx.dirty(); toast('บันทึกคำขอแล้ว'); ctx.go('#/leads');
  }) });
  const convert = btn('สร้างโครงการ', { size: 'sm', ic: 'folder-kanban', onclick: () => busy(convert, async () => {
    const r = await ctx.api('POST', `/api/admin/leads/${l.id}/convert`, {}); ctx.dirty(); toast('สร้างลูกค้า ' + r.customer_id + ' และโครงการ ' + r.project_id + ' แล้ว'); ctx.go('#/projects/' + r.project_id);
  }) });
  return card(null, h('div', { class: 'stack' },
    h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', { style: { fontSize: '16px' } }, l.name), h('div', { class: 'muted', style: { fontSize: '13px' } }, l.id + ' · ' + ago(l.created_at))), badge(l.status)),
    h('div', { class: 'row' }, l.services.map(s => badge(SERVICE[s] || s, 'info'))),
    h('dl', { class: 'kv' }, h('dt', null, 'โทร'), h('dd', null, h('a', { href: 'tel:' + l.phone }, l.phone.replace(/^(\d{3})(\d{3})(\d+)$/, '$1-$2-$3'))),
      l.line_id ? [h('dt', null, 'LINE'), h('dd', null, l.line_id)] : null, l.email ? [h('dt', null, 'อีเมล'), h('dd', null, l.email)] : null,
      h('dt', null, 'พื้นที่'), h('dd', null, l.area + (l.address ? ' · ' + l.address : '')), l.preferred_date ? [h('dt', null, 'สะดวก'), h('dd', null, dateTh(l.preferred_date))] : null,
      l.detail ? [h('dt', null, 'รายละเอียด'), h('dd', null, l.detail)] : null, l.project_id ? [h('dt', null, 'โครงการ'), h('dd', null, h('a', { href: '#/projects/' + l.project_id }, l.project_id))] : null),
    edit ? h('div', { class: 'form' }, h('div', { class: 'cols' }, field('สถานะ', status), field('ผู้รับผิดชอบ', who)), field('บันทึก', note),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, save, !l.project_id && ctx.can('crm:edit') ? convert : null)) : null));
}

const STATUS_TABS = s => [...s.map(x => [x, x]), ['', 'ทั้งหมด']];
export async function projects(ctx) {
  ctx.title('โครงการ');
  const [all, look] = await Promise.all([ctx.api('GET', '/api/admin/projects'), ctx.look()]);
  let tab = remember('ini-proj-tab') ?? '', q = '';
  const box = h('div');
  const draw = () => {
    const rows = all.filter(p => (!tab || p.status === tab) && (!q || [p.id, p.name, p.customer_name, p.address].join(' ').toLowerCase().includes(q)));
    box.replaceChildren(tabs(STATUS_TABS(look.lists.project).map(([k, l]) => [k, l, all.filter(p => !k || p.status === k).length]), tab, k => { tab = k; remember('ini-proj-tab', k); draw(); }),
      table([
        { title: 'รหัส', get: p => h('span', { class: 'nowrap' }, p.id) },
        { title: 'โครงการ', get: p => h('div', null, p.name, h('div', { class: 'muted', style: { fontSize: '13px' } }, p.customer_name)) },
        { title: 'ระบบ', get: p => p.system || '' }, { title: 'สถานะ', get: p => badge(p.status) },
        { title: 'ผู้ดูแล', get: p => p.owner_name || '' }, { title: 'กำหนดส่ง', get: p => p.due_date ? h('span', { class: 'nowrap' }, dateTh(p.due_date)) : '' }
      ], rows, { onRow: p => ctx.go('#/projects/' + p.id), emptyText: 'ไม่มีโครงการ' }));
  };
  draw();
  return h('div', null, pageHead('โครงการ', 'หนึ่งโครงการ = หนึ่งหน้างาน (ลูกค้าหนึ่งรายมีหลายโครงการได้)', ctx.can('crm:edit') ? btn('เพิ่มโครงการ', { ic: 'plus', onclick: () => projectSheet(ctx, null, look) }) : null),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), input({ type: 'search', placeholder: 'ค้นหา รหัส ชื่อ ลูกค้า ที่อยู่', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } }))),
    card(null, box));
}

export async function project(ctx, id) {
  const [p, look] = await Promise.all([ctx.api('GET', '/api/admin/projects/' + id), ctx.look()]);
  ctx.title(p.name);
  // materials used on site: issued − returned, per product
  const used = {};
  for (const m of p.movements) { const u = used[m.product_id] || (used[m.product_id] = { name: m.product_name, unit: m.unit, n: 0 }); u.n += m.type === 'เบิกออก' ? m.qty : -m.qty; }
  const c = p.customer || {};
  return h('div', null,
    h('a', { class: 'back', href: '#/projects' }, icon('chevron-left'), 'โครงการ'),
    pageHead(p.name, p.id + ' · ' + p.customer_name, badge(p.status),
      ctx.can('crm:edit') ? btn('แก้ไข', { kind: 'outline', ic: 'pencil', onclick: () => projectSheet(ctx, p, look) }) : null,
      ctx.can('quotes:edit') ? btn('ใบเสนอราคา', { kind: 'outline', ic: 'plus', onclick: () => newQuote(ctx, { customer_id: p.customer_id, project_id: p.id }) }) : null,
      ctx.can('req:create') && p.status !== 'ยกเลิก' ? btn('ขอเบิกของ', { ic: 'plus', onclick: () => { remember('ini-req-project', p.id); ctx.go('#/reqs/new'); } }) : null),
    h('div', { class: 'grid side-r' },
      h('div', { class: 'stack' },
        card('ใบเสนอราคา', table([{ title: 'เลขที่', get: q => q.id }, { title: 'สถานะ', get: q => quoteBadge(q.status) }, { title: 'ยอดสุทธิ', cls: 'r', get: q => money(q.net) }, { title: 'วันที่', get: q => dateTh(q.date) }],
          p.quotes, { onRow: q => ctx.go('#/quotes/' + q.id), emptyText: 'ยังไม่มีใบเสนอราคา' })),
        card('ใบเบิก', table([{ title: 'เลขที่', get: r => r.id }, { title: 'สถานะ', get: r => badge(r.status) }, { title: 'ผู้ขอ', get: r => r.requester_name || r.requester_username }, { title: 'เมื่อ', get: r => ago(r.created_at) }],
          p.requisitions, { onRow: r => ctx.go('#/reqs/' + r.id), emptyText: 'ยังไม่มีใบเบิก' })),
        card('วัสดุที่ใช้ในหน้างาน', Object.keys(used).length ? table([{ title: 'สินค้า', get: ([pid, u]) => u.name }, { title: 'ใช้ไป (จ่าย − คืน)', cls: 'r', get: ([pid, u]) => h('b', null, qty(u.n) + ' ' + u.unit) }],
          Object.entries(used), { onRow: ([pid]) => ctx.go('#/stock/' + pid) }) : empty('package', 'ยังไม่มีของที่จ่ายเข้าหน้างานนี้')),
        installsCard(ctx, p, look)),
      card('รายละเอียด', h('dl', { class: 'kv' },
        h('dt', null, 'ลูกค้า'), h('dd', null, c.name || p.customer_name), c.phone ? [h('dt', null, 'โทรลูกค้า'), h('dd', null, h('a', { href: 'tel:' + c.phone }, c.phone))] : null,
        h('dt', null, 'ระบบหลัก'), h('dd', null, p.system_name || '—'), h('dt', null, 'ที่อยู่ติดตั้ง'), h('dd', null, p.address || '—'),
        p.map_link ? [h('dt', null, 'แผนที่'), h('dd', null, h('a', { href: p.map_link, target: '_blank', rel: 'noopener noreferrer' }, 'เปิดแผนที่'))] : null,
        h('dt', null, 'ผู้ประสานงาน'), h('dd', null, [p.coordinator, p.site_phone].filter(Boolean).join(' · ') || '—'),
        h('dt', null, 'ผู้ดูแล'), h('dd', null, p.owner_name || '—'), h('dt', null, 'เริ่ม – ส่ง'), h('dd', null, (p.start_date ? dateTh(p.start_date) : '—') + ' – ' + (p.due_date ? dateTh(p.due_date) : '—')),
        p.lead_id ? [h('dt', null, 'มาจาก'), h('dd', null, 'คำขอ ' + p.lead_id)] : null))));
}

export function projectSheet(ctx, p, look) {
  const v = p || {};
  const f = {
    customer_id: select([['', '— เลือกลูกค้า —'], ...look.customers.map(c => [c.id, c.id + ' · ' + c.name])], v.customer_id || ''), name: input({ value: v.name || '', maxlength: 160 }),
    system: select([['', '— ไม่ระบุ —'], ...look.categories.map(c => [c.code, c.code + ' · ' + c.name])], v.system || ''), status: select(look.lists.project, v.status || 'สำรวจ'),
    address: textarea({ rows: 2, value: v.address || '', maxlength: 400 }), map_link: input({ type: 'url', value: v.map_link || '', placeholder: 'https://maps.google.com/…' }),
    coordinator: input({ value: v.coordinator || '', maxlength: 80 }), site_phone: input({ type: 'tel', value: v.site_phone || '', maxlength: 20 }),
    owner_id: select([['', '— ไม่ระบุ —'], ...look.employees.map(e => [e.id, e.name])], v.owner_id || ''), start_date: input({ type: 'date', value: v.start_date || '' }), due_date: input({ type: 'date', value: v.due_date || '' })
  };
  const save = btn(p ? 'บันทึก' : 'เพิ่มโครงการ', { onclick: () => busy(save, async () => {
    const body = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]));
    const r = await ctx.api(p ? 'PUT' : 'POST', '/api/admin/projects' + (p ? '/' + p.id : ''), body);
    ctx.dirty(); s.close(); toast(p ? 'บันทึกแล้ว' : 'เพิ่ม ' + r.id + ' แล้ว'); ctx.go('#/projects/' + r.id);
  }) });
  const s = sheet(p ? 'แก้ไข ' + p.id : 'เพิ่มโครงการ', h('div', { class: 'form' }, field('ลูกค้า', f.customer_id, { req: true, hint: look.customers.length ? '' : 'ยังไม่มีลูกค้า — เพิ่มที่หน้า "ลูกค้า" ก่อน' }), field('ชื่อโครงการ', f.name, { req: true }),
    h('div', { class: 'cols' }, field('ระบบหลัก', f.system), field('สถานะ', f.status)), field('ที่อยู่ติดตั้ง', f.address), field('ลิงก์แผนที่', f.map_link),
    h('div', { class: 'cols' }, field('ผู้ประสานงานหน้างาน', f.coordinator), field('โทรศัพท์หน้างาน', f.site_phone)), field('ผู้ดูแลโครงการ', f.owner_id),
    h('div', { class: 'cols' }, field('วันเริ่ม', f.start_date), field('กำหนดส่ง', f.due_date))), { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}

export async function customers(ctx) {
  ctx.title('ลูกค้า');
  const all = await ctx.api('GET', '/api/admin/customers');
  let q = '';
  const box = h('div');
  const draw = () => box.replaceChildren(table([
    { title: 'รหัส', get: c => c.id }, { title: 'ชื่อ', get: c => h('div', null, c.name, c.tax_id ? h('div', { class: 'muted', style: { fontSize: '13px' } }, 'เลขภาษี ' + c.tax_id + (c.branch ? ' · ' + c.branch : '')) : null) },
    { title: 'ผู้ติดต่อ', get: c => [c.contact, c.phone].filter(Boolean).join(' · ') }, { title: 'โครงการ', cls: 'r', get: c => c.projects }
  ], all.filter(c => !q || [c.id, c.name, c.phone, c.contact, c.tax_id].join(' ').toLowerCase().includes(q)), { onRow: c => ctx.can('crm:edit') && customerSheet(ctx, c), emptyText: 'ยังไม่มีลูกค้า' }));
  draw();
  return h('div', null, pageHead('ลูกค้า', 'ใช้รหัสเดิมเมื่อลูกค้ามีโครงการใหม่', ctx.can('crm:edit') ? btn('เพิ่มลูกค้า', { ic: 'plus', onclick: () => customerSheet(ctx, null) }) : null),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), input({ type: 'search', placeholder: 'ค้นหา ชื่อ เบอร์ เลขภาษี', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } }))),
    card(null, box));
}
function customerSheet(ctx, c) {
  const v = c || {};
  const f = { name: input({ value: v.name || '', maxlength: 160 }), tax_id: input({ value: v.tax_id || '', maxlength: 17, inputmode: 'numeric', placeholder: '13 หลัก' }), branch: input({ value: v.branch || '', maxlength: 40, placeholder: 'สำนักงานใหญ่ / สาขาที่ …' }),
    contact: input({ value: v.contact || '', maxlength: 80 }), phone: input({ type: 'tel', value: v.phone || '', maxlength: 20 }), email: input({ type: 'email', value: v.email || '', maxlength: 120 }),
    address: textarea({ rows: 3, value: v.address || '', maxlength: 400 }), note: textarea({ rows: 2, value: v.note || '', maxlength: 500 }) };
  const save = btn(c ? 'บันทึก' : 'เพิ่มลูกค้า', { onclick: () => busy(save, async () => {
    const r = await ctx.api(c ? 'PUT' : 'POST', '/api/admin/customers' + (c ? '/' + c.id : ''), Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])));
    ctx.dirty(); s.close(); toast(c ? 'บันทึกแล้ว' : 'เพิ่ม ' + r.id + ' แล้ว'); ctx.go('#/customers');
  }) });
  const s = sheet(c ? 'แก้ไข ' + c.id : 'เพิ่มลูกค้า', h('div', { class: 'form' }, field('ชื่อบุคคล / นิติบุคคล', f.name, { req: true }), h('div', { class: 'cols' }, field('เลขผู้เสียภาษี', f.tax_id), field('สาขา', f.branch)),
    h('div', { class: 'cols' }, field('ผู้ติดต่อ', f.contact), field('โทรศัพท์', f.phone)), field('อีเมล', f.email), field('ที่อยู่ออกเอกสาร', f.address, { hint: 'ใช้บนใบเสนอราคา' }), field('หมายเหตุ', f.note)),
    { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}
