// สินค้า & สต็อก, ประวัติเคลื่อนไหว, รับของเข้า (ซื้อเข้า · ยอดตั้งต้น · คืนจากหน้างาน)
import { h, icon, btn, card, badge, kpi, tabs, table, field, input, select, textarea, toast, sheet, busy, pageHead, empty, productPicker, qty, baht, money, dateTh, today, newToken } from '../ui.js';

const remember = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch { return null; } };
const SOURCE = { purchase: 'ซื้อเข้า', opening: 'ยอดตั้งต้น', return: 'คืนจากหน้างาน', issue: 'จ่ายตามใบเบิก' };

export async function list(ctx) {
  ctx.title('สินค้า & สต็อก');
  const [rows, look] = await Promise.all([ctx.api('GET', '/api/admin/products?inactive=' + (ctx.can('products:edit') ? '1' : '0')), ctx.look()]);
  const cost = ctx.can('cost:view'), price = ctx.can('price:view');
  let q = '', cat = remember('ini-stock-cat') || '', st = remember('ini-stock-st') || '';
  const box = h('div');
  const draw = () => {
    const shown = rows.filter(p => (!cat || p.category === cat) && (!st || (st === 'low' ? p.status !== 'ปกติ' : st === 'off' ? !p.active : p.status === st))
      && (st === 'off' || p.active) && (!q || [p.id, p.name, p.brand, p.model, p.spec].join(' ').toLowerCase().includes(q)));
    box.replaceChildren(
      tabs([['', 'ทั้งหมด', rows.filter(p => p.active).length], ['low', 'ใกล้หมด', rows.filter(p => p.active && p.status !== 'ปกติ').length], ['ติดลบ', 'ติดลบ', rows.filter(p => p.status === 'ติดลบ').length],
        ...(ctx.can('products:edit') && rows.some(p => !p.active) ? [['off', 'เลิกใช้', rows.filter(p => !p.active).length]] : [])], st, k => { st = k; remember('ini-stock-st', k); draw(); }),
      table([
        { title: 'สินค้า', get: p => h('div', null, p.name, h('div', { class: 'muted', style: { fontSize: '13px' } }, [p.id, p.brand, p.model].filter(Boolean).join(' · '))) },
        { title: 'หมวด', get: p => p.category },
        { title: 'คงเหลือ', cls: 'r', get: p => h('b', { class: p.balance < 0 ? 'badge err' : '' }, qty(p.balance) + ' ' + p.unit) },
        { title: 'จองแล้ว', cls: 'r', get: p => p.reserved ? qty(p.reserved) : '' },
        { title: 'จุดสั่งซื้อ', cls: 'r', get: p => qty(p.reorder_point) },
        { title: 'สถานะ', get: p => p.active ? badge(p.status) : badge('เลิกใช้', 'muted') },
        ...(price ? [{ title: 'ราคาขาย', cls: 'r', get: p => money(p.price_ref) }] : []),
        ...(cost ? [{ title: 'ทุน', cls: 'r', get: p => money(p.cost_ref) }] : [])
      ], shown, { onRow: p => ctx.go('#/stock/' + p.id), emptyText: 'ไม่พบสินค้า' }));
  };
  const catSel = select([['', 'ทุกหมวด'], ...look.categories.map(c => [c.code, c.code + ' · ' + c.name])], cat, { 'aria-label': 'หมวด', onchange: e => { cat = e.target.value; remember('ini-stock-cat', cat); draw(); } });
  catSel.style.width = 'auto';
  draw();
  const active = rows.filter(p => p.active);
  return h('div', null,
    pageHead('สินค้า & สต็อก', 'คงเหลือ = รับเข้า − เบิกออก ทุกจุดเก็บ (ตามสูตรในชีตบริษัท)',
      ctx.can('stock:receive') ? btn('รับของเข้า', { kind: 'outline', ic: 'package-plus', href: '#/receive' }) : null,
      ctx.can('products:edit') ? btn('เพิ่มสินค้า', { ic: 'plus', onclick: () => productSheet(ctx, null, look) }) : null),
    h('div', { class: 'kpis' },
      kpi({ label: 'รายการสินค้า', value: active.length, ic: 'boxes' }),
      kpi({ label: 'ถึงจุดสั่งซื้อ', value: active.filter(p => p.status === 'ถึงจุดสั่งซื้อ').length, ic: 'triangle-alert', tone: active.some(p => p.status === 'ถึงจุดสั่งซื้อ') ? 'warn' : '' }),
      kpi({ label: 'ติดลบ', value: active.filter(p => p.status === 'ติดลบ').length, ic: 'circle-alert', tone: active.some(p => p.status === 'ติดลบ') ? 'err' : '' }),
      cost ? kpi({ label: 'มูลค่าสต็อก (ทุน)', value: baht(active.reduce((a, p) => a + (p.stock_value || 0), 0)), ic: 'warehouse' })
        : kpi({ label: 'จองแล้ว (รอจ่าย)', value: active.filter(p => p.reserved > 0).length, sub: 'รายการ', ic: 'clipboard-list' })),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), input({ type: 'search', placeholder: 'ค้นหา ชื่อ รหัส ยี่ห้อ สเปก', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } })), catSel),
    card(null, box));
}

export async function detail(ctx, id) {
  const [p, look] = await Promise.all([ctx.api('GET', '/api/admin/products/' + id), ctx.look()]);
  ctx.title(p.name);
  const cost = ctx.can('cost:view'), price = ctx.can('price:view');
  const locs = look.locations.map(l => ({ ...l, n: (p.by_location || {})[l.id] || 0 }));
  return h('div', null,
    h('a', { class: 'back', href: '#/stock' }, icon('chevron-left'), 'สินค้า & สต็อก'),
    pageHead(p.name, p.id + ' · ' + p.category_name, p.active ? badge(p.status) : badge('เลิกใช้'),
      ctx.can('products:edit') ? btn('แก้ไข', { kind: 'outline', ic: 'pencil', onclick: () => productSheet(ctx, p, look) }) : null,
      ctx.can('stock:receive') ? btn('รับเข้า', { kind: 'outline', ic: 'package-plus', onclick: () => { remember('ini-receive-product', p.id); ctx.go('#/receive'); } }) : null),
    h('div', { class: 'kpis' },
      kpi({ label: 'คงเหลือรวม', value: qty(p.balance), sub: p.unit, tone: p.balance < 0 ? 'err' : '' }),
      kpi({ label: 'จองแล้ว (อนุมัติ รอจ่าย)', value: qty(p.reserved), sub: p.unit }),
      kpi({ label: 'ใช้ได้', value: qty(p.available), sub: p.unit, tone: p.available <= p.reorder_point ? 'warn' : '' }),
      kpi({ label: 'จุดสั่งซื้อ', value: qty(p.reorder_point), sub: p.unit })),
    h('div', { class: 'grid side-r' },
      card('ความเคลื่อนไหว', table([
        { title: 'วันที่', get: m => h('span', { class: 'nowrap' }, dateTh(m.date)) },
        { title: 'เอกสาร', get: m => /^RQ-/.test(m.doc_no) ? h('a', { href: '#/reqs/' + m.doc_no }, m.doc_no) : m.doc_no },
        { title: 'ประเภท', get: m => h('div', null, badge(m.type), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, SOURCE[m.source] || '')) },
        { title: 'จำนวน', cls: 'r', get: m => h('b', { class: 'mono' }, (m.type === 'รับเข้า' ? '+' : '−') + qty(m.qty)) },
        { title: 'จุดเก็บ', get: m => m.location_name },
        { title: 'หน้างาน', get: m => m.site_label || '' },
        { title: 'ผู้รับผิดชอบ', get: m => m.responsible },
        ...(cost ? [{ title: 'ทุน/หน่วย', cls: 'r', get: m => m.unit_cost == null ? '' : money(m.unit_cost) }] : [])
      ], p.movements, { emptyText: 'ยังไม่มีความเคลื่อนไหว — ลงยอดตั้งต้นที่ "รับของเข้า"' })),
      h('div', { class: 'stack' },
        card('แยกตามจุดเก็บ', h('div', { class: 'list' }, locs.map(l => h('div', { class: 'li' }, h('div', { class: 't' }, h('b', null, l.name), h('small', null, l.id)), h('b', { class: 'mono' }, qty(l.n) + ' ' + p.unit))))),
        card('ข้อมูลสินค้า', h('dl', { class: 'kv' },
          h('dt', null, 'หน่วย'), h('dd', null, p.unit), h('dt', null, 'ยี่ห้อ / รุ่น'), h('dd', null, [p.brand, p.model].filter(Boolean).join(' · ') || '—'),
          h('dt', null, 'สเปก'), h('dd', null, p.spec || '—'), h('dt', null, 'ผู้จำหน่ายหลัก'), h('dd', null, p.supplier_name || '—'),
          ...(price ? [h('dt', null, 'ราคาขายอ้างอิง'), h('dd', null, money(p.price_ref) + ' / ' + p.unit)] : []),
          ...(cost ? [h('dt', null, 'ต้นทุนอ้างอิง'), h('dd', null, money(p.cost_ref) + ' / ' + p.unit), h('dt', null, 'ทุนซื้อล่าสุด'), h('dd', null, p.last_cost == null ? '—' : money(p.last_cost))] : []))))));
}

export function productSheet(ctx, p, look) {
  const v = p || {};
  const f = {
    category: select(look.categories.map(c => [c.code, c.code + ' · ' + c.name]), v.category || 'LAN'), name: input({ value: v.name || '', maxlength: 160 }),
    unit: input({ value: v.unit || '', maxlength: 20, placeholder: 'เมตร / ตัว / ชิ้น', list: 'unitList' }), reorder_point: input({ type: 'number', min: '0', step: 'any', value: v.reorder_point ?? 0 }),
    brand: input({ value: v.brand || '', maxlength: 60 }), model: input({ value: v.model || '', maxlength: 80 }), spec: textarea({ rows: 2, value: v.spec || '', maxlength: 300, placeholder: 'เช่น Cat6 UTP 23AWG หรือ ไฟเบอร์ 12 คอร์' }),
    supplier_id: select([['', '— ไม่ระบุ —'], ...look.suppliers.map(s => [s.id, s.name])], v.supplier_id || ''),
    cost_ref: input({ type: 'number', min: '0', step: '0.01', value: v.cost_ref ?? 0 }), price_ref: input({ type: 'number', min: '0', step: '0.01', value: v.price_ref ?? 0 }),
    active: h('input', { type: 'checkbox', checked: v.active !== 0 })
  };
  const save = btn(p ? 'บันทึก' : 'เพิ่มสินค้า', { onclick: () => busy(save, async () => {
    const body = { category: f.category.value, name: f.name.value, unit: f.unit.value, reorder_point: f.reorder_point.value, brand: f.brand.value, model: f.model.value, spec: f.spec.value,
      supplier_id: f.supplier_id.value, active: f.active.checked };
    if (ctx.can('cost:view')) body.cost_ref = f.cost_ref.value;
    if (ctx.can('price:view')) body.price_ref = f.price_ref.value;
    const r = await ctx.api(p ? 'PUT' : 'POST', '/api/admin/products' + (p ? '/' + p.id : ''), body);
    ctx.dirty(); s.close(); toast(p ? 'บันทึกแล้ว' : 'เพิ่ม ' + r.id + ' แล้ว'); ctx.go('#/stock/' + r.id);
  }) });
  const s = sheet(p ? 'แก้ไข ' + p.id : 'เพิ่มสินค้า', h('div', { class: 'form' },
    h('datalist', { id: 'unitList' }, ['เมตร', 'ตัว', 'ชิ้น', 'เครื่อง', 'ม้วน', 'กล่อง', 'ชุด', 'ลูก', 'จุด'].map(u => h('option', { value: u }))),
    h('div', { class: 'cols' }, field('หมวด', f.category, { hint: p ? '' : 'รหัสสินค้าสร้างจากหมวด เช่น LAN-0004' }), field('หน่วยนับ', f.unit, { req: true, hint: 'สายที่เบิกเป็นเมตร ให้ลงรับเป็นเมตร' })),
    field('ชื่ออุปกรณ์ / รุ่น', f.name, { req: true }),
    h('div', { class: 'cols' }, field('ยี่ห้อ', f.brand), field('รุ่นผู้ผลิต', f.model)), field('สเปกทางเทคนิค', f.spec),
    h('div', { class: 'cols' }, field('จุดสั่งซื้อ', f.reorder_point, { hint: 'เตือนเมื่อคงเหลือเท่านี้หรือน้อยกว่า' }), field('ผู้จำหน่ายหลัก', f.supplier_id)),
    h('div', { class: 'cols' }, ctx.can('price:view') ? field('ราคาขายอ้างอิง / หน่วย', f.price_ref) : null, ctx.can('cost:view') ? field('ต้นทุนอ้างอิง / หน่วย', f.cost_ref, { hint: 'เห็นเฉพาะเจ้าของ ผู้จัดการ และคลัง' }) : null),
    p ? h('label', { class: 'row' }, f.active, 'ยังใช้งาน (เอาออกเพื่อซ่อนจากการเบิกและใบเสนอราคา)') : null), { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}

export async function receive(ctx) {
  ctx.title('รับของเข้า');
  const [look, recent] = await Promise.all([ctx.look(true), ctx.api('GET', '/api/admin/receipts')]);
  const cost = ctx.can('cost:view');
  let source = 'purchase', token = newToken();
  const lines = [];
  const linesBox = h('div', { class: 'lines' });
  const location = select(look.locations.map(l => [l.id, l.name]), look.locations[0] && look.locations[0].id);
  const supplier = select([['', '— ไม่ระบุ —'], ...look.suppliers.map(s => [s.id, s.name])], '');
  const project = select([['', '— เลือกโครงการ —'], ...look.projects.map(p => [p.id, p.id + ' · ' + p.name])], '');
  const date = input({ type: 'date', max: today(), value: today() });
  const evidence = input({ type: 'url', placeholder: 'https://… ลิงก์ใบส่งของ / ใบกำกับ (ไม่บังคับ)' });
  const note = input({ maxlength: 300, placeholder: 'เช่น เลขที่บิล INV-1234' });
  const supF = field('ผู้จำหน่าย', supplier), projF = field('คืนจากโครงการ', project, { req: true });
  const segBtns = Object.entries({ purchase: 'ซื้อเข้า', opening: 'ยอดตั้งต้น', return: 'คืนจากหน้างาน' }).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === source), onclick: () => { source = k; segBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.k === k))); sync(); }, 'data-k': k }, l));
  const hint = h('p', { class: 'note-box' });
  const sync = () => {
    supF.hidden = source !== 'purchase'; projF.hidden = source !== 'return';
    hint.textContent = { purchase: 'ของที่ซื้อเข้าคลัง — ใส่ทุนจริงต่อหน่วยเพื่อดูมูลค่าสต็อก', opening: 'ลงยอดที่นับได้ตอนเริ่มใช้ระบบ — ทำได้ครั้งเดียวต่อสินค้าต่อจุดเก็บ', return: 'ของที่เหลือกลับมาจากหน้างาน — ผูกกับโครงการเพื่อย้อนดูได้' }[source];
  };
  const drawLines = () => {
    linesBox.replaceChildren(...lines.map((l, i) => h('div', { class: 'line' },
      h('div', { class: 'line-top' }, h('div', { class: 't' }, h('b', null, l.p.name), h('small', null, l.p.id + ' · ตอนนี้มี ' + qty(l.p.balance) + ' ' + l.p.unit + ' (ทุกจุดเก็บ)')),
        btn('', { kind: 'ghost', ic: 'trash-2', title: 'ลบรายการ', onclick: () => { lines.splice(i, 1); drawLines(); } })),
      h('div', { class: 'line-f' }, field('จำนวน', h('div', { class: 'unit-in' }, l.qty, h('span', null, l.p.unit))), cost ? field('ทุนต่อหน่วย', l.cost) : null))));
    if (!lines.length) linesBox.append(h('div', { class: 'note-box' }, 'ค้นหาสินค้าแล้วใส่จำนวนที่รับเข้า'));
  };
  const add = p => {
    if (lines.some(l => l.p.id === p.id)) { toast('มีสินค้านี้แล้ว', 'warn'); return; }
    const q = input({ type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: '' });
    lines.push({ p, qty: q, cost: input({ type: 'number', inputmode: 'decimal', min: '0', step: '0.01', value: p.cost_ref != null ? String(p.cost_ref) : '' }) });
    drawLines(); setTimeout(() => q.focus(), 20);
  };
  const pre = remember('ini-receive-product'); remember('ini-receive-product', '');
  if (pre) { const p = look.products.find(x => x.id === pre); if (p) add(p); }
  sync(); drawLines();
  const submit = btn('บันทึกรับเข้า', { ic: 'check', type: 'submit' });
  const form = h('form', { class: 'stack', onsubmit: async e => {
    e.preventDefault();
    if (!lines.length) { toast('เพิ่มสินค้าอย่างน้อย 1 รายการ', 'warn'); return; }
    if (source === 'return' && !project.value) { project.focus(); toast('เลือกโครงการที่คืนของ', 'warn'); return; }
    await busy(submit, async () => {
      const r = await ctx.api('POST', '/api/admin/receipts', { source, location_id: location.value, supplier_id: source === 'purchase' ? supplier.value : '', project_id: source === 'return' ? project.value : '',
        date: date.value, evidence: evidence.value, note: note.value, token, lines: lines.map(l => ({ product_id: l.p.id, qty: Number(l.qty.value), unit_cost: cost ? l.cost.value : '' })) });
      ctx.dirty(); toast('รับเข้าแล้ว ' + r.id); ctx.go('#/receive');
    });
  } },
    card('ประเภทการรับ', h('div', { class: 'form' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'ประเภท' }, segBtns), hint,
      h('div', { class: 'cols' }, field('เข้าที่จุดเก็บ', location), field('วันที่รับ', date)), h('div', { class: 'cols' }, supF, projF),
      h('div', { class: 'cols' }, field('หมายเหตุ / เลขที่บิล', note), field('ลิงก์หลักฐาน', evidence)))),
    card('รายการรับเข้า', h('div', { class: 'stack' }, productPicker(look.products, { onPick: add }), linesBox)),
    h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, submit));
  return h('div', null, pageHead('รับของเข้า', 'ทุกการรับเข้าเป็นเอกสาร RC- ย้อนตรวจได้ในประวัติสินค้า'), h('div', { class: 'grid side-r' }, form,
    card('รับเข้าล่าสุด', recent.length ? h('div', { class: 'list' }, recent.slice(0, 12).map(r => h('button', { class: 'li', type: 'button', style: { width: '100%', textAlign: 'left', background: 'none', border: 0, borderTop: '1px solid var(--line-2)', cursor: 'pointer' }, onclick: () => docSheet(ctx, r) },
      h('div', { class: 't' }, h('b', null, r.doc_no + ' · ' + SOURCE[r.source]), h('small', null, dateTh(r.date) + ' · ' + r.location_name + ' · ' + r.lines + ' รายการ' + (r.supplier_name ? ' · ' + r.supplier_name : ''))),
      cost && r.cost_total ? h('span', { class: 'mono nowrap' }, baht(r.cost_total)) : icon('chevron-right')))) : empty('package', 'ยังไม่มีการรับเข้า'))));
}
async function docSheet(ctx, r) {
  const rows = await ctx.api('GET', '/api/admin/movements?doc=' + encodeURIComponent(r.doc_no));
  sheet(r.doc_no, h('div', { class: 'stack' }, h('p', { class: 'muted' }, SOURCE[r.source] + ' · ' + dateTh(r.date) + ' · ' + r.location_name + ' · โดย ' + r.responsible),
    table([{ title: 'สินค้า', get: m => m.product_name }, { title: 'จำนวน', cls: 'r', get: m => qty(m.qty) + ' ' + m.unit },
      ...(ctx.can('cost:view') ? [{ title: 'ทุน/หน่วย', cls: 'r', get: m => m.unit_cost == null ? '' : money(m.unit_cost) }] : [])], rows, { onRow: m => ctx.go('#/stock/' + m.product_id) })));
}
