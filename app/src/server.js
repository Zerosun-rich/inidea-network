// Start: npm start (real data)  ·  npm run dev (sample data + demo accounts, local only)
// On a hosting service (render.yaml): HOST=0.0.0.0, DB_PATH on the persistent disk, HTTPS=1, TRUST_PROXY=1, INI_SETUP_CODE.
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { createUser } from './domain/users.js';
import { sheetsFromEnv } from './sheets/gsheets.js';
import { createBridge } from './sheets/bridge.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DB_PATH = process.env.DB_PATH || join(root, 'data', 'inidea.sqlite');
const PORT = Number(process.env.PORT || 3000), HOST = process.env.HOST || '127.0.0.1';
if (DB_PATH !== ':memory:') mkdirSync(dirname(DB_PATH), { recursive: true });
const db = openDb(DB_PATH);

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  if (process.env.SEED_DEMO === '1') {
    const { seedDemo, DEMO_USERS, DEMO_PASSWORD } = await import('../data/sample.js');
    seedDemo(db);
    console.log('\nข้อมูลตัวอย่าง + บัญชีทดลอง (ใช้เฉพาะในเครื่องนี้):');
    for (const [u, role] of DEMO_USERS) console.log(`  ${u.padEnd(8)} ${role.padEnd(6)} รหัส ${DEMO_PASSWORD}`);
  } else if (process.env.INI_SETUP_CODE) {
    console.log('\nยังไม่มีบัญชีเจ้าของ — เปิด /admin แล้วใส่รหัสตั้งค่า (INI_SETUP_CODE) เพื่อสร้างบัญชีของคุณ\n');
  } else {
    // first start with real data: one owner account, one-time password shown only here
    const { password } = createUser(db, null, { username: process.env.OWNER_USERNAME || 'owner', role: 'owner' });
    console.log(`\nบัญชีเจ้าของ: ${process.env.OWNER_USERNAME || 'owner'}  รหัสใช้ครั้งเดียว: ${password}\nเข้าสู่ระบบที่ /admin แล้วระบบจะให้ตั้งรหัสใหม่ทันที (รหัสนี้จะไม่แสดงอีก)\n`);
  }
}

const secure = process.env.HTTPS === '1';
const sheets = sheetsFromEnv();
if (sheets) console.log('เชื่อม Google Sheets ด้วย', sheets.client.email);
// live mirror in the company sheet (paired from หลังบ้าน → ชีตบริษัท); nightly full push at 03:xx Bangkok time
const bridge = createBridge({ db, publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '' });
setInterval(() => bridge.tick(), 5 * 60_000).unref();
if (bridge.linked()) bridge.schedule(10_000); // catch up after a restart
const server = http.createServer(createApp({ db, publicDir: join(root, 'public'), secure, trustProxy: process.env.TRUST_PROXY === '1', sheets, bridge,
  setupCode: String(process.env.INI_SETUP_CODE || '').trim() }));
server.requestTimeout = 30_000; server.headersTimeout = 15_000; server.keepAliveTimeout = 5_000; server.maxHeadersCount = 60;
server.listen(PORT, HOST, () => console.log(`IN IDEA NETWORK  หน้าลูกค้า http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/   หลังบ้าน http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/admin`));
const stop = () => server.close(() => { db.close(); process.exit(0); });
process.on('SIGINT', stop); process.on('SIGTERM', stop);
