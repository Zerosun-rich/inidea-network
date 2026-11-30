// Staff accounts, sign-in and sessions.
// The cookie holds a random token; the database keeps only its SHA-256, so a copied database cannot be used to sign in.
// Every change also needs the session's CSRF token in a header and a same-site Origin.
import { randomBytes, createHash, timingSafeEqual, scryptSync } from 'node:crypto';
import { tx, audit, ROLES } from './db.js';
import { fail, text, oneOf, nowIso, M } from './util.js';

export const IDLE_MS = 8 * 3600_000, MAX_MS = 3 * 24 * 3600_000;
export const LOCK_AFTER = 5, LOCK_MS = 15 * 60_000;
export const ROLE_LABEL = { owner: 'เจ้าของ / ผู้ดูแล', dispatcher: 'จัดคิว / แอดมินการจอง', driver: 'คนขับ' };
// what each role may do; every admin route names one of these
const PERMS = {
  owner: ['dashboard', 'bookings:view', 'bookings:edit', 'payments:edit', 'catalog:view', 'catalog:edit', 'users:edit', 'audit:view', 'settings:edit', 'export'],
  dispatcher: ['dashboard', 'bookings:view', 'bookings:edit', 'payments:edit', 'catalog:view', 'export'],
  driver: ['jobs:own']
};
export const permsFor = role => new Set(PERMS[role] || []);
const sha = s => createHash('sha256').update(s).digest('hex');

/* ---------- passwords: scrypt ---------- */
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
const DUMMY = hashPassword('not-a-real-password-' + randomBytes(8).toString('hex')); // same work whether or not the user exists
/** One-time password, easy to read out: 4 groups of 4, no look-alike characters. */
export function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', b = randomBytes(16);
  return Array.from(b, x => abc[x % abc.length]).join('').replace(/(.{4})(?!$)/g, '$1-');
}
const COMMON = ['password', '12345678', '123456789', 'qwertyui', 'iloveyou', 'admin123', 'password1', 'abcdefgh', '11111111', '00000000', 'kiddee', 'samui'];
export function checkNewPassword(pw, username) {
  const s = String(pw || '');
  if (s.length < 10) fail('รหัสผ่านต้องยาวอย่างน้อย 10 ตัวอักษร');
  if (s.length > 200) fail('รหัสผ่านยาวเกินไป');
  const low = s.toLowerCase();
  if (COMMON.some(c => low.includes(c)) || (username && low.includes(String(username).toLowerCase())) || /^(.)\1+$/.test(s)) fail('รหัสผ่านนี้เดาง่ายเกินไป');
  return s;
}

/* ---------- accounts ---------- */
export const listUsers = db => db.prepare(`SELECT u.id,u.username,u.name,u.role,u.active,u.must_change,u.created_at,u.last_login,u.locked_until,d.driver_id
  FROM users u LEFT JOIN drivers d ON d.user_id=u.id ORDER BY u.id`).all();

export function createUser(db, actor, input) {
  const username = text(input.username, { required: true, max: 40, label: M('ชื่อผู้ใช้', 'Username') }).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - (3–40 ตัว)');
  const role = oneOf(input.role, ROLES, M('บทบาท', 'Role'));
  const name = text(input.name, { max: 80, label: M('ชื่อ', 'Name') });
  const driverId = role === 'driver' ? text(input.driver_id, { required: true, max: 12, label: M('คนขับ', 'Driver') }) : '';
  const password = input.password ? checkNewPassword(input.password, username) : tempPassword();
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) fail('ชื่อผู้ใช้นี้มีแล้ว', 409);
    if (driverId) {
      const d = db.prepare('SELECT user_id FROM drivers WHERE driver_id=?').get(driverId) || fail('ไม่พบคนขับ');
      if (d.user_id) fail('คนขับคนนี้มีบัญชีแล้ว', 409);
    }
    const { lastInsertRowid: id } = db.prepare('INSERT INTO users(username,name,role,pass,must_change,created_at) VALUES (?,?,?,?,?,?)')
      .run(username, name, role, hashPassword(password), input.password && input.mustChange === false ? 0 : 1, nowIso());
    if (driverId) db.prepare('UPDATE drivers SET user_id=? WHERE driver_id=?').run(id, driverId);
    audit(db, actor, 'เพิ่มบัญชีผู้ใช้', 'user', String(id), `${username} · ${role}${driverId ? ' · ' + driverId : ''}`);
    return { id: Number(id), username, password };
  });
}

const activeOwners = (db, exceptId) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND active=1 AND id<>?").get(exceptId).n;
export function updateUser(db, actor, id, input) {
  return tx(db, () => {
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(id)) || fail('ไม่พบบัญชี', 404);
    const out = {};
    if (input.active != null) {
      const active = input.active ? 1 : 0;
      if (!active && u.id === actor.userId) fail('ปิดบัญชีของตัวเองไม่ได้');
      if (!active && u.role === 'owner' && !activeOwners(db, u.id)) fail('ต้องมีบัญชีเจ้าของที่ใช้งานอย่างน้อย 1 บัญชี');
      db.prepare('UPDATE users SET active=? WHERE id=?').run(active, u.id);
      if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      audit(db, actor, active ? 'เปิดใช้บัญชี' : 'ปิดบัญชี', 'user', String(u.id), u.username);
    }
    if (input.reset) {
      const pw = tempPassword();
      db.prepare('UPDATE users SET pass=?, must_change=1, failed=0, locked_until=0 WHERE id=?').run(hashPassword(pw), u.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      audit(db, actor, 'ตั้งรหัสผ่านใหม่ให้', 'user', String(u.id), u.username);
      out.password = pw;
    }
    return { ok: true, ...out };
  });
}

export function changePassword(db, actor, current, next) {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(actor.userId);
  if (!verifyPassword(String(current || '').slice(0, 200), u.pass)) fail('รหัสผ่านปัจจุบันไม่ถูกต้อง', 403);
  const pw = checkNewPassword(next, u.username);
  if (verifyPassword(pw, u.pass)) fail('กรุณาตั้งรหัสใหม่ที่ไม่ซ้ำรหัสเดิม');
  db.prepare('UPDATE users SET pass=?, must_change=0 WHERE id=?').run(hashPassword(pw), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(u.id, actor.sessionId); // sign out other devices
  audit(db, actor, 'เปลี่ยนรหัสผ่าน', 'user', String(u.id));
}

/* ---------- sign-in ---------- */
/** Small in-memory counters (per process) for sign-in attempts and public forms. */
export class Limiter {
  constructor(max, windowMs) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  hit(key, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || h.reset <= now) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); return true; }
    h.n++;
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    return h.n <= this.max;
  }
}
export const cookieName = secure => secure ? '__Host-kd' : 'kd_sid';

export function login(db, { username, password, ip, ipHash, limiter, now = Date.now() }) {
  const name = String(username || '').trim().toLowerCase().slice(0, 40), pw = String(password || '').slice(0, 200);
  if (!limiter.hit('ip:' + ip, now)) fail('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
  const u = name ? db.prepare('SELECT * FROM users WHERE username=?').get(name) : null;
  const ok = verifyPassword(pw, u ? u.pass : DUMMY);
  if (u && u.locked_until > now) fail('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
  if (!u || !ok || !u.active) {
    if (u) {
      const failed = u.failed + 1, lock = failed >= LOCK_AFTER;
      db.prepare('UPDATE users SET failed=?, locked_until=? WHERE id=?').run(lock ? 0 : failed, lock ? now + LOCK_MS : 0, u.id);
      audit(db, { username: u.username, ipHash }, lock ? 'ล็อกบัญชีชั่วคราว (รหัสผิด 5 ครั้ง)' : 'เข้าสู่ระบบไม่สำเร็จ', 'user', String(u.id));
    }
    fail('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', 401);
  }
  const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
  db.prepare('UPDATE users SET failed=0, locked_until=0, last_login=? WHERE id=?').run(nowIso(), u.id);
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
  db.prepare('INSERT INTO sessions(id,user_id,csrf,created,seen,expires,ip) VALUES (?,?,?,?,?,?,?)').run(sha(token), u.id, csrf, now, now, now + MAX_MS, ipHash || '');
  audit(db, { userId: u.id, username: u.username, ipHash }, 'เข้าสู่ระบบ', 'user', String(u.id));
  return token;
}

/** The signed-in person for this request, or null. Touches the idle timer. */
export function sessionFor(db, token, { ipHash = '', now = Date.now() } = {}) {
  if (!token || token.length > 100) return null;
  const id = sha(token);
  const s = db.prepare(`SELECT s.*, u.username, u.name, u.role, u.active, u.must_change, d.driver_id FROM sessions s JOIN users u ON u.id=s.user_id
    LEFT JOIN drivers d ON d.user_id=u.id WHERE s.id=?`).get(id);
  if (!s) return null;
  if (!s.active || s.expires < now || s.seen + IDLE_MS < now) { db.prepare('DELETE FROM sessions WHERE id=?').run(id); return null; }
  if (now - s.seen > 60_000) db.prepare('UPDATE sessions SET seen=? WHERE id=?').run(now, id);
  return { sessionId: id, csrf: s.csrf, userId: s.user_id, username: s.username, name: s.name || s.username, role: s.role, perms: permsFor(s.role),
    driverId: s.driver_id || null, mustChange: !!s.must_change, ipHash };
}
export function logout(db, actor) {
  db.prepare('DELETE FROM sessions WHERE id=?').run(actor.sessionId);
  audit(db, actor, 'ออกจากระบบ', 'user', String(actor.userId));
}
export function csrfOk(actor, header) {
  const a = Buffer.from(String(header || '')), b = Buffer.from(actor.csrf);
  return a.length === b.length && timingSafeEqual(a, b);
}
/** Browsers send Origin (or Sec-Fetch-Site) on cross-site POSTs; it must be this site. */
export function sameOrigin(req, secure) {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] ? ['same-origin', 'none'].includes(req.headers['sec-fetch-site']) : true;
  try { const o = new URL(origin); return o.host === req.headers.host && (!secure || o.protocol === 'https:'); } catch { return false; }
}
export const me = a => ({ user: { username: a.username, name: a.name, role: a.role, role_label: ROLE_LABEL[a.role], driver_id: a.driverId, must_change: a.mustChange },
  perms: [...a.perms], csrf: a.csrf });
