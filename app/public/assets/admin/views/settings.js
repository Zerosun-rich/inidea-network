// ผลงานหน้าเว็บ · ทีมงาน & บัญชี · ข้อมูลบริษัท (จุดเก็บ ผู้จำหน่าย) · บันทึกการใช้งาน · ส่งออกไปชีต
import { h, icon, btn, card, badge, table, field, input, select, textarea, toast, sheet, confirmBox, busy, pageHead, empty, dt, ago, SERVICE, ROLE } from '../ui.js';

/* ---------- photos of real work for the public site ---------- */
export async function portfolio(ctx) {
  ctx.title('ผลงานหน้าเว็บ');
  const items = await ctx.api('GET', '/api/admin/portfolio');
  return h('div', null, pageHead('ผลงานหน้าเว็บ', 'ภาพงานจริงในหัวข้อ "ผลงานจริง" บนหน้าลูกค้า — รูปถูกย่อและลบข้อมูลตำแหน่ง (GPS) ก่อนอัปโหลด', btn('เพิ่มรูปผลงาน', { ic: 'plus', onclick: () => photoSheet(ctx) })),
    items.length ? h('div', { class: 'photo-grid' }, items.map(p => h('div', { class: 'photo' }, h('img', { src: p.image, alt: p.title, loading: 'lazy' }),
      h('div', { class: 'pb' }, h('b', null, p.title), h('div', { class: 'row' }, badge(SERVICE[p.service], 'info'), p.published ? badge('แสดงบนเว็บ', 'ok') : badge('ซ่อนอยู่', 'muted')),
        p.place ? h('small', { class: 'muted' }, p.place) : null,
        h('div', { class: 'row' }, btn(p.published ? 'ซ่อน' : 'แสดง', { kind: 'outline', size: 'sm', onclick: e => busy(e.currentTarget, async () => { await ctx.api('PUT', '/api/admin/portfolio/' + p.id, { published: !p.published }); ctx.go('#/portfolio'); }) }),
          btn('แก้ไข', { kind: 'ghost', size: 'sm', onclick: () => photoSheet(ctx, p) }),
          btn('', { kind: 'ghost', size: 'sm', ic: 'trash-2', title: 'ลบ', onclick: async () => { if (await confirmBox('ลบ "' + p.title + '"?', 'รูปจะหายจากหน้าเว็บทันที', { ok: 'ลบ', kind: 'danger' })) await busy(null, async () => { await ctx.api('DELETE', '/api/admin/portfolio/' + p.id); toast('ลบแล้ว'); ctx.go('#/portfolio'); }); } }))))))
      : card(null, empty('image', 'ยังไม่มีรูปผลงาน', 'เพิ่มภาพงานจริง 3–6 ภาพต่อบริการ หน้าเว็บจะดูน่าเชื่อถือขึ้นมาก', btn('เพิ่มรูปผลงาน', { ic: 'plus', onclick: () => photoSheet(ctx) }))));
}
/** Re-encode on the device: max 1600 px, JPEG — strips camera EXIF (including GPS) and keeps uploads small. */
function shrink(file) {
  return new Promise((res, rej) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return rej(new Error('รองรับเฉพาะรูป JPEG, PNG หรือ WebP'));
    if (file.size > 25 * 1024 * 1024) return rej(new Error('ไฟล์ใหญ่เกินไป'));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('เปิดรูปนี้ไม่ได้')); };
    img.src = url;
  });
}
function photoSheet(ctx, p) {
  const v = p || {};
  const service = select(Object.entries(SERVICE), v.service || 'cctv'), title = input({ value: v.title || '', maxlength: 120, placeholder: 'เช่น กล้อง 8 จุด รีสอร์ทริมทะเล' });
  const place = input({ value: v.place || '', maxlength: 120, placeholder: 'เช่น อ.เกาะสมุย' }), caption = textarea({ rows: 2, value: v.caption || '', maxlength: 300 });
  const file = input({ type: 'file', accept: 'image/jpeg,image/png,image/webp' }), prev = h('img', { alt: '', hidden: !p, src: v.image || null, style: { width: '100%', borderRadius: '10px', aspectRatio: '4 / 3', objectFit: 'cover' } });
  let data = null;
  file.addEventListener('change', async () => { if (!file.files[0]) return; try { data = await shrink(file.files[0]); prev.src = data; prev.hidden = false; } catch (e) { toast(e.message, 'err'); file.value = ''; } });
  const save = btn(p ? 'บันทึก' : 'อัปโหลด', { onclick: () => busy(save, async () => {
    if (p) await ctx.api('PUT', '/api/admin/portfolio/' + p.id, { service: service.value, title: title.value, place: place.value, caption: caption.value });
    else { if (!data) throw new Error('เลือกรูปก่อน'); await ctx.api('POST', '/api/admin/portfolio', { service: service.value, title: title.value, place: place.value, caption: caption.value, image: data }); }
    s.close(); toast('บันทึกแล้ว'); ctx.go('#/portfolio');
  }) });
  const s = sheet(p ? 'แก้ไขผลงาน' : 'เพิ่มรูปผลงาน', h('div', { class: 'form' }, p ? null : field('รูปภาพ', file, { req: true, hint: 'ภาพงานจริงของบริษัท ไม่ใส่หน้าคนหรือข้อมูลลูกค้าที่ไม่ได้ขออนุญาต' }), prev,
    h('div', { class: 'cols' }, field('บริการ', service), field('สถานที่', place)), field('ชื่อผลงาน', title, { req: true }), field('คำอธิบายสั้น', caption)),
    { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}

/* ---------- team and accounts ---------- */
const ROLE_HELP = [['owner', 'ทุกอย่าง รวมถึงจัดการบัญชีผู้ใช้'], ['admin', 'อนุมัติใบเบิก ดูต้นทุน ใบเสนอราคา ตั้งค่า (ยกเว้นบัญชีผู้ใช้)'],
  ['sales', 'คำขอสำรวจ ลูกค้า โครงการ ใบเสนอราคา — ไม่เห็นต้นทุน'], ['stock', 'รับของเข้า จ่ายของตามใบเบิก แก้รายการสินค้า — เห็นต้นทุน ไม่เห็นราคาขาย'], ['tech', 'ขอเบิกของ ดูสต็อก — ไม่เห็นราคาและต้นทุน'],
  ['head', 'หัวหน้าทีม (ตั้งที่ระดับของพนักงาน): เพิ่มจากบทบาทเดิม — เห็นงานของลูกทีม และอนุมัติใบเบิกของลูกทีม']];
const teamOf = e => (e.role === 'owner' || e.role === 'admin') && e.level !== 'หัวหน้า' && !e.lead_name ? h('span', { class: 'muted' }, 'ผู้บริหาร') : e.level === 'หัวหน้า' ? badge('หัวหน้า', 'info') : e.lead_name ? h('span', null, 'ลูกน้องของ ' + e.lead_name) : e.level === 'ลูกน้อง' ? h('span', { class: 'muted' }, 'ลูกน้อง (ยังไม่มีหัวหน้า)') : h('span', { class: 'muted' }, 'ยังไม่ระบุ');
/** Who leads whom: one box per หัวหน้า with their ลูกทีม, then the people not in a team yet (owners / managers left out). */
function orgChart(ctx, emps, users) {
  const active = emps.filter(e => e.status === 'ใช้งาน'), heads = active.filter(e => e.level === 'หัวหน้า');
  const bosses = new Set(users.filter(u => u.role === 'owner' || u.role === 'admin').map(u => u.employee_id).concat(emps.filter(e => e.role === 'owner' || e.role === 'admin').map(e => e.id)));
  const loose = active.filter(e => e.level !== 'หัวหน้า' && !heads.some(x => x.id === e.lead_id) && !bosses.has(e.id));
  const chip = e => h('span', { class: 'chip' }, icon('user'), e.name);
  const edit = ctx.can('settings:edit');
  return card('โครงสร้างทีม', h('div', { class: 'org' },
    heads.length ? heads.map(x => { const ms = active.filter(e => e.lead_id === x.id);
      return h('div', { class: 'org-team' }, h('div', { class: 'org-head' }, icon('crown'), h('span', null, x.name), h('span', { class: 'muted' }, (x.duty ? x.duty + ' · ' : '') + 'ลูกทีม ' + ms.length + ' คน'),
        ctx.can('exec:view') ? btn('ดูทีม', { kind: 'ghost', size: 'sm', href: '#/team/' + x.id }) : null),
        h('div', { class: 'org-members' }, ms.length ? ms.map(chip) : h('span', { class: 'muted' }, 'ยังไม่มีลูกทีม'))); })
      : h('p', { class: 'note-box' }, 'ยังไม่มีหัวหน้าทีม — ' + (edit ? 'กดที่ชื่อพนักงานด้านล่าง แล้วตั้ง "ระดับ" เป็นหัวหน้า จากนั้นตั้งลูกน้องให้เลือกหัวหน้าคนนั้น' : 'ให้เจ้าของระบบหรือผู้จัดการตั้งให้')),
    loose.length ? h('div', { class: 'org-team loose' }, h('div', { class: 'org-head' }, icon('users'), h('span', null, 'ยังไม่อยู่ในทีม'), h('span', { class: 'muted' }, loose.length + ' คน')),
      h('div', { class: 'org-members' }, loose.map(chip))) : null),
    { sub: 'หัวหน้าเห็นงานของลูกทีม และอนุมัติใบเบิกของลูกทีมได้ · ผู้จัดการและเจ้าของเห็นทุกทีม' });
}
export async function team(ctx) {
  ctx.title('ทีมงาน & บัญชี');
  const manage = ctx.can('users:manage');
  const [emps, users] = await Promise.all([ctx.api('GET', '/api/admin/employees'), manage ? ctx.api('GET', '/api/admin/users') : Promise.resolve([])]);
  return h('div', null, pageHead('ทีมงาน & บัญชีผู้ใช้', 'หนึ่งคนหนึ่งบัญชี — ห้ามใช้บัญชีร่วมกัน', ctx.can('settings:edit') ? btn('เพิ่มพนักงาน', { kind: 'outline', ic: 'plus', onclick: () => empSheet(ctx, null, emps) }) : null, manage ? btn('เพิ่มบัญชีผู้ใช้', { ic: 'key-round', onclick: () => userSheet(ctx, null, emps) }) : null),
    h('div', { class: 'stack' },
      orgChart(ctx, emps, users),
      manage ? card('บัญชีผู้ใช้', table([
        { title: 'ชื่อผู้ใช้', get: u => u.username }, { title: 'บทบาท', get: u => ROLE[u.role] }, { title: 'พนักงาน', get: u => u.employee_name || '' },
        { title: 'สถานะ', get: u => !u.active ? badge('ปิดใช้', 'muted') : u.locked_until > Date.now() ? badge('ล็อกชั่วคราว', 'err') : u.must_change ? badge('รอตั้งรหัส', 'warn') : badge('ใช้งาน', 'ok') },
        { title: 'เข้าใช้ล่าสุด', get: u => u.last_login ? ago(u.last_login) : 'ยังไม่เคย' }], users, { onRow: u => userSheet(ctx, u, emps) })) : null,
      card('พนักงาน (แท็บ ทีมงาน ในชีต)', table([
        { title: 'รหัส', get: e => e.id }, { title: 'ชื่อ', get: e => e.name }, { title: 'หน้าที่', get: e => e.duty }, { title: 'ทีม', get: teamOf }, { title: 'โทร', get: e => e.phone },
        { title: 'สถานะ', get: e => badge(e.status) }], emps, { onRow: ctx.can('settings:edit') ? e => empSheet(ctx, e, emps) : null })),
      card('สิทธิ์ของแต่ละบทบาท', h('dl', { class: 'kv' }, ROLE_HELP.map(([r, t]) => [h('dt', null, ROLE[r] || 'หัวหน้าทีม'), h('dd', null, t)])))));
}
function empSheet(ctx, e, emps = []) {
  const v = e || {};
  const heads = emps.filter(x => x.level === 'หัวหน้า' && x.status === 'ใช้งาน' && x.id !== v.id);
  const f = { name: input({ value: v.name || '', maxlength: 80 }), duty: input({ value: v.duty || '', maxlength: 60, placeholder: 'เช่น ช่างติดตั้ง' }), phone: input({ type: 'tel', value: v.phone || '', maxlength: 20 }),
    email: input({ type: 'email', value: v.email || '', maxlength: 120 }), status: select(['ใช้งาน', 'พ้นสภาพ'], v.status || 'ใช้งาน'),
    level: select([['ลูกน้อง', 'ลูกน้อง'], ['หัวหน้า', 'หัวหน้า']], v.level || 'ลูกน้อง'),
    lead_id: select([['', '— ไม่มีหัวหน้า —'], ...heads.map(x => [x.id, x.name + (x.duty ? ' · ' + x.duty : '')])], v.lead_id || '') };
  const leadField = field('หัวหน้าของคนนี้', f.lead_id, { hint: heads.length ? 'หัวหน้าจะเห็นงานของคนนี้ และอนุมัติใบเบิกของคนนี้ได้' : 'ยังไม่มีพนักงานระดับหัวหน้า — ตั้งใครสักคนเป็น "หัวหน้า" ก่อน' });
  const showLead = () => { leadField.hidden = f.level.value === 'หัวหน้า'; };
  f.level.addEventListener('change', showLead); showLead();
  const save = btn('บันทึก', { onclick: () => busy(save, async () => {
    await ctx.api(e ? 'PUT' : 'POST', '/api/admin/employees' + (e ? '/' + e.id : ''), Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))); ctx.dirty(); s.close(); toast('บันทึกแล้ว'); ctx.go('#/team');
  }) });
  const s = sheet(e ? 'แก้ไข ' + e.id : 'เพิ่มพนักงาน', h('div', { class: 'form' }, field('ชื่อแสดงผล', f.name, { req: true }), field('หน้าที่', f.duty), h('div', { class: 'cols' }, field('โทรศัพท์งาน', f.phone), field('อีเมลงาน', f.email)),
    h('div', { class: 'cols' }, field('ระดับในทีม', f.level, { hint: 'หัวหน้า = ดูแลลูกทีม เห็นงานและอนุมัติใบเบิกของลูกทีม' }), leadField),
    field('สถานะ', f.status, { hint: 'พ้นสภาพ = ปิดบัญชีผู้ใช้ของคนนี้ทันที' })), { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}
function showSecret(username, password) {
  const box = h('div', { class: 'secret' }, password);
  const s = sheet('รหัสใช้ครั้งเดียว', h('div', { class: 'stack' }, h('p', null, 'ส่งให้ ', h('b', null, username), ' ทางช่องทางส่วนตัว (ไม่โพสต์ในกลุ่ม) — แสดงครั้งเดียว ปิดแล้วดูอีกไม่ได้'), box,
    h('p', { class: 'muted' }, 'เข้าครั้งแรกที่ /admin ระบบจะให้ตั้งรหัสของตัวเองทันที')),
    { actions: [btn('คัดลอก', { kind: 'outline', ic: 'copy', onclick: () => navigator.clipboard.writeText(password).then(() => toast('คัดลอกแล้ว'), () => toast('คัดลอกไม่ได้ ให้กดค้างที่รหัส', 'warn')) }), btn('ปิด', { onclick: () => s.close() })] });
}
function userSheet(ctx, u, emps) {
  const free = emps.filter(e => e.status === 'ใช้งาน' && (!e.username || (u && e.username === u.username)));
  const username = input({ value: u ? u.username : '', maxlength: 40, disabled: !!u, autocapitalize: 'none', placeholder: 'เช่น somchai' });
  const role = select(Object.entries(ROLE).filter(([r]) => r !== 'owner' || ctx.state.me.role === 'owner'), u ? u.role : 'tech');
  const emp = select([['', '— ไม่ผูกพนักงาน —'], ...free.map(e => [e.id, e.id + ' · ' + e.name])], u ? u.employee_id || '' : '');
  const active = h('input', { type: 'checkbox', checked: u ? !!u.active : true });
  const save = btn(u ? 'บันทึก' : 'สร้างบัญชี', { onclick: () => busy(save, async () => {
    if (u) { await ctx.api('PUT', '/api/admin/users/' + u.id, { role: role.value, employee_id: emp.value, active: active.checked }); s.close(); toast('บันทึกแล้ว'); ctx.go('#/team'); }
    else { const r = await ctx.api('POST', '/api/admin/users', { username: username.value, role: role.value, employee_id: emp.value }); s.close(); ctx.go('#/team'); showSecret(r.username, r.password); }
  }) });
  const reset = u ? btn('รีเซ็ตรหัส', { kind: 'outline', ic: 'key-round', onclick: async () => {
    if (!(await confirmBox('รีเซ็ตรหัสของ ' + u.username + '?', 'ทุกเครื่องที่เข้าอยู่จะถูกออกจากระบบ และจะได้รหัสใช้ครั้งเดียวใหม่', { ok: 'รีเซ็ต', kind: 'danger' }))) return;
    await busy(null, async () => { const r = await ctx.api('POST', `/api/admin/users/${u.id}/reset`, {}); ctx.go('#/team'); showSecret(r.username, r.password); });
  } }) : null;
  const s = sheet(u ? 'บัญชี ' + u.username : 'เพิ่มบัญชีผู้ใช้', h('div', { class: 'form' }, field('ชื่อผู้ใช้', username, { req: !u, hint: 'a-z 0-9 . _ - ใช้เข้าสู่ระบบ' }), field('บทบาท', role), field('ผูกกับพนักงาน', emp, { hint: 'ชื่อพนักงานจะขึ้นในใบเบิกและใบเสนอราคา' }),
    u ? h('label', { class: 'row' }, active, 'เปิดใช้บัญชีนี้') : h('p', { class: 'note-box' }, 'ระบบจะสร้างรหัสใช้ครั้งเดียวให้ แล้วบังคับเปลี่ยนเมื่อเข้าครั้งแรก')),
    { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), reset, save].filter(Boolean) });
}

/* ---------- company, locations, suppliers ---------- */
export async function settings(ctx) {
  ctx.title('ข้อมูลบริษัท');
  const [s, locs, sups, emps] = await Promise.all([ctx.api('GET', '/api/admin/settings'), ctx.api('GET', '/api/admin/locations'), ctx.can('products:edit') ? ctx.api('GET', '/api/admin/suppliers') : [], ctx.api('GET', '/api/admin/employees')]);
  const keys = [['company_name', 'ชื่อบนเว็บและเอกสาร', 'input'], ['company_legal', 'ชื่อนิติบุคคล (บนใบเสนอราคา)', 'input'], ['company_tax_id', 'เลขประจำตัวผู้เสียภาษี', 'input'],
    ['company_address', 'ที่อยู่บริษัท', 'textarea'], ['company_phone', 'โทรศัพท์', 'input'], ['company_line', 'LINE', 'input'], ['company_email', 'อีเมล', 'input'], ['service_area', 'พื้นที่ให้บริการ (แสดงบนเว็บ)', 'input'],
    ['vat_rate', 'อัตรา VAT ตั้งต้น', 'vat'], ['quote_valid_days', 'ยืนราคา (วัน)', 'number'], ['payment_terms', 'เงื่อนไขชำระตั้งต้น', 'textarea'], ['quote_footer', 'ข้อความท้ายใบเสนอราคา', 'textarea']];
  const f = {};
  for (const [k, , t] of keys) f[k] = t === 'textarea' ? textarea({ rows: 2, value: s[k] || '', maxlength: 600 }) : t === 'vat' ? select([['0.07', '7%'], ['0', 'ไม่มี VAT']], s[k]) : input({ value: s[k] || '', type: t === 'number' ? 'number' : 'text', maxlength: 160 });
  const save = btn('บันทึกข้อมูลบริษัท', { onclick: () => busy(save, async () => { await ctx.api('PUT', '/api/admin/settings', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))); ctx.dirty(); toast('บันทึกแล้ว — หน้าเว็บและใบเสนอราคาใช้ข้อมูลใหม่ทันที'); }) });
  return h('div', null, pageHead('ข้อมูลบริษัท', 'ใช้บนหน้าเว็บลูกค้าและหัวใบเสนอราคา'),
    h('div', { class: 'grid side-r' },
      card('บริษัท', h('div', { class: 'form' }, h('div', { class: 'cols' }, keys.map(([k, l, t]) => field(l, f[k], { wide: t === 'textarea' }))), h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, save))),
      h('div', { class: 'stack' },
        card('จุดเก็บ (คลัง / รถช่าง)', h('div', { class: 'list' }, locs.map(l => h('button', { class: 'li', type: 'button', style: { width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--line-2)', textAlign: 'left', cursor: 'pointer' }, onclick: () => locSheet(ctx, l, emps) },
          h('div', { class: 't' }, h('b', null, l.id + ' · ' + l.name), h('small', null, [l.keeper_name && 'ผู้ดูแล ' + l.keeper_name, l.active ? '' : 'ปิดใช้'].filter(Boolean).join(' · ') || l.address)), icon('pencil')))),
          { action: btn('เพิ่ม', { kind: 'ghost', size: 'sm', ic: 'plus', onclick: () => locSheet(ctx, null, emps) }) }),
        ctx.can('products:edit') ? card('ผู้จำหน่าย', sups.length ? h('div', { class: 'list' }, sups.map(v => h('button', { class: 'li', type: 'button', style: { width: '100%', background: 'none', border: 0, borderTop: '1px solid var(--line-2)', textAlign: 'left', cursor: 'pointer' }, onclick: () => supSheet(ctx, v) },
          h('div', { class: 't' }, h('b', null, v.id + ' · ' + v.name), h('small', null, [v.contact, v.phone, v.payment_terms].filter(Boolean).join(' · '))), icon('pencil')))) : empty('truck', 'ยังไม่มีผู้จำหน่าย'),
          { action: btn('เพิ่ม', { kind: 'ghost', size: 'sm', ic: 'plus', onclick: () => supSheet(ctx, null) }) }) : null)));
}
function locSheet(ctx, l, emps) {
  const v = l || {};
  const f = { name: input({ value: v.name || '', maxlength: 80, placeholder: 'เช่น รถช่าง 2' }), address: input({ value: v.address || '', maxlength: 300 }),
    keeper_id: select([['', '— ไม่ระบุ —'], ...emps.filter(e => e.status === 'ใช้งาน').map(e => [e.id, e.name])], v.keeper_id || ''), note: input({ value: v.note || '', maxlength: 300 }) };
  const active = h('input', { type: 'checkbox', checked: v.active !== 0 });
  const save = btn('บันทึก', { onclick: () => busy(save, async () => { await ctx.api(l ? 'PUT' : 'POST', '/api/admin/locations' + (l ? '/' + l.id : ''), { ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])), active: active.checked }); ctx.dirty(); s.close(); toast('บันทึกแล้ว'); ctx.go('#/settings'); }) });
  const s = sheet(l ? 'แก้ไข ' + l.id : 'เพิ่มจุดเก็บ', h('div', { class: 'form' }, field('ชื่อคลัง / รถช่าง', f.name, { req: true }), field('ที่ตั้ง', f.address), field('ผู้ดูแล', f.keeper_id), field('หมายเหตุ', f.note),
    l ? h('label', { class: 'row' }, active, 'ใช้งานอยู่') : null), { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}
function supSheet(ctx, v0) {
  const v = v0 || {};
  const keys = [['name', 'ชื่อผู้จำหน่าย'], ['contact', 'ผู้ติดต่อ'], ['phone', 'โทรศัพท์'], ['email', 'อีเมล'], ['tax_id', 'เลขผู้เสียภาษี'], ['payment_terms', 'เงื่อนไขชำระ'], ['claim_channel', 'ช่องทางเคลม'], ['address', 'ที่อยู่']];
  const f = Object.fromEntries(keys.map(([k]) => [k, k === 'address' ? textarea({ rows: 2, value: v[k] || '', maxlength: 400 }) : input({ value: v[k] || '', maxlength: 160 })]));
  const save = btn('บันทึก', { onclick: () => busy(save, async () => { await ctx.api(v0 ? 'PUT' : 'POST', '/api/admin/suppliers' + (v0 ? '/' + v0.id : ''), Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))); ctx.dirty(); s.close(); toast('บันทึกแล้ว'); ctx.go('#/settings'); }) });
  const s = sheet(v0 ? 'แก้ไข ' + v0.id : 'เพิ่มผู้จำหน่าย', h('div', { class: 'form' }, h('div', { class: 'cols' }, keys.map(([k, l]) => field(l, f[k], { req: k === 'name', wide: k === 'address' })))),
    { actions: [btn('ยกเลิก', { kind: 'outline', onclick: () => s.close() }), save] });
}

/* ---------- audit log ---------- */
export async function audit(ctx) {
  ctx.title('บันทึกการใช้งาน');
  const rows = await ctx.api('GET', '/api/admin/audit?limit=400');
  let q = '';
  const box = h('div');
  const draw = () => box.replaceChildren(table([
    { title: 'เวลา', get: a => h('span', { class: 'nowrap' }, dt(a.at)) }, { title: 'ผู้ใช้', get: a => a.username }, { title: 'การกระทำ', get: a => a.action },
    { title: 'รายการ', get: a => a.entity_id || '' }, { title: 'รายละเอียด', get: a => h('span', { class: 'muted' }, a.detail) }, { title: 'IP', get: a => h('span', { class: 'muted' }, a.ip) }
  ], rows.filter(a => !q || [a.username, a.action, a.entity_id, a.detail].join(' ').toLowerCase().includes(q)), { emptyText: 'ไม่พบรายการ' }));
  draw();
  return h('div', null, pageHead('บันทึกการใช้งาน', 'ทุกการเปลี่ยนแปลงถูกบันทึก: ใคร ทำอะไร เมื่อไร จากที่ไหน (400 รายการล่าสุด)'),
    h('div', { class: 'toolbar' }, h('div', { class: 'search-in search' }, icon('search'), input({ type: 'search', placeholder: 'ค้นหา ผู้ใช้ การกระทำ เลขที่', oninput: e => { q = e.target.value.trim().toLowerCase(); draw(); } }))),
    card(null, box));
}

/* ---------- export to the company sheet ---------- */
export async function exportView(ctx) {
  ctx.title('ชีตบริษัท');
  const [tabsList, sync] = await Promise.all([ctx.api('GET', '/api/admin/export'), ctx.api('GET', '/api/admin/sync')]);
  const csv = card('ไฟล์ CSV (สำรอง)', table([{ title: 'แท็บ', get: t => t.tab }, { title: 'แถว', cls: 'r', get: t => t.rows }, { title: 'คอลัมน์', cls: 'r', get: t => t.columns },
    { title: '', cls: 'r', get: t => h('a', { class: 'btn outline sm', href: '/api/admin/export/' + encodeURIComponent(t.tab) + '.csv', download: 'IN IDEA NETWORK - ' + t.tab + '.csv' }, icon('download'), 'CSV') }], tabsList));
  const sendAll = label => { const b = btn(label, { kind: 'outline', ic: 'send', onclick: () => busy(b, async () => {
    const r = await ctx.api('POST', '/api/admin/sync', {}); toast('ส่งแล้ว ' + r.tabs.length + ' แท็บ (' + r.tabs.reduce((a, t) => a + t.rows, 0) + ' แถว)'); ctx.go('#/export'); }) }); return b; };
  let link;
  if (sync.mode === 'bridge') {
    const off = btn('ยกเลิกการเชื่อม', { kind: 'ghost', ic: 'circle-x', onclick: async () => {
      if (await confirmBox('ยกเลิกการเชื่อมชีต?', 'ระบบจะหยุดส่งข้อมูลไปชีต ข้อมูลที่อยู่ในชีตแล้วยังอยู่ครบ', { ok: 'ยกเลิกการเชื่อม', kind: 'danger' }))
        await busy(null, async () => { await ctx.api('POST', '/api/admin/sheet/unlink', {}); toast('ยกเลิกการเชื่อมแล้ว'); ctx.go('#/export'); });
    } });
    link = card('เชื่อมกับชีตบริษัทแล้ว', h('div', { class: 'stack' },
      h('div', { class: 'row' }, badge(sync.last_error ? 'มีปัญหา' : 'ทำงานอยู่', sync.last_error ? 'err' : 'ok'), h('b', null, sync.sheet || 'Google Sheet')),
      h('dl', { class: 'kv' }, h('dt', null, 'เชื่อมเมื่อ'), h('dd', null, dt(sync.linked_at)), h('dt', null, 'ส่งล่าสุด'), h('dd', null, sync.last_sync ? ago(sync.last_sync) : '—')),
      sync.last_error ? h('p', { class: 'note-box' }, sync.last_error) : null,
      h('p', { class: 'muted' }, 'บันทึกครั้งใดก็ตาม ระบบส่งส่วนที่เปลี่ยนไปชีตภายในไม่กี่วินาที และส่งทั้งหมดทุกคืนช่วงตี 3 — ชีตเป็นสำเนาให้เจ้าของดู แก้ข้อมูลในระบบนี้เท่านั้น (แก้ในชีตจะถูกเขียนทับ)'),
      h('div', { class: 'row' }, sendAll('ส่งทั้งหมดอีกครั้ง'), off)));
  } else if (sync.mode === 'service-account') {
    link = card('เชื่อมชีตด้วยบัญชีบริการ', h('div', { class: 'stack' }, h('p', null, 'บัญชีบริการ ', h('b', null, sync.account), ' · ชีต ' + sync.sheet), sendAll('ส่งข้อมูลทั้งหมดไปชีต')));
  } else if (sync.can_link) {
    const code = input({ placeholder: 'https://script.google.com/macros/s/…/exec#XXXX-XXXX', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none' });
    const go = btn('เชื่อมชีต', { ic: 'check', onclick: () => busy(go, async () => {
      const r = await ctx.api('POST', '/api/admin/sheet/link', { code: code.value });
      toast(r.last_error ? 'เชื่อมแล้ว แต่ส่งข้อมูลครั้งแรกยังไม่สำเร็จ' : 'เชื่อมชีตแล้ว', r.last_error ? 'warn' : 'ok'); ctx.go('#/export');
    }) });
    link = card('เชื่อมกับชีตบริษัท', h('div', { class: 'stack' },
      h('ol', { class: 'stack', style: { paddingLeft: '18px', margin: 0 } },
        h('li', null, 'เปิดชีต "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา" ด้วยบัญชี Google ของเจ้าของ'),
        h('li', null, 'เมนู IN IDEA NETWORK → เชื่อมกับเว็บไซต์ของบริษัท → กด "คัดลอก"'),
        h('li', null, 'วางในช่องนี้ แล้วกด "เชื่อมชีต" (รหัสใช้ได้ 15 นาทีและครั้งเดียว)')),
      field('รหัสเชื่อมต่อจากชีต', code), go));
  } else link = card('เชื่อมกับชีตบริษัท', h('p', { class: 'muted' }, 'เซิร์ฟเวอร์นี้ยังไม่เปิดการเชื่อมชีต — ใช้ไฟล์ CSV ด้านล่างได้'));
  return h('div', null, pageHead('ชีตบริษัท', 'ระบบส่งข้อมูลไปชีต "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา" ให้อัตโนมัติ'),
    h('div', { class: 'grid side-r' }, h('div', { class: 'stack' }, link, csv),
      card('ข้อควรรู้', h('ol', { class: 'stack', style: { paddingLeft: '18px', margin: 0 } },
        h('li', null, 'คอลัมน์ที่ชีตคำนวณเอง (รับเข้า เบิกออก คงเหลือ สถานะ ยอดรวม จำนวนเงิน) ระบบใส่เป็นสูตรเดิมของชีต'),
        h('li', null, 'อย่าย้าย ลบ หรือแทรกคอลัมน์ในชีต — ระบบจะหยุดส่งและบอกว่าคอลัมน์ไหนผิด'),
        h('li', { class: 'muted' }, 'ชีตมีต้นทุนและข้อมูลลูกค้า — อย่าแชร์ให้ลูกค้าหรือคนนอกทีม')))));
}
