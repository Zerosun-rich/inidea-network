// npm run seed → sample data into a NEW database file (refuses to touch a database that already has data).
import { existsSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { seedDemo, DEMO_USERS, DEMO_PASSWORD } from '../data/sample.js';
const path = process.env.DB_PATH || new URL('../data/inidea.sqlite', import.meta.url).pathname;
const db = openDb(path);
if (db.prepare('SELECT 1 FROM users LIMIT 1').get() || db.prepare('SELECT 1 FROM products LIMIT 1').get()) {
  console.error('ฐานข้อมูลนี้มีข้อมูลแล้ว (' + path + ') — ใช้ DB_PATH=ไฟล์ใหม่ หากต้องการข้อมูลตัวอย่าง');
  process.exitCode = 1;
} else {
  seedDemo(db);
  console.log('ใส่ข้อมูลตัวอย่างแล้ว:', path, existsSync(path) ? '' : '(memory)');
  for (const [u, role] of DEMO_USERS) console.log(`  ${u.padEnd(8)} ${role.padEnd(6)} รหัส ${DEMO_PASSWORD}`);
}
db.close();
