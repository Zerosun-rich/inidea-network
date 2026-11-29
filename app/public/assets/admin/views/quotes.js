// ใบเสนอราคา: ร่าง → ส่งแล้ว (รอลูกค้าตอบ) → อนุมัติ / ยกเลิก. ดูตัวอย่างหน้า A4 ก่อนพิมพ์หรือบันทึก PDF.
import { h, icon, btn, card, quoteBadge, badge, tabs, table, field, input, select, textarea, toast, sheet, confirmBox, busy, pageHead, empty, productPicker, money, baht, qty, dateTh, today, ago, newToken } from '../ui.js';

const TABS = [['ร่าง', 'ร่าง'], ['ส่งแล้ว', 'รอลูกค้าตอบ'], ['อนุมัติ', 'อนุมัติแล้ว'], ['ยกเลิก', 'ยกเลิก'], ['', 'ทั้งหมด']];
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
let guard = null; // unsaved changes in the editor
window.addEventListener('beforeunload', e => { if (guard && guard()) { e.preventDefault(); e.returnValue = ''; } });
export const isDirty = () => !!(guard && guard());
export const clearGuard = () => { guard = null; };

export async function list(ctx) {
  ctx.title('ใบเสนอราคา');
  const all = await ctx.api('GET', '/api/admin/quotes');
  let tab = all.some(q => q.status === 'ส่งแล้ว') ? 'ส่งแล้ว' : '', q = '';
  const box = h('div');
  const draw = () => {
    const rows = all.filter(x => (!tab || x.status === tab) && (!q || [x.id, x.customer_name, x.project_name].join(' ').toLowerCase().includes(q)));
    box.replaceChildren(tabs(TABS.map(([k, l]) => [k, l, all.filter(x => !k || x.status === k).length]), tab, k => { tab = k; draw(); }),
      table([
        { title: 'เลขที่', get: x => h('span', { class: 'nowrap' }, x.id) },
        { title: 'ลูกค้า / โครงการ', get: x => h('div', null, x.customer_name, x.project_name ? h('div', { class: 'muted', style: { fontSize: '13px' } }, x.project_name) : null) },
        { title: 'ยอดสุทธิ', cls: 'r', get: x => h('b', { class: 'mono' }, money(x.net)) },
        { title: 'สถานะ', get: x => quoteBadge(x.status) },
        { title: 'วันที่', get: x => h('span', { class: 'nowrap' }, dateTh(x.date)) },
        { title: 'ยืนราคาถึง', get: x => h('span', { class: 'nowrap ' + (x.status === 'ส่งแล้ว' && x.valid_until < today() ? 'badge err' : '') }, dateTh(x.valid_until)) }
      ], rows, { onRow: x => ctx.go('#/quotes/' + x.id), emptyText: 'ไม่มีใบเสนอราคาในสถานะนี้' }));
  };
  draw();
  return h('div', null, pageHead('ใบเสนอราคา', 'ส่งแล้ว = รอลูกค้าตอบ · ลูกค้าอนุมัติแล้วโครงการจะเป็น "รอติดตั้ง"', ctx.can('quotes:edit') ? btn('สร้างใบเสนอราคา', { ic: 'plus', onclick: () => createDialog(ctx) }) : null),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), input({ type: 'search', placeholder: 'ค้นหาเลขที่ ลูกค้า โครงการ', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } }))),
    card(null, box));
}

/** New quotation: pick (or quickly add) the customer, optionally the project, then open the editor. */
export async function createDialog(ctx, preset = {}) {
  const look = await ctx.look(true);
  const token = newToken();
  const cust = select([['', '— เลือกลูกค้า —'], ...look.customers.map(c => [c.id, c.id + ' · ' + c.name]), ['__new', '+ ลูกค้าใหม่']], preset.customer_id || '');
  const proj = select([['', '— ไม่ผูกโครงการ —']], '');
  const newName = input({ maxlength: 160, placeholder: 'ชื่อบุคคล / บริษัท' }), newPhone = input({ type: 'tel', maxlength: 20, placeholder: '08x-xxx-xxxx' });
  const newBox = h('div', { class: 'cols', hidden: true }, field('ชื่อลูกค้าใหม่', newName, { req: true }), field('โทรศัพท์', newPhone));
  const fill = () => {
    newBox.hidden = cust.value !== '__new';
    const ps = look.projects.filter(p => p.customer_id === cust.value);
    proj.replaceChildren(h('option', { value: '' }, '— ไม่ผูกโครงการ —'), ...ps.map(p => h('option', { value: p.id, selected: p.id === preset.project_id }, p.id + ' · ' + p.name)));
  };
  cust.addEventListener('change', fill); fill();
  const go = btn('สร้างและเริ่มใส่รายการ', { onclick: () => busy(go, async () => {
    let customer_id = cust.value;
    if (!customer_id) { cust.focus(); throw new Error('เลือกลูกค้าก่อน'); }
    if (customer_id === '__new') customer_id = (await ctx.api('POST', '/api/admin/customers', { name: newName.value, phone: newPhone.value })).id;
    const r = await ctx.api('POST', '/api/admin/quotes', { customer_id, project_id: proj.value, token });
    ctx.dirty(); s.close(); ctx.go('#/quotes/' + r.id);
  }) });
  const s = sheet('สร้างใบเสนอราคา', h('div', { class: 'form' }, field('ลูกค้า', cust, { req: true }), newBox, field('โครงการ / หน้างาน', proj, { hint: 'ผูกโครงการเพื่อให้สถานะงานเดินตามใบเสนอราคา' })),
    { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), go] });
}

export async function editor(ctx, id) {
  ctx.title(id);
  const [q, look] = await Promise.all([ctx.api('GET', '/api/admin/quotes/' + id), ctx.look(true)]);
  const draft = q.status === 'ร่าง' && ctx.can('quotes:edit'), cost = ctx.can('cost:view');
  let dirty = false;
  guard = () => dirty;
  const mark = () => { dirty = true; state.textContent = 'ยังไม่ได้บันทึก'; state.className = 'badge warn'; drawTotals(); };
  const state = h('span', { class: 'muted' }, '');

  /* header fields */
  const cust = select(look.customers.map(c => [c.id, c.name]), q.customer_id, { disabled: !draft });
  const proj = select([], '', { disabled: !draft });
  const fillProj = () => proj.replaceChildren(h('option', { value: '' }, '— ไม่ผูกโครงการ —'), ...look.projects.filter(p => p.customer_id === cust.value).map(p => h('option', { value: p.id, selected: p.id === q.project_id }, p.id + ' · ' + p.name)));
  fillProj();
  cust.addEventListener('change', () => { fillProj(); mark(); });
  const date = input({ type: 'date', value: q.date, disabled: !draft }), valid = input({ type: 'date', value: q.valid_until, disabled: !draft });
  const vat = select([['0.07', 'VAT 7%'], ['0', 'ไม่มี VAT']], String(q.vat_rate), { disabled: !draft });
  const terms = textarea({ rows: 2, value: q.payment_terms, maxlength: 300, disabled: !draft }), note = textarea({ rows: 2, value: q.note, maxlength: 1000, disabled: !draft, placeholder: 'เช่น ระยะเวลาติดตั้ง 3 วัน' });
  [proj, date, valid, vat, terms, note].forEach(x => x.addEventListener('input', mark));

  /* lines */
  const lines = q.lines.map(l => ({ ...l }));
  const linesBox = h('div', { class: 'lines' });
  const totalsBox = h('div', { class: 'totals' });
  const drawTotals = () => {
    const sub = r2(lines.reduce((a, l) => a + r2(Number(l.qty) * Number(l.unit_price)), 0)), net = r2(sub * (1 + Number(vat.value))), v = r2(net - sub);
    totalsBox.replaceChildren(...[h('div', null, h('span', null, 'รวมเป็นเงิน'), h('span', null, money(sub))), h('div', null, h('span', null, Number(vat.value) ? 'VAT ' + Math.round(Number(vat.value) * 100) + '%' : 'ไม่มี VAT'), h('span', null, money(v))),
      h('div', { class: 'net' }, h('span', null, 'ยอดสุทธิ'), h('span', null, baht(net))), dirty ? h('small', { class: 'muted' }, 'ยังไม่ได้บันทึก — ยอดจริงคำนวณใหม่ที่เซิร์ฟเวอร์เมื่อบันทึก') : null].filter(Boolean));
  };
  const drawLines = () => {
    if (!draft) {
      linesBox.replaceChildren(table([
        { title: '#', get: l => l.seq }, { title: 'รายละเอียด', get: l => h('div', null, l.description, h('div', { class: 'muted', style: { fontSize: '12.5px' } }, l.kind + (l.product_id ? ' · ' + l.product_id : ''))) },
        { title: 'จำนวน', cls: 'r', get: l => qty(l.qty) + ' ' + l.unit }, { title: 'ราคา/หน่วย', cls: 'r', get: l => money(l.unit_price) }, { title: 'จำนวนเงิน', cls: 'r', get: l => h('b', null, money(l.amount)) }], lines, { emptyText: 'ไม่มีรายการ' }));
      return;
    }
    linesBox.replaceChildren(...lines.map((l, i) => {
      const upd = (k, el) => el.addEventListener('input', () => { l[k] = el.value; amt.textContent = money(r2(Number(l.qty) * Number(l.unit_price))); mark(); });
      const desc = textarea({ rows: 1, value: l.description, maxlength: 400, 'aria-label': 'รายละเอียด' }); upd('description', desc);
      const qn = input({ type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: l.qty, 'aria-label': 'จำนวน' }); upd('qty', qn);
      const un = input({ value: l.unit, maxlength: 20, 'aria-label': 'หน่วย' }); upd('unit', un);
      const pr = input({ type: 'number', inputmode: 'decimal', min: '0', step: '0.01', value: l.unit_price, 'aria-label': 'ราคาต่อหน่วย' }); upd('unit_price', pr);
      const amt = h('b', { class: 'mono' }, money(r2(Number(l.qty) * Number(l.unit_price))));
      const kind = select(look.lists.kind, l.kind, { 'aria-label': 'ประเภทรายการ', onchange: e => { l.kind = e.target.value; mark(); } });
      return h('div', { class: 'line' },
        h('div', { class: 'line-top' }, h('span', { class: 'muted mono' }, String(i + 1)), h('div', { class: 't' }, desc, l.product_id ? h('small', null, l.product_id) : null),
          btn('', { kind: 'ghost', size: 'sm', ic: 'trash-2', title: 'ลบรายการ', onclick: () => { lines.splice(i, 1); mark(); drawLines(); } })),
        h('div', { class: 'line-f' }, field('ประเภท', kind), field('จำนวน', qn), field('หน่วย', un), field('ราคา/หน่วย', pr), h('div', { class: 'field' }, h('label', null, 'จำนวนเงิน'), amt)));
    }));
    if (!lines.length) linesBox.append(h('div', { class: 'note-box' }, 'เพิ่มอุปกรณ์จากรายการสินค้า หรือเพิ่มค่าแรง/บริการ'));
  };
  const addProduct = productPicker(look.products, { showPrice: ctx.can('price:view'), placeholder: 'เพิ่มอุปกรณ์ — ค้นหาชื่อ / รหัส', onPick: p => {
    lines.push({ product_id: p.id, description: p.name, unit: p.unit, qty: 1, unit_price: p.price_ref ?? 0, kind: 'อุปกรณ์' }); mark(); drawLines();
  } });
  const addLabour = btn('ค่าแรง / บริการ', { kind: 'outline', ic: 'plus', onclick: () => { lines.push({ product_id: null, description: '', unit: 'จุด', qty: 1, unit_price: 0, kind: 'ค่าแรง' }); mark(); drawLines(); setTimeout(() => linesBox.querySelector('.line:last-child textarea').focus(), 20); } });

  const body = () => ({ customer_id: cust.value, project_id: proj.value, date: date.value, valid_until: valid.value, vat_rate: vat.value, payment_terms: terms.value, note: note.value,
    lines: lines.map(l => ({ product_id: l.product_id || '', description: l.description, unit: l.unit, qty: Number(l.qty), unit_price: Number(l.unit_price), kind: l.kind })) });
  const save = async () => { await ctx.api('PUT', '/api/admin/quotes/' + id, body()); dirty = false; ctx.dirty(); };
  const setStatus = async (status, msg) => { await ctx.api('POST', `/api/admin/quotes/${id}/status`, { status }); ctx.dirty(); toast(msg); dirty = false; ctx.go('#/quotes/' + id); };
  const actions = [];
  if (draft) {
    const sv = btn('บันทึก', { ic: 'check', onclick: () => busy(sv, async () => { await save(); toast('บันทึกแล้ว'); ctx.go('#/quotes/' + id); }) });
    actions.push(sv);
  }
  actions.push(btn('ดูตัวอย่าง / PDF', { kind: 'outline', ic: 'printer', onclick: async () => { if (draft && dirty) { await busy(null, save); } preview(id); } }));
  if (draft) actions.push(btn('ส่งให้ลูกค้าแล้ว', { kind: 'dark', ic: 'send', onclick: async () => {
    if (!(await confirmBox('ส่ง ' + id + ' ให้ลูกค้าแล้ว?', 'หลังจากนี้แก้ไขไม่ได้จนกว่าจะกด "กลับเป็นร่าง" — ชื่อลูกค้าบนเอกสารจะถูกบันทึกตามวันนี้', { ok: 'ยืนยันส่งแล้ว' }))) return;
    await busy(null, async () => { if (dirty) await save(); await setStatus('ส่งแล้ว', 'บันทึกว่าส่งแล้ว — อยู่ในรายการรอลูกค้าตอบ'); });
  } }));
  if (q.status === 'ส่งแล้ว' && ctx.can('quotes:edit')) actions.push(
    btn('ลูกค้าอนุมัติ', { kind: 'ok', ic: 'circle-check', onclick: async () => { if (await confirmBox('ลูกค้าอนุมัติ ' + id + '?', q.project_id ? 'โครงการ ' + q.project_name + ' จะเปลี่ยนเป็น "รอติดตั้ง"' : '', { ok: 'ลูกค้าอนุมัติ', kind: 'ok' })) await busy(null, () => setStatus('อนุมัติ', 'ลูกค้าอนุมัติแล้ว')); } }),
    btn('กลับเป็นร่าง', { kind: 'outline', ic: 'pencil', onclick: () => busy(null, () => setStatus('ร่าง', 'กลับเป็นร่างแล้ว แก้ไขได้')) }));
  if (['ร่าง', 'ส่งแล้ว'].includes(q.status) && ctx.can('quotes:edit')) actions.push(btn('ยกเลิกใบนี้', { kind: 'ghost', ic: 'circle-x', onclick: async () => { if (await confirmBox('ยกเลิก ' + id + '?', 'ใช้เมื่อลูกค้าปฏิเสธหรือไม่ใช้ใบนี้แล้ว', { ok: 'ยกเลิกใบเสนอราคา', kind: 'danger' })) await busy(null, () => setStatus('ยกเลิก', 'ยกเลิกแล้ว')); } }));
  if (ctx.can('quotes:edit')) actions.push(btn('คัดลอกเป็นฉบับใหม่', { kind: 'ghost', ic: 'copy', onclick: () => busy(null, async () => { const r = await ctx.api('POST', `/api/admin/quotes/${id}/copy`, {}); ctx.dirty(); toast('สร้าง ' + r.id + ' (ร่าง) แล้ว'); ctx.go('#/quotes/' + r.id); }) }));

  drawLines(); drawTotals();
  const info = [q.author_name ? 'ผู้เสนอ ' + q.author_name : '', q.sent_at ? 'ส่งเมื่อ ' + ago(q.sent_at) : '', q.status === 'ส่งแล้ว' && q.valid_until < today() ? 'เกินวันยืนราคาแล้ว' : ''].filter(Boolean).join(' · ');
  return h('div', null,
    h('a', { class: 'back', href: '#/quotes' }, icon('chevron-left'), 'ใบเสนอราคา'),
    pageHead(q.id, q.customer_name + (q.project_name ? ' · ' + q.project_name : ''), quoteBadge(q.status), state),
    h('div', { class: 'row', style: { marginBottom: '14px' } }, actions),
    info ? h('p', { class: 'muted', style: { marginBottom: '12px' } }, info) : null,
    h('div', { class: 'grid side-r' },
      card('รายการ', h('div', { class: 'stack' }, linesBox, draft ? h('div', { class: 'row' }, h('div', { class: 'grow' }, addProduct), addLabour) : null), { sub: draft ? 'ราคาขายตั้งต้นจากราคาอ้างอิงของสินค้า แก้ได้ทุกบรรทัด' : null }),
      h('div', { class: 'stack' },
        card('สรุปยอด', h('div', { class: 'stack' }, totalsBox, !dirty && q.lines.length ? h('p', { class: 'words' }, '(' + bahtWords(q.net) + ')') : null)),
        cost && q.cost_total != null ? card('กำไรขั้นต้น (เห็นเฉพาะผู้มีสิทธิ์ดูต้นทุน)', h('dl', { class: 'kv' }, h('dt', null, 'ทุนอุปกรณ์'), h('dd', null, money(q.cost_total)), h('dt', null, 'ส่วนต่างก่อน VAT'), h('dd', null, money(q.subtotal - q.cost_total) + ' (' + q.margin + '%)'))) : null,
        card('ข้อมูลเอกสาร', h('div', { class: 'form' }, field('ลูกค้า', cust), field('โครงการ', proj), h('div', { class: 'cols' }, field('วันที่', date), field('ยืนราคาถึง', valid)), field('ภาษี', vat),
          field('เงื่อนไขการชำระเงิน', terms), field('หมายเหตุบนเอกสาร', note))))));
}
function preview(id) {
  const frame = h('iframe', { class: 'preview', src: '/admin/quotes/' + encodeURIComponent(id) + '/print', title: 'ตัวอย่างใบเสนอราคา ' + id });
  sheet('ตัวอย่าง ' + id, h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'ตรวจความถูกต้องก่อนส่ง — กด "เปิดหน้าพิมพ์" แล้วเลือก บันทึกเป็น PDF'), frame),
    { wide: true, actions: [btn('เปิดหน้าพิมพ์', { ic: 'external-link', href: '/admin/quotes/' + encodeURIComponent(id) + '/print' })] }).el.querySelector('.sheet-f a').setAttribute('target', '_blank');
}
/* the same Thai baht text as the printed document (for the summary card) */
const D = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
const u6 = n => { let o = ''; const s = String(n); for (let i = 0; i < s.length; i++) { const d = +s[i], p = s.length - 1 - i; if (!d) continue; o += p === 0 && d === 1 && s.length > 1 ? 'เอ็ด' : p === 1 && d === 2 ? 'ยี่' : p === 1 && d === 1 ? '' : D[d]; o += P[p]; } return o; };
const words = n => { if (!n) return 'ศูนย์'; const g = []; while (n > 0) { g.unshift(n % 1e6); n = Math.floor(n / 1e6); } return g.map((x, i) => (x ? (i > 0 && x === 1 ? 'เอ็ด' : u6(x)) : '') + (i < g.length - 1 ? 'ล้าน' : '')).join(''); };
function bahtWords(a) { const v = r2(a), b = Math.floor(v), s = Math.round((v - b) * 100); if (!b && !s) return 'ศูนย์บาทถ้วน'; return (b ? words(b) + 'บาท' : '') + (s ? words(s) + 'สตางค์' : 'ถ้วน'); }
