// npm run user -- <username> <role> [employee id]   e.g. npm run user -- somchai tech E-0005
// Prints a one-time password; the person must set their own at first sign-in.
import { openDb } from '../src/db.js';
import { createUser, resetPassword } from '../src/domain/users.js';
import { permsFor } from '../src/perms.js';
const [username, role, employee_id] = process.argv.slice(2);
const db = openDb(process.env.DB_PATH || new URL('../data/inidea.sqlite', import.meta.url).pathname);
const cli = { userId: null, username: 'คำสั่งในเครื่อง', role: 'owner', perms: permsFor('owner') };
try {
  if (!username) throw Error('ใช้: npm run user -- <ชื่อผู้ใช้> <owner|admin|sales|stock|tech> [รหัสพนักงาน]  หรือ  npm run user -- <ชื่อผู้ใช้> reset');
  const existing = db.prepare('SELECT id FROM users WHERE username=?').get(username.toLowerCase());
  const r = role === 'reset' && existing ? resetPassword(db, cli, existing.id) : createUser(db, cli, { username, role, employee_id });
  console.log(`ชื่อผู้ใช้ ${r.username}  รหัสใช้ครั้งเดียว ${r.password}`);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { db.close(); }
