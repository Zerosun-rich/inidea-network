// Staff accounts: one per person, scrypt-hashed passwords, roles from perms.js.
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { tx, ROLES } from '../db.js';
import { text, fail, nowIso, oneOf } from '../util.js';
import { audit } from './audit.js';

const N = 16384, R = 8, P = 1, KEY = 64;
export function hashPassword(pw) {
  const salt = randomBytes(16);
  return ['scrypt', N, R, P, salt.toString('base64'), scryptSync(String(pw), salt, KEY, { N, r: R, p: P }).toString('base64')].join('$');
}
export function verifyPassword(pw, stored) {
  const [alg, n, r, p, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { N: +n, r: +r, p: +p });
  return got.length === want.length && timingSafeEqual(got, want);
}
/** A one-time password that is easy to read out on the phone: 4 groups of 4, no look-alike characters. */
export function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', b = randomBytes(16);
  return Array.from(b, x => abc[x % abc.length]).join('').replace(/(.{4})(?!$)/g, '$1-');
}
const COMMON = ['password', '12345678', '123456789', '1234567890', 'qwertyui', 'iloveyou', 'admin123', 'password1', 'abcdefgh', '11111111', '00000000'];
export function checkNewPassword(pw, username) {
  const s = String(pw || '');
  if (s.length < 10) fail('รหัสผ่านต้องยาวอย่างน้อย 10 ตัวอักษร');
  if (s.length > 200) fail('รหัสผ่านยาวเกินไป');
  const low = s.toLowerCase();
  if (COMMON.some(c => low.includes(c)) || (username && low.includes(String(username).toLowerCase())) || /^(.)\1+$/.test(s)) fail('รหัสผ่านนี้เดาง่ายเกินไป');
  return s;
}

export const listUsers = db => db.prepare(`SELECT u.id,u.username,u.role,u.active,u.must_change,u.employee_id,u.created_at,u.last_login,u.locked_until,e.name AS employee_name
  FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.id`).all();

const activeOwners = (db, exceptId) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND active=1 AND id<>?").get(exceptId || 0).n;

/** Create an account; returns the one-time password to hand to the person (they must change it at first sign-in). */
export function createUser(db, actor, input) {
  const username = text(input.username, { required: true, max: 40, label: 'ชื่อผู้ใช้' }).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - (3–40 ตัว)');
  const role = oneOf(input.role, ROLES, 'บทบาท');
  if (role === 'owner' && actor && actor.role !== 'owner') fail('เฉพาะเจ้าของเพิ่มบัญชีเจ้าของได้', 403);
  const employee_id = text(input.employee_id, { max: 12 }) || null;
  if (employee_id && !db.prepare("SELECT 1 FROM employees WHERE id=? AND status='ใช้งาน'").get(employee_id)) fail('ไม่พบพนักงาน (หรือพ้นสภาพแล้ว)');
  const password = input.password ? checkNewPassword(input.password, username) : tempPassword();
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) fail('ชื่อผู้ใช้นี้มีแล้ว', 409);
    if (employee_id && db.prepare('SELECT 1 FROM users WHERE employee_id=?').get(employee_id)) fail('พนักงานคนนี้มีบัญชีแล้ว', 409);
    const { lastInsertRowid } = db.prepare('INSERT INTO users(username,employee_id,role,pass,must_change,active,created_at) VALUES (?,?,?,?,?,1,?)')
      .run(username, employee_id, role, hashPassword(password), input.password && input.mustChange === false ? 0 : 1, nowIso());
    audit(db, actor, 'เพิ่มบัญชีผู้ใช้', 'user', String(lastInsertRowid), username + ' · ' + role);
    return { id: Number(lastInsertRowid), username, password };
  });
}

export function updateUser(db, actor, id, input) {
  return tx(db, () => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id) || fail('ไม่พบบัญชี', 404);
    const role = input.role ? oneOf(input.role, ROLES, 'บทบาท') : u.role;
    const active = input.active === undefined ? u.active : input.active ? 1 : 0;
    if ((role === 'owner' || u.role === 'owner') && actor.role !== 'owner') fail('เฉพาะเจ้าของแก้บัญชีเจ้าของได้', 403);
    if (u.role === 'owner' && (role !== 'owner' || !active) && !activeOwners(db, u.id)) fail('ต้องมีบัญชีเจ้าของที่ใช้งานอย่างน้อย 1 บัญชี');
    const employee_id = input.employee_id === undefined ? u.employee_id : (text(input.employee_id, { max: 12 }) || null);
    if (employee_id && employee_id !== u.employee_id && db.prepare('SELECT 1 FROM users WHERE employee_id=? AND id<>?').get(employee_id, id)) fail('พนักงานคนนี้มีบัญชีแล้ว', 409);
    db.prepare('UPDATE users SET role=?, active=?, employee_id=? WHERE id=?').run(role, active, employee_id, id);
    if (!active || role !== u.role) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id); // new rights take effect at once
    audit(db, actor, 'แก้บัญชีผู้ใช้', 'user', String(id), u.username + (role !== u.role ? ' · ' + u.role + ' → ' + role : '') + (active !== u.active ? (active ? ' · เปิดใช้' : ' · ปิดใช้') : ''));
    return listUsers(db).find(x => x.id === id);
  });
}

export function resetPassword(db, actor, id) {
  return tx(db, () => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id) || fail('ไม่พบบัญชี', 404);
    if (u.role === 'owner' && actor.role !== 'owner') fail('เฉพาะเจ้าของรีเซ็ตรหัสบัญชีเจ้าของได้', 403);
    const password = tempPassword();
    db.prepare('UPDATE users SET pass=?, must_change=1, failed=0, locked_until=0 WHERE id=?').run(hashPassword(password), id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    audit(db, actor, 'รีเซ็ตรหัสผ่าน', 'user', String(id), u.username);
    return { username: u.username, password };
  });
}

export function changePassword(db, actor, current, next) {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(actor.userId) || fail('ไม่พบบัญชี', 404);
  if (!verifyPassword(current, u.pass)) fail('รหัสผ่านปัจจุบันไม่ถูกต้อง', 403);
  const pw = checkNewPassword(next, u.username);
  if (verifyPassword(pw, u.pass)) fail('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม');
  return tx(db, () => {
    db.prepare('UPDATE users SET pass=?, must_change=0 WHERE id=?').run(hashPassword(pw), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(u.id, actor.sessionId || ''); // sign out other devices
    audit(db, actor, 'เปลี่ยนรหัสผ่าน', 'user', String(u.id), u.username);
    return true;
  });
}
