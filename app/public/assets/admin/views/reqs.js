// ใบเบิก: ช่างขอเบิก → ผู้จัดการอนุมัติ → คลังจ่ายของจริง (ตัดสต็อกตอนนี้เท่านั้น).
import { h, icon, btn, card, badge, tabs, table, field, input, select, textarea, toast, sheet, confirmBox, busy, pageHead, empty, productPicker, qty, dt, dateTh, ago, today, newToken } from '../ui.js';

const TABS = [['รออนุมัติ', 'รออนุมัติ'], ['อนุมัติ', 'รอจ่ายของ'], ['จ่ายแล้ว', 'จ่ายแล้ว'], ['', 'ทั้งหมด']];
const remember = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch { return null; } };

export async function list(ctx) {
  ctx.title('ใบเบิก');
  const approver = ctx.can('req:approve') || ctx.can('team:lead'), issuer = ctx.can('req:issue');
  let tab = remember('ini-req-tab') ?? (approver ? 'รออนุมัติ' : issuer ? 'อนุมัติ' : '');
  let q = '';
  const all = await ctx.api('GET', '/api/admin/requisitions');
  const box = h('div');
  const draw = () => {
    const rows = all.filter(r => !tab || r.status === tab).filter(r => !q || [r.id, r.project_name, r.customer_name, r.requester_name, r.requester_username].join(' ').toLowerCase().includes(q));
    box.replaceChildren(
      tabs(TABS.map(([k, l]) => [k, l, all.filter(r => !k || r.status === k).length]), tab, k => { tab = k; remember('ini-req-tab', k); draw(); }),
      table([
        { title: 'เลขที่', get: r => h('span', { class: 'nowrap' }, r.id) },
        { title: 'โครงการ', get: r => h('div', null, r.project_name, h('div', { class: 'muted', style: { fontSize: '13px' } }, r.customer_name)) },
        { title: 'ผู้ขอ', get: r => r.requester_name || r.requester_username },
        { title: 'จุดเก็บ', get: r => r.location_name },
        { title: 'รายการ', cls: 'r', get: r => r.line_count },
        { title: 'สถานะ', get: r => badge(r.status) },
        { title: 'เมื่อ', get: r => h('span', { class: 'muted nowrap' }, ago(r.created_at)) }
      ], rows, { onRow: r => ctx.go('#/reqs/' + r.id), emptyText: tab ? 'ไม่มีใบเบิกสถานะ "' + (TABS.find(t => t[0] === tab) || [0, tab])[1] + '"' : 'ยังไม่มีใบเบิก' }));
  };
  const search = input({ type: 'search', placeholder: 'ค้นหาเลขที่ โครงการ ผู้ขอ', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } });
  draw();
  return h('div', null,
    pageHead('ใบเบิก', !ctx.can('req:approve') && ctx.can('team:lead') ? 'ใบเบิกของคุณและลูกทีม — คุณอนุมัติใบของลูกทีมได้ แล้วคลังจึงจ่ายของ' : approver ? 'อนุมัติก่อน แล้วคลังจึงจ่ายของและตัดสต็อก' : issuer ? 'จ่ายของตามใบที่อนุมัติแล้ว — สต็อกตัดตอนกดจ่ายจริง' : 'ขอเบิกของเข้าหน้างาน', ctx.can('req:create') ? btn('ขอเบิกของ', { ic: 'plus', href: '#/reqs/new' }) : null),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), search)), box);
}

export async function create(ctx) {
  ctx.title('ขอเบิกของ');
  const look = await ctx.look(true);
  if (!look.projects.length) return h('div', null, pageHead('ขอเบิกของ'), card(null, empty('folder-kanban', 'ยังไม่มีโครงการที่เปิดอยู่', 'ใบเบิกต้องผูกกับโครงการ — ให้ฝ่ายขายหรือผู้จัดการเพิ่มโครงการก่อน')));
  const token = newToken();
  const pre = remember('ini-req-project'); remember('ini-req-project', '');
  const project = select([['', '— เลือกโครงการ —'], ...look.projects.map(p => [p.id, p.id + ' · ' + p.name + ' (' + p.customer_name + ')'])], pre || '', { required: true });
  const location = select(look.locations.map(l => [l.id, l.name]), look.locations[0] && look.locations[0].id);
  const need = input({ type: 'date', min: today() });
  const note = textarea({ rows: 2, maxlength: 300, placeholder: 'เช่น เดินสายชั้น 2 ห้องประชุม' });
  const lines = [];
  const linesBox = h('div', { class: 'lines' });
  const at = p => (p.by_location && p.by_location[location.value]) || 0;
  // typing a quantity only updates that line's hint (re-drawing would move the focused box and close the phone keyboard)
  const hint = l => { const have = at(l.p); l.have.textContent = l.p.id + ' · มีที่จุดเก็บนี้ ' + qty(have) + ' ' + l.p.unit; l.warn.hidden = !(Number(l.qty.value) > have); };
  const drawLines = () => {
    linesBox.replaceChildren(...lines.map((l, i) => h('div', { class: 'line' },
      h('div', { class: 'line-top' }, h('div', { class: 't' }, h('b', null, l.p.name), l.have),
        btn('', { kind: 'ghost', ic: 'trash-2', title: 'ลบรายการ', onclick: () => { lines.splice(i, 1); drawLines(); } })),
      h('div', { class: 'line-f' }, field('จำนวนที่ขอ', h('div', { class: 'unit-in' }, l.qty, h('span', null, l.p.unit)))), l.warn)));
    lines.forEach(hint);
    if (!lines.length) linesBox.append(h('div', { class: 'note-box' }, 'ค้นหาสินค้าด้านบน แล้วใส่จำนวนที่ต้องใช้'));
  };
  const picker = productPicker(look.products, { stockAt: at, onPick: p => {
    if (lines.some(l => l.p.id === p.id)) { toast('มีสินค้านี้ในใบเบิกแล้ว', 'warn'); return; }
    const l = { p, have: h('small'), warn: h('div', { class: 'warn-t', hidden: true }, 'มากกว่าที่มีในจุดเก็บนี้ — ส่งขอได้ แต่คลังจะจ่ายได้เมื่อมีของ') };
    l.qty = input({ type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: '1', oninput: () => hint(l) });
    lines.push(l); drawLines(); setTimeout(() => { l.qty.focus(); l.qty.select(); }, 20);
  } });
  location.addEventListener('change', drawLines);
  drawLines();
  const submit = btn('ส่งขออนุมัติ', { ic: 'send', type: 'submit' });
  const form = h('form', { class: 'form', onsubmit: async e => {
    e.preventDefault();
    if (!project.value) { project.focus(); toast('เลือกโครงการก่อน', 'warn'); return; }
    if (!lines.length) { toast('เพิ่มสินค้าอย่างน้อย 1 รายการ', 'warn'); return; }
    await busy(submit, async () => {
      const r = await ctx.api('POST', '/api/admin/requisitions', { project_id: project.value, location_id: location.value, need_date: need.value, note: note.value,
        lines: lines.map(l => ({ product_id: l.p.id, qty: Number(l.qty.value) })), token });
      ctx.dirty(); toast('ส่งใบเบิก ' + r.id + ' แล้ว — รอผู้จัดการอนุมัติ'); ctx.go('#/reqs/' + r.id);
    });
  } },
    card('งานที่จะใช้ของ', h('div', { class: 'form' }, field('โครงการ / หน้างาน', project, { req: true }),
      h('div', { class: 'cols' }, field('เบิกจาก', location, { hint: 'คลังหรือรถช่างที่จะรับของ' }), field('วันที่ต้องใช้', need)), field('หมายเหตุ', note))),
    card('รายการที่ขอเบิก', h('div', { class: 'stack' }, picker, linesBox)),
    h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, btn('ยกเลิก', { kind: 'outline', href: '#/reqs' }), submit));
  return h('div', null, h('a', { class: 'back', href: '#/reqs' }, icon('chevron-left'), 'ใบเบิก'), pageHead('ขอเบิกของ', 'ของจะถูกตัดสต็อกเมื่อคลังจ่ายจริงเท่านั้น'), h('div', { class: 'stack' }, form));
}

export async function detail(ctx, id) {
  ctx.title(id);
  const r = await ctx.api('GET', '/api/admin/requisitions/' + id);
  const me = ctx.state.me, mine = r.requester_username === me.username;
  const act = async (path, body, msg) => { const out = await ctx.api('POST', `/api/admin/requisitions/${id}/${path}`, body); ctx.dirty(); toast(msg); ctx.go('#/reqs/' + id); return out; };
  const actions = [];
  // the server says who may approve (a manager, or the requester's หัวหน้า)
  const canApprove = r.can_approve !== undefined ? !!r.can_approve : ctx.can('req:approve') && (!mine || me.role === 'owner');
  if (r.status === 'รออนุมัติ' && canApprove) {
    const a = btn('อนุมัติ', { kind: 'ok', ic: 'check', onclick: () => busy(a, () => act('approve', {}, 'อนุมัติ ' + id + ' แล้ว')) });
    actions.push(a, btn('ไม่อนุมัติ', { kind: 'outline', ic: 'x', onclick: async () => {
      const reason = await confirmBox('ไม่อนุมัติ ' + id, 'บอกเหตุผลให้ผู้ขอเบิกทราบ', { ok: 'ไม่อนุมัติ', kind: 'danger', input: 'เหตุผล เช่น ใช้ของในรถช่างก่อน' });
      if (reason) await busy(null, () => act('reject', { reason }, 'บันทึกว่าไม่อนุมัติแล้ว'));
    } }));
  }
  if (r.status === 'อนุมัติ' && ctx.can('req:issue')) actions.push(btn('จ่ายของ', { ic: 'package-minus', onclick: () => issueSheet(ctx, r, act) }));
  if (['รออนุมัติ', 'อนุมัติ'].includes(r.status) && (mine || ctx.can('req:approve'))) actions.push(btn('ยกเลิกใบเบิก', { kind: 'ghost', ic: 'circle-x', onclick: async () => {
    if (await confirmBox('ยกเลิก ' + id + '?', 'ใบเบิกนี้จะใช้ต่อไม่ได้ ต้องสร้างใหม่ถ้ายังต้องการของ', { ok: 'ยกเลิกใบเบิก', kind: 'danger' })) await busy(null, () => act('cancel', {}, 'ยกเลิกใบเบิกแล้ว'));
  } }));
  if (r.status === 'รออนุมัติ' && mine && !canApprove) actions.push(h('span', { class: 'muted' }, me.lead_name ? 'รอหัวหน้า (' + me.lead_name + ') หรือผู้จัดการอนุมัติ' : 'รอผู้จัดการอนุมัติ'));

  const issued = r.status === 'จ่ายแล้ว';
  const steps = [
    { on: true, ic: 'send', t: 'ขอเบิก', s: (r.requester_name || r.requester_username) + ' · ' + dt(r.created_at) },
    r.status === 'ไม่อนุมัติ' ? { bad: true, ic: 'circle-x', t: 'ไม่อนุมัติ', s: (r.approved_by_name || '') + ' · ' + dt(r.approved_at) + ' · ' + r.reason }
      : { on: !!r.approved_at, ic: 'badge-check', t: 'อนุมัติ', s: r.approved_at ? r.approved_by_name + ' · ' + dt(r.approved_at) : 'รอผู้จัดการ' },
    r.status === 'ยกเลิก' ? { bad: true, ic: 'circle-x', t: 'ยกเลิก', s: r.reason || '' }
      : { on: issued, ic: 'package-minus', t: 'จ่ายของ ตัดสต็อก', s: issued ? r.issued_by_name + ' · ' + dt(r.issued_at) : 'รอคลังจ่ายของ' }
  ];
  return h('div', null,
    h('a', { class: 'back', href: '#/reqs' }, icon('chevron-left'), 'ใบเบิก'),
    pageHead(r.id, r.project_name + ' · ' + r.customer_name, badge(r.status)),
    actions.length ? h('div', { class: 'row', style: { marginBottom: '14px' } }, actions) : null,
    h('div', { class: 'grid side-r' },
      card('รายการ', table([
        { title: 'สินค้า', get: l => h('div', null, l.product_name, h('div', { class: 'muted', style: { fontSize: '13px' } }, l.product_id)) },
        { title: 'ขอ', cls: 'r', get: l => qty(l.qty) + ' ' + l.unit },
        issued ? { title: 'จ่ายจริง', cls: 'r', get: l => h('b', null, qty(l.issued) + ' ' + l.unit) } : { title: 'มีที่ ' + r.location_name, cls: 'r', get: l => h('span', { class: l.at_location < l.qty ? 'badge warn' : '' }, qty(l.at_location) + ' ' + l.unit) }
      ], r.lines, { onRow: l => ctx.go('#/stock/' + l.product_id) })),
      h('div', { class: 'stack' },
        card('ขั้นตอน', h('ol', { class: 'timeline' }, steps.map(s => h('li', { class: s.on ? 'on' : s.bad ? 'bad' : '' }, icon(s.on ? 'circle-check' : s.bad ? 'circle-x' : 'clock'), h('div', null, h('b', null, s.t), h('small', null, s.s)))))),
        card('รายละเอียด', h('dl', { class: 'kv' },
          h('dt', null, 'โครงการ'), h('dd', null, ctx.can('crm:view') ? h('a', { href: '#/projects/' + r.project_id }, r.project_id + ' ' + r.project_name) : r.project_id + ' ' + r.project_name),
          h('dt', null, 'เบิกจาก'), h('dd', null, r.location_name), h('dt', null, 'ผู้ขอ'), h('dd', null, r.requester_name || r.requester_username),
          h('dt', null, 'ต้องใช้วันที่'), h('dd', null, r.need_date ? dateTh(r.need_date) : '—'), h('dt', null, 'หมายเหตุ'), h('dd', null, r.note || '—'))))));
}

function issueSheet(ctx, r, act) {
  const rows = r.lines.map(l => ({ l, q: input({ type: 'number', inputmode: 'decimal', min: '0', step: 'any', max: String(l.qty), value: String(Math.min(l.qty, Math.max(0, l.at_location))) }) }));
  const go = btn('ยืนยันจ่ายของ ตัดสต็อก', { kind: 'primary', ic: 'package-minus', onclick: () => busy(go, async () => {
    await act('issue', { lines: rows.map(x => ({ seq: x.l.seq, qty: Number(x.q.value) })) }, 'จ่ายของตาม ' + r.id + ' แล้ว สต็อกถูกตัด');
    s.close();
  }) });
  const s = sheet('จ่ายของตาม ' + r.id, h('div', { class: 'stack' },
    h('p', { class: 'note-box' }, 'ใส่จำนวนที่ส่งมอบจริง (ไม่เกินที่ขอ) — ระบบตัดสต็อกที่ ' + r.location_name + ' และบันทึกเป็น "เบิกออก" ผูกกับ ' + r.project_id),
    h('div', { class: 'lines' }, rows.map(({ l, q }) => h('div', { class: 'line' },
      h('div', { class: 'line-top' }, h('div', { class: 't' }, h('b', null, l.product_name), h('small', null, 'ขอ ' + qty(l.qty) + ' ' + l.unit + ' · มีที่จุดเก็บ ' + qty(l.at_location) + ' ' + l.unit))),
      h('div', { class: 'line-f' }, field('จ่ายจริง', h('div', { class: 'unit-in' }, q, h('span', null, l.unit))))))) ), { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), go] });
}
