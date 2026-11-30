/** Staff accounts (hidden tab _บัญชีผู้ใช้): PBKDF2 passwords, signed session tokens, lockout, one-time passwords. */
const PW_ITER = 1500, TOKEN_MS = 3 * 24 * 3600000, LOCK_AFTER = 5, LOCK_MS = 15 * 60000;
const b64_ = bytes => Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
const bytes_ = s => Utilities.newBlob(String(s)).getBytes();
function randBytes_(n) { let out = []; while (out.length < n) out = out.concat(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Math.random() + Date.now())); return out.slice(0, n); }
function pbkdf2_(pw, salt, iter) {
  const key = bytes_(pw);
  let u = Utilities.computeHmacSha256Signature(salt.concat([0, 0, 0, 1]), key);
  const t = u.slice();
  for (let i = 1; i < iter; i++) { u = Utilities.computeHmacSha256Signature(u, key); for (let j = 0; j < t.length; j++) t[j] ^= u[j]; }
  return b64_(t);
}
function hashPassword_(pw) { const salt = randBytes_(16); return ['pbkdf2', PW_ITER, b64_(salt), pbkdf2_(pw, salt, PW_ITER)].join('$'); }
function sameText_(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
function verifyPassword_(pw, stored) {
  const p = String(stored || '').split('$');
  if (p[0] !== 'pbkdf2' || p.length !== 4) return false;
  return sameText_(pbkdf2_(pw, Utilities.base64DecodeWebSafe(p[2] + '=='.slice(0, (4 - p[2].length % 4) % 4)), Number(p[1])), p[3]);
}
function tempPassword_() { const abc = 'abcdefghjkmnpqrstuvwxyz23456789', b = randBytes_(16); return b.map(x => abc[(x + 256) % abc.length]).join('').replace(/(.{4})(?!$)/g, '$1-'); }
const COMMON_PW = ['password', '12345678', '123456789', '1234567890', 'qwertyui', 'iloveyou', 'admin123', 'password1', 'abcdefgh', '11111111', '00000000'];
function checkNewPassword_(pw, username) {
  const s = String(pw || '');
  if (s.length < 10) fail_('รหัสผ่านต้องยาวอย่างน้อย 10 ตัวอักษร');
  if (s.length > 200) fail_('รหัสผ่านยาวเกินไป');
  const low = s.toLowerCase();
  if (COMMON_PW.some(c => low.indexOf(c) >= 0) || (username && low.indexOf(String(username).toLowerCase()) >= 0) || /^(.)\1+$/.test(s)) fail_('รหัสผ่านนี้เดาง่ายเกินไป');
  return s;
}

/* ---------- tokens: payload.signature, secret in Script Properties ---------- */
function secret_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('INI_SECRET');
  if (!s) { s = b64_(randBytes_(32)); p.setProperty('INI_SECRET', s); }
  return s;
}
function signToken_(u) {
  const payload = b64_(bytes_(JSON.stringify({ u: u.id, v: Number(u.tv) || 0, e: Date.now() + TOKEN_MS })));
  return payload + '.' + b64_(Utilities.computeHmacSha256Signature(bytes_(payload), bytes_(secret_())));
}
function actorFor_(token) {
  const t = String(token || '');
  if (!t || t.length > 400 || t.indexOf('.') < 0) return null;
  const [payload, sig] = t.split('.');
  if (!sameText_(b64_(Utilities.computeHmacSha256Signature(bytes_(payload), bytes_(secret_()))), sig)) return null;
  let d; try { d = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(payload + '=='.slice(0, (4 - payload.length % 4) % 4))).getDataAsString()); } catch (e) { return null; }
  if (!d || d.e < Date.now()) return null;
  const u = find_('users', 'id', d.u);
  if (!u || !isTrue_(u.active) || Number(u.tv) !== d.v) return null;
  const e = u.employee_id ? find_('employees', 'id', u.employee_id) : null;
  // a หัวหน้า sees their team's work and may approve their team's requisitions ('team:lead')
  const level = e && e.status !== 'พ้นสภาพ' ? String(e.level || '') : '', perms = new Set(ROLE_PERMS[u.role] || []);
  if (level === 'หัวหน้า') perms.add('team:lead');
  const lead = level === 'ลูกน้อง' && e.lead_id ? find_('employees', 'id', e.lead_id) : null;
  return { userId: Number(u.id), username: u.username, role: u.role, roleLabel: INI.ROLE_LABEL[u.role], perms: perms,
    employeeId: u.employee_id || null, employeeName: e ? e.name : u.username, mustChange: isTrue_(u.must_change),
    level: level, isHead: level === 'หัวหน้า', leadId: lead ? lead.id : null, leadName: lead ? lead.name : '' };
}
const isTrue_ = v => v === true || v === 1 || v === '1' || String(v).toUpperCase() === 'TRUE';
const meOut_ = (a, token) => ({ user: { username: a.username, name: a.employeeName, role: a.role, role_label: a.roleLabel, employee_id: a.employeeId, must_change: a.mustChange,
    level: a.level || '', is_head: !!a.isHead, lead_name: a.leadName || '' },
  perms: Array.from(a.perms), csrf: 'gas', token: token || undefined });

function accountForLogin_(name) {
  if (!name.includes('@')) return find_('users', 'username', name);
  if (name.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name)) return null;
  const matches = rows_('employees').filter(e => String(e.email || '').trim().toLowerCase() === name);
  if (matches.length !== 1 || !matches[0].id) return null;
  const accounts = rows_('users').filter(u => u.employee_id === matches[0].id);
  return accounts.length === 1 ? accounts[0] : null;
}

function login_(username, password) {
  const name = String(username || '').trim().toLowerCase(), pw = String(password || '').slice(0, 200);
  const cache = CacheService.getScriptCache(), burst = Number(cache.get('login-fail') || 0);
  if (burst > 300) fail_('มีการเข้าสู่ระบบผิดจำนวนมาก กรุณารอ 10 นาที', 429); // all accounts together; each account also locks after 5
  return withLock_(() => {
    const u = accountForLogin_(name);
    const ok = verifyPassword_(pw, u ? u.pass : 'pbkdf2$' + PW_ITER + '$AAAAAAAAAAAAAAAAAAAAAA$x'); // same work whether or not the user exists
    if (u && Number(u.locked_until) > Date.now()) fail_('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
    if (!u || !ok || !isTrue_(u.active)) {
      cache.put('login-fail', String(burst + 1), 600);
      if (u) {
        const f = Number(u.failed || 0) + 1;
        u.failed = f >= LOCK_AFTER ? 0 : f; u.locked_until = f >= LOCK_AFTER ? Date.now() + LOCK_MS : 0;
        update_('users', u);
        audit_({ username: u.username }, f >= LOCK_AFTER ? 'ล็อกบัญชีชั่วคราว (รหัสผิด 5 ครั้ง)' : 'เข้าสู่ระบบไม่สำเร็จ', 'user', u.id);
      }
      fail_('ข้อมูลเข้าสู่ระบบหรือรหัสผ่านไม่ถูกต้อง', 401);
    }
    u.failed = 0; u.locked_until = 0; u.last_login = nowIso_();
    update_('users', u);
    audit_({ username: u.username }, 'เข้าสู่ระบบ', 'user', u.id);
    const token = signToken_(u);
    memoReset_();
    return meOut_(actorFor_(token), token);
  });
}

function listUsers_() {
  return rows_('users').map(u => { const e = u.employee_id ? find_('employees', 'id', u.employee_id) : null;
    return { id: Number(u.id), username: u.username, role: u.role, active: isTrue_(u.active) ? 1 : 0, must_change: isTrue_(u.must_change) ? 1 : 0, employee_id: u.employee_id || null,
      employee_name: e ? e.name : '', created_at: u.created_at, last_login: u.last_login, locked_until: Number(u.locked_until) || 0 }; });
}
function createUser_(actor, input) {
  const username = text_(input.username, { required: true, max: 40, label: 'ชื่อผู้ใช้' }).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail_('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - (3–40 ตัว)');
  const role = oneOf_(input.role, INI.ROLES, 'บทบาท');
  if (role === 'owner' && actor && actor.role !== 'owner') fail_('เฉพาะเจ้าของเพิ่มบัญชีเจ้าของได้', 403);
  const employee_id = text_(input.employee_id, { max: 12 }) || '';
  const password = input.password ? checkNewPassword_(input.password, username) : tempPassword_();
  return withLock_(() => {
    if (employee_id && !rows_('employees').some(e => e.id === employee_id && e.status !== 'พ้นสภาพ')) fail_('ไม่พบพนักงาน (หรือพ้นสภาพแล้ว)');
    if (find_('users', 'username', username)) fail_('ชื่อผู้ใช้นี้มีแล้ว', 409);
    if (employee_id && find_('users', 'employee_id', employee_id)) fail_('พนักงานคนนี้มีบัญชีแล้ว', 409);
    const id = rows_('users').reduce((m, u) => Math.max(m, Number(u.id) || 0), 0) + 1;
    append_('users', [{ id: id, username: username, employee_id: employee_id, role: role, pass: hashPassword_(password), must_change: input.password && input.mustChange === false ? 0 : 1,
      active: 1, failed: 0, locked_until: 0, created_at: nowIso_(), last_login: '', tv: 1 }]);
    audit_(actor, 'เพิ่มบัญชีผู้ใช้', 'user', id, username + ' · ' + role);
    return { id: id, username: username, password: password };
  });
}
function updateUser_(actor, id, input) {
  return withLock_(() => {
    const u = find_('users', 'id', id) || fail_('ไม่พบบัญชี', 404);
    const role = input.role ? oneOf_(input.role, INI.ROLES, 'บทบาท') : u.role;
    const active = input.active === undefined ? (isTrue_(u.active) ? 1 : 0) : (input.active ? 1 : 0);
    if ((role === 'owner' || u.role === 'owner') && actor.role !== 'owner') fail_('เฉพาะเจ้าของแก้บัญชีเจ้าของได้', 403);
    if (u.role === 'owner' && (role !== 'owner' || !active) && !rows_('users').some(x => x.role === 'owner' && isTrue_(x.active) && String(x.id) !== String(u.id))) fail_('ต้องมีบัญชีเจ้าของที่ใช้งานอย่างน้อย 1 บัญชี');
    const employee_id = input.employee_id === undefined ? u.employee_id : (text_(input.employee_id, { max: 12 }) || '');
    if (employee_id && employee_id !== u.employee_id && rows_('users').some(x => x.employee_id === employee_id && String(x.id) !== String(u.id))) fail_('พนักงานคนนี้มีบัญชีแล้ว', 409);
    const changed = role !== u.role || active !== (isTrue_(u.active) ? 1 : 0);
    Object.assign(u, { role: role, active: active, employee_id: employee_id, tv: changed ? Number(u.tv || 0) + 1 : u.tv }); // new rights: old sessions end
    update_('users', u);
    audit_(actor, 'แก้บัญชีผู้ใช้', 'user', id, u.username + ' · ' + role + (active ? '' : ' · ปิดใช้'));
    return listUsers_().find(x => x.id === Number(id));
  });
}
function resetPassword_(actor, id) {
  return withLock_(() => {
    const u = find_('users', 'id', id) || fail_('ไม่พบบัญชี', 404);
    if (u.role === 'owner' && actor && actor.role !== 'owner') fail_('เฉพาะเจ้าของรีเซ็ตรหัสบัญชีเจ้าของได้', 403);
    const password = tempPassword_();
    Object.assign(u, { pass: hashPassword_(password), must_change: 1, failed: 0, locked_until: 0, tv: Number(u.tv || 0) + 1 });
    update_('users', u);
    audit_(actor, 'รีเซ็ตรหัสผ่าน', 'user', id, u.username);
    return { username: u.username, password: password };
  });
}
function changePassword_(actor, current, next) {
  return withLock_(() => {
    const u = find_('users', 'id', actor.userId) || fail_('ไม่พบบัญชี', 404);
    if (!verifyPassword_(current, u.pass)) fail_('รหัสผ่านปัจจุบันไม่ถูกต้อง', 403);
    const pw = checkNewPassword_(next, u.username);
    if (verifyPassword_(pw, u.pass)) fail_('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม');
    Object.assign(u, { pass: hashPassword_(pw), must_change: 0, tv: Number(u.tv || 0) + 1 }); // other devices are signed out
    update_('users', u);
    audit_(actor, 'เปลี่ยนรหัสผ่าน', 'user', u.id, u.username);
    const token = signToken_(u);
    memoReset_();
    return meOut_(actorFor_(token), token);
  });
}
