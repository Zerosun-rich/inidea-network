// Staff accounts, sign-in and sessions.
// The cookie holds a random token; the database keeps only its SHA-256, so a copied database cannot be used to sign in.
// Every change also needs the session's CSRF token in a header and a same-site Origin.
import { randomBytes, createHash, timingSafeEqual, scryptSync } from 'node:crypto';
import { tx, audit, ROLES } from './db.js';
import { fail, text, oneOf, nowIso } from './util.js';

export const IDLE_MS = 8 * 3600_000, MAX_MS = 3 * 24 * 3600_000;
export const LOCK_AFTER = 5, LOCK_MS = 15 * 60_000;
export const ROLE_LABEL = { owner: 'เจ้าของ', manager: 'ผู้จัดการ', sales: 'ฝ่ายขาย', stock: 'คลังสินค้า', tech: 'ช่าง' };
// What each role may do; every team API route names one of these.
const ALL = ['dash', 'leads:view', 'leads:edit', 'crm:view', 'crm:edit', 'projects:pick', 'stock:view', 'cost:view', 'price:view', 'stock:receive',
  'products:edit', 'req:create', 'req:approve', 'req:issue', 'req:all', 'quotes:view', 'quotes:edit', 'installs:edit', 'portfolio:edit',
  'master:edit', 'users:edit', 'settings:edit', 'audit:view', 'export'];
export const PERMS = {
  owner: ALL,
  manager: ALL.filter(p => p !== 'users:edit'),
  // sales: survey requests, customers, projects, quotations and selling prices — never purchase cost
  sales: ['dash', 'leads:view', 'leads:edit', 'crm:view', 'crm:edit', 'projects:pick', 'stock:view', 'price:view', 'quotes:view', 'quotes:edit', 'portfolio:edit'],
  // stock keeper: receives goods (with cost), issues approved requisitions, keeps the product list
  stock: ['dash', 'projects:pick', 'stock:view', 'cost:view', 'stock:receive', 'products:edit', 'req:create', 'req:issue', 'req:all', 'installs:edit'],
  // technician: asks for materials for a job, records installed devices — no prices, no costs
  tech: ['dash', 'projects:pick', 'stock:view', 'req:create', 'installs:edit']
};
export const permsFor = role => new Set(PERMS[role] || []);

/** Remove what a role may not see — purchase cost and selling price — from any row or nested rows. */
const COST = ['cost_ref', 'unit_cost', 'stock_value', 'cost_total', 'last_cost'], PRICE = ['price_ref'];
export function strip(v, perms, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 5) return v;
  if (Array.isArray(v)) return v.map(x => strip(x, perms, depth + 1));
  const hideCost = !perms.has('cost:view'), hidePrice = !perms.has('price:view'), o = {};
  for (const [k, x] of Object.entries(v)) {
    if ((hideCost && COST.includes(k)) || (hidePrice && PRICE.includes(k))) continue;
    o[k] = x && typeof x === 'object' ? strip(x, perms, depth + 1) : x;
  }
  return o;
}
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
const COMMON = ['password', '12345678', '123456789', 'qwertyui', 'iloveyou', 'admin123', 'password1', 'abcdefgh', '11111111', '00000000', 'inidea', 'network'];
export function checkNewPassword(pw, username) {
  const s = String(pw || '');
  if (s.length < 10) fail('รหัสผ่านต้องยาวอย่างน้อย 10 ตัวอักษร');
  if (s.length > 200) fail('รหัสผ่านยาวเกินไป');
  const low = s.toLowerCase();
  if (COMMON.some(c => low.includes(c)) || (username && low.includes(String(username).toLowerCase())) || /^(.)\1+$/.test(s)) fail('รหัสผ่านนี้เดาง่ายเกินไป');
  return s;
}

/* ---------- accounts ---------- */
export const listUsers = db => db.prepare(`SELECT u.id,u.username,u.role,u.active,u.must_change,u.created_at,u.last_login,u.locked_until,u.employee_id,e.name AS employee_name
  FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.id`).all();

export function createUser(db, actor, input) {
  const username = text(input.username, { required: true, max: 40, label: 'ชื่อผู้ใช้' }).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - (3–40 ตัว)');
  const role = oneOf(input.role, ROLES, 'บทบาท');
  if (role === 'owner' && actor?.role && actor.role !== 'owner') fail('เฉพาะเจ้าของเพิ่มบัญชีเจ้าของได้', 403);
  const employeeId = text(input.employee_id, { max: 12 }) || null;
  const password = input.password ? checkNewPassword(input.password, username) : tempPassword();
  return tx(db, () => {
    if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) fail('ชื่อผู้ใช้นี้มีแล้ว', 409);
    if (employeeId) {
      db.prepare("SELECT 1 FROM employees WHERE id=? AND status='ใช้งาน'").get(employeeId) || fail('ไม่พบพนักงาน (หรือพ้นสภาพแล้ว)');
      if (db.prepare('SELECT 1 FROM users WHERE employee_id=?').get(employeeId)) fail('พนักงานคนนี้มีบัญชีแล้ว', 409);
    }
    const { lastInsertRowid: id } = db.prepare('INSERT INTO users(username,employee_id,role,pass,must_change,created_at) VALUES (?,?,?,?,?,?)')
      .run(username, employeeId, role, hashPassword(password), input.password && input.mustChange === false ? 0 : 1, nowIso());
    audit(db, actor, 'เพิ่มบัญชีผู้ใช้', 'user', String(id), `${username} · ${role}${employeeId ? ' · ' + employeeId : ''}`);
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
      db.prepare('UPDATE users SET active=?, token_version=token_version+1 WHERE id=?').run(active, u.id);
      if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      audit(db, actor, active ? 'เปิดใช้บัญชี' : 'ปิดบัญชี', 'user', String(u.id), u.username);
    }
    if (input.role != null && input.role !== u.role) {
      const role = oneOf(input.role, ROLES, 'บทบาท');
      if ((role === 'owner' || u.role === 'owner') && actor.role !== 'owner') fail('เฉพาะเจ้าของเปลี่ยนบทบาทเจ้าของได้', 403);
      if (u.role === 'owner' && !activeOwners(db, u.id)) fail('ต้องมีบัญชีเจ้าของที่ใช้งานอย่างน้อย 1 บัญชี');
      db.prepare('UPDATE users SET role=?, token_version=token_version+1 WHERE id=?').run(role, u.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      audit(db, actor, 'เปลี่ยนบทบาท', 'user', String(u.id), `${u.username}: ${u.role} → ${role}`);
    }
    if (input.reset) {
      const pw = tempPassword();
      db.prepare('UPDATE users SET pass=?, must_change=1, failed=0, locked_until=0, token_version=token_version+1 WHERE id=?').run(hashPassword(pw), u.id);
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
export const cookieName = secure => secure ? '__Host-ini' : 'ini_sid';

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
  const s = db.prepare(`SELECT s.*, u.username, u.role, u.active, u.must_change, u.employee_id, e.name AS employee_name FROM sessions s
    JOIN users u ON u.id=s.user_id LEFT JOIN employees e ON e.id=u.employee_id WHERE s.id=?`).get(id);
  if (!s) return null;
  if (!s.active || s.expires < now || s.seen + IDLE_MS < now) { db.prepare('DELETE FROM sessions WHERE id=?').run(id); return null; }
  if (now - s.seen > 60_000) db.prepare('UPDATE sessions SET seen=? WHERE id=?').run(now, id);
  return { sessionId: id, csrf: s.csrf, userId: s.user_id, username: s.username, name: s.employee_name || s.username, role: s.role, perms: permsFor(s.role),
    employeeId: s.employee_id || null, mustChange: !!s.must_change, ipHash };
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
export const me = a => ({ user: { username: a.username, name: a.name, role: a.role, role_label: ROLE_LABEL[a.role], employee_id: a.employeeId, must_change: a.mustChange },
  perms: [...a.perms], csrf: a.csrf });
