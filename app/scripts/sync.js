// npm run sync → push all tabs to the company sheet (needs INI_SHEET_ID and INI_SA_FILE). The sheet becomes a mirror of the app.
import { openDb } from '../src/db.js';
import { sheetsFromEnv, pushAll } from '../src/sheets/gsheets.js';
const sheets = sheetsFromEnv();
if (!sheets) { console.error('ตั้งค่า INI_SHEET_ID=<รหัสชีต> และ INI_SA_FILE=<ไฟล์ service account .json> ก่อน (ดู README)'); process.exit(1); }
const db = openDb(process.env.DB_PATH || new URL('../data/inidea.sqlite', import.meta.url).pathname);
try { for (const t of await pushAll(db, sheets.client, sheets.sheetId)) console.log(t.tab.padEnd(16), t.rows, 'แถว'); }
catch (e) { console.error(e.message); process.exitCode = 1; } finally { db.close(); }
