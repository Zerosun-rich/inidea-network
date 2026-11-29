// Sign-in and sessions. The cookie holds a random token; the database keeps only its SHA-256, so a copied database
// cannot be used to sign in. Every change also needs the session's CSRF token in a header.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { verifyPassword, hashPassword } from './domain/users.js';
import { permsFor, ROLE_LABEL } from './perms.js';
import { audit } from './domain/audit.js';
import { UserError, nowIso } from './util.js';

export const IDLE_MS = 8 * 3600_000;          // signed out after 8 hours without use
export const MAX_MS = 3 * 24 * 3600_000;      // and after 3 days in any case
export const LOCK_AFTER = 5, LOCK_MS = 15 * 60_000;
const sha = s => createHash('sha256').update(s).digest('hex');
const DUMMY = hashPassword('not-a-real-password-' + randomBytes(8).toString('hex')); // same work whether or not the user exists

export const cookieName = secure => secure ? '__Host-ini' : 'ini_sid';

/** Small in-memory counters (per process) for sign-in attempts and the public form. */
export class Limiter {
  constructor(max, windowMs) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  hit(key, now = Date.now()) {
    const h = this.hits.get(key);
    if (!h || h.reset <= now) { this.hits.set(key, { n: 1, reset: now + this.windowMs }); return true; }
    h.n++;
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
    return h.n <= this.max;
  }
  clear(key) { this.hits.delete(key); }
}

export function login(db, { username, password, ip, limiter, now = Date.now() }) {
  const name = String(username || '').trim().toLowerCase().slice(0, 40), pw = String(password || '').slice(0, 200);
  if (!limiter.hit('ip:' + ip, now)) throw new UserError('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
  const u = name ? db.prepare('SELECT * FROM users WHERE username=?').get(name) : null;
  const ok = verifyPassword(pw, u ? u.pass : DUMMY);
  if (u && u.locked_until > now) throw new UserError('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอ 15 นาที', 429);
  if (!u || !ok || !u.active) {
    if (u) {
      const failed = u.failed + 1;
      db.prepare('UPDATE users SET failed=?, locked_until=? WHERE id=?').run(failed >= LOCK_AFTER ? 0 : failed, failed >= LOCK_AFTER ? now + LOCK_MS : 0, u.id);
      audit(db, { username: u.username, ip }, failed >= LOCK_AFTER ? 'ล็อกบัญชีชั่วคราว (รหัสผิด 5 ครั้ง)' : 'เข้าสู่ระบบไม่สำเร็จ', 'user', String(u.id));
    }
    throw new UserError('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', 401);
  }
  const tokenValue = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
  db.prepare('UPDATE users SET failed=0, locked_until=0, last_login=? WHERE id=?').run(nowIso(), u.id);
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
  db.prepare('INSERT INTO sessions(id,user_id,csrf,created,seen,expires,ip) VALUES (?,?,?,?,?,?,?)').run(sha(tokenValue), u.id, csrf, now, now, now + MAX_MS, ip);
  audit(db, { userId: u.id, username: u.username, ip }, 'เข้าสู่ระบบ', 'user', String(u.id));
  return { token: tokenValue, csrf, user: u };
}

/** The signed-in person for this request, or null. Touches the idle timer. */
export function sessionFor(db, tokenValue, { ip = '', now = Date.now() } = {}) {
  if (!tokenValue || tokenValue.length > 100) return null;
  const id = sha(tokenValue);
  const s = db.prepare(`SELECT s.*, u.username, u.role, u.active, u.must_change, u.employee_id, e.name AS employee_name,
      CASE WHEN e.status='ใช้งาน' THEN e.level ELSE '' END AS level, e.lead_id, l.name AS lead_name FROM sessions s
    JOIN users u ON u.id=s.user_id LEFT JOIN employees e ON e.id=u.employee_id LEFT JOIN employees l ON l.id=e.lead_id WHERE s.id=?`).get(id);
  if (!s) return null;
  if (!s.active || s.expires < now || s.seen + IDLE_MS < now) { db.prepare('DELETE FROM sessions WHERE id=?').run(id); return null; }
  if (now - s.seen > 60_000) db.prepare('UPDATE sessions SET seen=? WHERE id=?').run(now, id);
  // a หัวหน้า sees their team's work and may approve their team's requisitions ('team:lead')
  const perms = permsFor(s.role), isHead = s.level === 'หัวหน้า';
  if (isHead) perms.add('team:lead');
  return {
    sessionId: id, csrf: s.csrf, userId: s.user_id, username: s.username, role: s.role, roleLabel: ROLE_LABEL[s.role], perms,
    employeeId: s.employee_id, employeeName: s.employee_name || s.username, mustChange: !!s.must_change, ip,
    level: s.level || '', isHead, leadId: s.level === 'ลูกน้อง' ? s.lead_id || null : null, leadName: s.level === 'ลูกน้อง' ? s.lead_name || '' : ''
  };
}
export function logout(db, actor) { if (actor) { db.prepare('DELETE FROM sessions WHERE id=?').run(actor.sessionId); audit(db, actor, 'ออกจากระบบ', 'user', String(actor.userId)); } }

export function csrfOk(actor, header) {
  const a = Buffer.from(String(header || '')), b = Buffer.from(actor.csrf);
  return a.length === b.length && timingSafeEqual(a, b);
}
/** A browser always sends Origin on cross-site POSTs; it must be this site. */
export function sameOrigin(req, secure) {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] ? ['same-origin', 'none'].includes(req.headers['sec-fetch-site']) : true;
  try {
    const o = new URL(origin);
    return o.host === req.headers.host && (o.protocol === (secure ? 'https:' : 'http:') || !secure);
  } catch { return false; }
}
export const me = actor => ({
  user: { username: actor.username, name: actor.employeeName, role: actor.role, role_label: actor.roleLabel, employee_id: actor.employeeId, must_change: actor.mustChange,
    level: actor.level || '', is_head: !!actor.isHead, lead_name: actor.leadName || '' },
  perms: [...actor.perms], csrf: actor.csrf
});
