// อุปกรณ์ติดตั้ง: S/N, where it was installed, who installed it, warranty end — look up a device when a customer calls.
import { h, icon, btn, card, badge, tabs, table, field, input, select, textarea, toast, sheet, busy, pageHead, empty, dateTh, today, productPicker } from '../ui.js';

const TABS = { all: '', soon: 'ใกล้หมดประกัน', claim: 'ส่งเคลม' };
const canEdit = ctx => ctx.can('req:create') || ctx.can('products:edit');
const remember = (k, v) => { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch { return null; } };

/** Warranty as a badge plus the end date / days left. */
export function warrantyCell(r) {
  if (!r.warranty) return h('span', { class: 'muted' }, 'ไม่ระบุ');
  const left = r.days_left < 0 ? 'หมดเมื่อ ' + dateTh(r.warranty_end) : r.days_left === 0 ? 'หมดวันนี้' : 'ถึง ' + dateTh(r.warranty_end) + (r.days_left <= 30 ? ' · อีก ' + r.days_left + ' วัน' : '');
  return h('div', null, badge(r.warranty), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, left));
}

export async function list(ctx, tabKey) {
  ctx.title('อุปกรณ์ติดตั้ง');
  const [all, look] = await Promise.all([ctx.api('GET', '/api/admin/installs'), ctx.look()]);
  const start = tabKey === 'soon' ? 'w:ใกล้หมดประกัน' : tabKey === 'claim' ? 's:ส่งเคลม' : tabKey === 'all' ? '' : remember('ini-ins-tab') ?? '';
  let tab = start, q = '';
  const match = (r, k) => !k || (k.startsWith('w:') ? r.warranty === k.slice(2) && r.status !== 'ถอดคืน' : r.status === k.slice(2));
  const TAB_LIST = [['', 'ทั้งหมด'], ['w:ในประกัน', 'ในประกัน'], ['w:ใกล้หมดประกัน', 'ใกล้หมดประกัน'], ['w:หมดประกัน', 'หมดประกัน'], ['s:ส่งเคลม', 'ส่งเคลม'], ['s:ถอดคืน', 'ถอดคืน']];
  const box = h('div');
  const draw = () => {
    const rows = all.filter(r => match(r, tab) && (!q || [r.id, r.serial, r.product_id, r.product_name, r.brand, r.model, r.project_id, r.project_name, r.customer_name, r.spot].join(' ').toLowerCase().includes(q)));
    box.replaceChildren(tabs(TAB_LIST.map(([k, l]) => [k, l, all.filter(r => match(r, k)).length]), tab, k => { tab = k; remember('ini-ins-tab', k); draw(); }),
      table(cols(), rows, { onRow: r => installSheet(ctx, look, { cur: r }), emptyText: all.length ? 'ไม่พบอุปกรณ์ที่ค้นหา' : 'ยังไม่มีอุปกรณ์ที่บันทึก — กด "บันทึก S/N" หลังติดตั้งเสร็จ' }));
  };
  draw();
  const search = input({ type: 'search', placeholder: 'ค้นหา S/N รุ่น ลูกค้า โครงการ จุดติดตั้ง', 'aria-label': 'ค้นหาอุปกรณ์', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } });
  return h('div', null,
    pageHead('อุปกรณ์ที่ติดตั้ง', 'S/N · จุดติดตั้ง · วันสิ้นสุดประกัน — ลูกค้าแจ้งเสีย ค้นจาก S/N ได้ทันที',
      canEdit(ctx) ? btn('บันทึก S/N', { ic: 'plus', onclick: () => installSheet(ctx, look, {}) }) : null),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), search)),
    card(null, box));
}
const cols = ({ project = true } = {}) => [
  { title: 'S/N', get: r => h('div', null, h('b', { class: 'mono' }, r.serial || '—'), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, r.id)) },
  { title: 'อุปกรณ์', get: r => h('div', null, r.product_name, h('div', { class: 'muted', style: { fontSize: '12.5px' } }, [r.product_id, r.brand, r.model].filter(Boolean).join(' · '))) },
  project ? { title: 'ลูกค้า / โครงการ', get: r => h('div', null, r.customer_name, h('div', { class: 'muted', style: { fontSize: '12.5px' } }, r.project_id + ' ' + r.project_name + (r.spot ? ' · ' + r.spot : ''))) }
    : { title: 'จุดติดตั้ง', get: r => r.spot },
  { title: 'ติดตั้ง', get: r => h('div', { class: 'nowrap' }, dateTh(r.install_date), r.tech_name ? h('div', { class: 'muted', style: { fontSize: '12.5px' } }, r.tech_name) : null) },
  { title: 'ประกัน', get: warrantyCell },
  { title: 'สถานะ', get: r => badge(r.status) }
];

/** Card on the project page: what was installed on this job. */
export function projectCard(ctx, p, look) {
  const add = canEdit(ctx) && ctx.can('stock:view') && p.status !== 'ยกเลิก' ? btn('บันทึก S/N', { kind: 'ghost', size: 'sm', ic: 'plus', onclick: () => installSheet(ctx, look, { project_id: p.id, back: '#/projects/' + p.id }) }) : null;
  const rows = p.installs || [];
  return card('อุปกรณ์ที่ติดตั้ง (S/N)', rows.length ? table(cols({ project: false }), rows, { onRow: ctx.can('stock:view') ? r => installSheet(ctx, look, { cur: r, back: '#/projects/' + p.id }) : null })
    : empty('shield-check', 'ยังไม่ได้บันทึก S/N', 'บันทึกเลขประจำเครื่องหลังติดตั้ง เพื่อเช็กประกันเมื่อลูกค้าแจ้งปัญหา'), { action: add, sub: rows.length ? rows.length + ' เครื่อง' : '' });
}

const MONTHS = [['', '— เลือก —'], ['0', 'ไม่มีประกัน'], ['3', '3 เดือน'], ['6', '6 เดือน'], ['12', '1 ปี'], ['24', '2 ปี'], ['36', '3 ปี'], ['60', '5 ปี'], ['custom', 'กำหนดวันเอง']];

/** Add (several S/N at once) or edit one device. Read-only details for people who may only look. */
export function installSheet(ctx, look, { cur = null, project_id = '', back = '' } = {}) {
  const edit = canEdit(ctx), v = cur || {};
  if (!edit) {
    sheet((v.serial ? 'S/N ' + v.serial : v.id), h('dl', { class: 'kv' },
      h('dt', null, 'อุปกรณ์'), h('dd', null, v.product_name + ' (' + v.product_id + ')'), h('dt', null, 'ลูกค้า'), h('dd', null, v.customer_name + (v.customer_phone ? ' · ' + v.customer_phone : '')),
      h('dt', null, 'โครงการ'), h('dd', null, h('a', { href: '#/projects/' + v.project_id }, v.project_id + ' ' + v.project_name)), h('dt', null, 'จุดติดตั้ง'), h('dd', null, v.spot || '—'),
      h('dt', null, 'ติดตั้ง'), h('dd', null, dateTh(v.install_date) + (v.tech_name ? ' · ' + v.tech_name : '')), h('dt', null, 'ประกัน'), h('dd', null, warrantyCell(v)),
      h('dt', null, 'สถานะ'), h('dd', null, badge(v.status)), v.req_doc_no ? [h('dt', null, 'ใบเบิก'), h('dd', null, v.req_doc_no)] : null,
      v.link ? [h('dt', null, 'รูป / ผลทดสอบ'), h('dd', null, h('a', { href: v.link, target: '_blank', rel: 'noopener noreferrer' }, 'เปิดลิงก์'))] : null));
    return;
  }
  const projects = look.projects.slice();
  if (cur && !projects.some(p => p.id === cur.project_id)) projects.unshift({ id: cur.project_id, name: cur.project_name, customer_name: cur.customer_name });
  const f = {
    project_id: select([['', '— เลือกโครงการ —'], ...projects.map(p => [p.id, p.id + ' · ' + p.name + (p.customer_name ? ' (' + p.customer_name + ')' : '')])], v.project_id || project_id || remember('ini-ins-project') || ''),
    spot: input({ value: v.spot || '', maxlength: 120, placeholder: 'เช่น ประตูหน้า ชั้น 2 / ห้อง Server' }),
    install_date: input({ type: 'date', value: v.install_date || today(), max: today() }),
    tech_id: select([['', '— ไม่ระบุ —'], ...look.employees.map(e => [e.id, e.name])], cur ? v.tech_id || '' : ctx.state.me.employee_id || ''),
    months: select(MONTHS, cur ? (v.warranty_end ? 'custom' : '0') : remember('ini-ins-months') || ''),
    warranty_end: input({ type: 'date', value: v.warranty_end || '' }),
    req_doc_no: input({ value: v.req_doc_no || '', maxlength: 20, placeholder: 'RQ-2611-0001', autocapitalize: 'characters' }),
    status: select(look.lists.install || ['ติดตั้งแล้ว', 'ส่งมอบแล้ว', 'ส่งเคลม', 'ถอดคืน'], v.status || 'ติดตั้งแล้ว'),
    link: input({ type: 'url', value: v.link || '', placeholder: 'https://drive.google.com/…' })
  };
  // product: search box + the chosen one
  let product = cur ? { id: cur.product_id, name: cur.product_name } : null;
  const chosen = h('div', { class: 'muted' });
  const showChosen = () => chosen.replaceChildren(product ? h('span', null, 'เลือก: ', h('b', null, product.name), ' (' + product.id + ')') : 'ยังไม่ได้เลือกสินค้า');
  showChosen();
  const picker = productPicker(look.products, { onPick: p => { product = p; showChosen(); } });
  const endField = field('วันสิ้นสุดประกัน', f.warranty_end);
  const syncEnd = () => { endField.hidden = f.months.value !== 'custom'; };
  f.months.addEventListener('change', syncEnd); syncEnd();
  // several devices at once: one S/N per line (a barcode scanner types the number and Enter)
  const serials = textarea({ rows: 5, maxlength: 9000, placeholder: 'หนึ่งบรรทัดต่อเครื่อง — ใช้เครื่องยิงบาร์โค้ดได้', spellcheck: 'false', autocapitalize: 'characters' });
  const serial = input({ value: v.serial || '', maxlength: 80, spellcheck: 'false', autocapitalize: 'characters' });
  const count = input({ type: 'number', min: 1, max: 100, value: 1, inputmode: 'numeric' });
  const countField = field('จำนวนเครื่อง (ไม่มี S/N)', count);
  const tally = h('small', { class: 'muted' });
  const lines = () => serials.value.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
  const syncCount = () => { const n = lines().length; countField.hidden = n > 0; tally.textContent = n ? n + ' เครื่อง' : 'ไม่มี S/N? เว้นว่างแล้วใส่จำนวนเครื่อง'; };
  serials.addEventListener('input', syncCount); syncCount();
  const save = btn(cur ? 'บันทึก' : 'บันทึกอุปกรณ์', { onclick: () => busy(save, async () => {
    if (!product) { toast('เลือกสินค้าก่อน', 'warn'); return; }
    const w = f.months.value === 'custom' ? { warranty_end: f.warranty_end.value } : { warranty_months: f.months.value, warranty_end: '' };
    const body = { project_id: f.project_id.value, product_id: product.id, spot: f.spot.value, install_date: f.install_date.value, tech_id: f.tech_id.value,
      req_doc_no: f.req_doc_no.value, status: f.status.value, link: f.link.value, ...w };
    if (cur) {
      await ctx.api('PUT', '/api/admin/installs/' + cur.id, { ...body, serial: serial.value });
      toast('บันทึก ' + cur.id + ' แล้ว');
    } else {
      const r = await ctx.api('POST', '/api/admin/installs', { ...body, serials: lines(), count: count.value });
      remember('ini-ins-project', body.project_id); remember('ini-ins-months', f.months.value);
      toast('บันทึกอุปกรณ์ ' + r.ids.length + ' เครื่องแล้ว');
    }
    s.close(); ctx.go(back || location.hash);
  }) });
  const s = sheet(cur ? 'แก้ไข ' + cur.id : 'บันทึกอุปกรณ์ที่ติดตั้ง', h('div', { class: 'form' },
    field('โครงการ / หน้างาน', f.project_id, { req: true }),
    field('สินค้า', h('div', { class: 'stack' }, picker, chosen), { req: true }),
    cur ? field('เลขประจำเครื่อง (S/N)', serial) : h('div', { class: 'field' }, h('label', { for: serials.id = 'f-serials' }, 'เลขประจำเครื่อง (S/N)'), serials, tally),
    cur ? null : countField,
    field('จุดติดตั้ง', f.spot),
    h('div', { class: 'cols' }, field('วันที่ติดตั้ง', f.install_date), field('ช่างผู้ติดตั้ง', f.tech_id)),
    h('div', { class: 'cols' }, field('ประกัน', f.months, { hint: 'นับจากวันที่ติดตั้ง' }), endField),
    h('div', { class: 'cols' }, field('เลขใบเบิก', f.req_doc_no, { hint: 'ไม่บังคับ — ต้องเป็นใบเบิกของโครงการนี้' }), cur ? field('สถานะ', f.status) : h('div')),
    field('ลิงก์รูป / ผลทดสอบ', f.link)),
    { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}
