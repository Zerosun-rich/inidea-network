// npm start: real data · npm run dev: DEV data from the KIDDEE sheet + demo accounts (local only)
// On a host: HOST=0.0.0.0, DB_PATH on a persistent disk, HTTPS=1, TRUST_PROXY=1, KD_SETUP_CODE (first owner account).
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { createUser } from './auth.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DB_PATH = process.env.DB_PATH || join(root, 'data', 'kiddee.sqlite');
const PORT = Number(process.env.PORT || 3100), HOST = process.env.HOST || '127.0.0.1';
if (DB_PATH !== ':memory:') mkdirSync(dirname(DB_PATH), { recursive: true });
const db = openDb(DB_PATH);
const setupCode = String(process.env.KD_SETUP_CODE || '').trim();

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  if (process.env.SEED_DEV === '1') {
    const { seedDev } = await import('../data/dev.js');
    const accounts = seedDev(db);
    console.log('\nDEV: ข้อมูลตัวอย่างจากชีต KIDDEE + บัญชีทดลอง (ใช้เฉพาะในเครื่องนี้)');
    for (const a of accounts) console.log(`  ${a.username.padEnd(11)} ${a.role.padEnd(10)} รหัส ${a.password}`);
  } else if (setupCode) {
    console.log('\nยังไม่มีบัญชีเจ้าของ — เปิด /admin แล้วใส่รหัสตั้งค่า (KD_SETUP_CODE)\n');
  } else {
    const { password } = createUser(db, null, { username: process.env.OWNER_USERNAME || 'owner', role: 'owner' });
    console.log(`\nบัญชีเจ้าของ: ${process.env.OWNER_USERNAME || 'owner'}  รหัสใช้ครั้งเดียว: ${password}\n(เข้าสู่ระบบที่ /admin แล้วระบบจะให้ตั้งรหัสใหม่ทันที รหัสนี้จะไม่แสดงอีก)\n`);
  }
}

const app = createApp({ db, publicDir: join(root, 'public'), secure: process.env.HTTPS === '1', trustProxy: process.env.TRUST_PROXY === '1', setupCode });
const server = http.createServer(app);
server.requestTimeout = 30_000; server.headersTimeout = 15_000; server.keepAliveTimeout = 5_000; server.maxHeadersCount = 60;
server.listen(PORT, HOST, () => {
  const h = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`KIDDEE Samui Journey  จอง http://${h}:${PORT}/   หลังบ้าน http://${h}:${PORT}/admin`);
});
const stop = () => server.close(() => { db.close(); process.exit(0); });
process.on('SIGINT', stop); process.on('SIGTERM', stop);
