// npm run backup → backups/inidea-YYYY-MM-DD-HHmm.sqlite (a consistent copy even while the server runs). Keep backups off this machine too.
import { backup } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { openDb } from '../src/db.js';
const src = process.env.DB_PATH || new URL('../data/inidea.sqlite', import.meta.url).pathname;
const dir = new URL('../backups/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true, mode: 0o700 });
const db = openDb(src);
const name = dir + 'inidea-' + new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.sqlite';
await backup(db, name);
try { chmodSync(name, 0o600); } catch { /* not supported */ }
db.close();
console.log('สำรองแล้ว:', name);
