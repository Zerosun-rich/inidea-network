// Create a staff account from the server's shell: npm run user -- <username> <owner|manager|sales|stock|tech> [employee_id]
// Prints a one-time password; the person must set their own at first sign-in.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createUser } from '../src/auth.js';

const [username, role, employee_id] = process.argv.slice(2);
if (!username || !role) { console.log('ใช้: npm run user -- <ชื่อผู้ใช้> <owner|manager|sales|stock|tech> [รหัสพนักงาน เช่น E-0001]'); process.exit(1); }
const db = openDb(process.env.DB_PATH || join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'inidea.sqlite'));
try {
  const r = createUser(db, { username: 'command line' }, { username, role, employee_id });
  console.log(`บัญชี ${r.username} (${role}) · รหัสใช้ครั้งเดียว: ${r.password}`);
} catch (e) { console.error(e.message); process.exit(1); }
