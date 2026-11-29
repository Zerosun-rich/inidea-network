// SQLite (built into Node) — one file, transactions for stock, constraints that mirror the company sheet's dropdowns.
// Tables named after the sheet tabs (see src/sheets/schema.js for the Thai column mapping).
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync } from 'node:fs';
import { bkkYYMM } from './util.js';

export const PROJECT_STATUS = ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง', 'ส่งมอบ', 'ยกเลิก'];
export const QUOTE_STATUS = ['ร่าง', 'ส่งแล้ว', 'อนุมัติ', 'ยกเลิก'];
export const LINE_KIND = ['อุปกรณ์', 'ค่าแรง', 'บริการ'];
export const MOVE_TYPE = ['รับเข้า', 'เบิกออก'];
export const REQ_STATUS = ['รออนุมัติ', 'อนุมัติ', 'จ่ายแล้ว', 'ไม่อนุมัติ', 'ยกเลิก'];
export const INSTALL_STATUS = ['ติดตั้งแล้ว', 'ส่งมอบแล้ว', 'ส่งเคลม', 'ถอดคืน'];
export const LEAD_STATUS = ['ใหม่', 'ติดต่อแล้ว', 'นัดสำรวจ', 'เป็นโครงการ', 'ปิด'];
export const SERVICES = ['cabling', 'cctv', 'wifi', 'smart'];
export const ROLES = ['owner', 'admin', 'sales', 'stock', 'tech'];
export const LEVELS = ['หัวหน้า', 'ลูกน้อง']; // team structure: a ลูกน้อง may have one หัวหน้า (lead_id); '' = not set yet

const q = list => list.map(s => `'${s}'`).join(',');
const T = "TEXT NOT NULL DEFAULT ''";
// added later (team structure): new databases get them in CREATE TABLE, older ones through ALTER TABLE in openDb
const EMP_COLS = [['level', `TEXT NOT NULL DEFAULT '' CHECK(level IN ('',${q(LEVELS)}))`], ['lead_id', 'TEXT REFERENCES employees(id)']];
const EMP_TEAM = EMP_COLS.map(([c, d]) => `, ${c} ${d}`).join('');

const SCHEMA = `
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS categories(code TEXT PRIMARY KEY CHECK(code GLOB '[A-Z]*' AND length(code)<=12), name TEXT NOT NULL, examples ${T}) STRICT;
CREATE TABLE IF NOT EXISTS employees(id TEXT PRIMARY KEY, name TEXT NOT NULL, duty ${T}, phone ${T}, email ${T},
  status TEXT NOT NULL DEFAULT 'ใช้งาน' CHECK(status IN ('ใช้งาน','พ้นสภาพ'))${EMP_TEAM}) STRICT;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, employee_id TEXT REFERENCES employees(id),
  role TEXT NOT NULL CHECK(role IN (${q(ROLES)})), pass TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
  failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_login ${T}) STRICT;
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL,
  created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL, ip ${T}) STRICT;
CREATE TABLE IF NOT EXISTS suppliers(id TEXT PRIMARY KEY, name TEXT NOT NULL, contact ${T}, phone ${T}, email ${T}, tax_id ${T}, address ${T},
  payment_terms ${T}, claim_channel ${T}) STRICT;
CREATE TABLE IF NOT EXISTS locations(id TEXT PRIMARY KEY, name TEXT NOT NULL, address ${T}, keeper_id TEXT REFERENCES employees(id), note ${T},
  active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL, reorder_point REAL NOT NULL DEFAULT 0 CHECK(reorder_point>=0),
  category TEXT NOT NULL REFERENCES categories(code), brand ${T}, model ${T}, spec ${T}, supplier_id TEXT REFERENCES suppliers(id),
  cost_ref REAL NOT NULL DEFAULT 0 CHECK(cost_ref>=0), price_ref REAL NOT NULL DEFAULT 0 CHECK(price_ref>=0), active INTEGER NOT NULL DEFAULT 1, updated_at ${T}) STRICT;
CREATE TABLE IF NOT EXISTS customers(id TEXT PRIMARY KEY, name TEXT NOT NULL, tax_id ${T}, branch ${T}, contact ${T}, phone ${T}, email ${T},
  address ${T}, note ${T}, created_at ${T}) STRICT;
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), name TEXT NOT NULL,
  system TEXT REFERENCES categories(code), address ${T}, map_link ${T}, coordinator ${T}, site_phone ${T}, owner_id TEXT REFERENCES employees(id),
  start_date ${T}, due_date ${T}, status TEXT NOT NULL DEFAULT 'สำรวจ' CHECK(status IN (${q(PROJECT_STATUS)})), doc_link ${T}, lead_id ${T}, created_at ${T}) STRICT;
CREATE TABLE IF NOT EXISTS movements(id TEXT PRIMARY KEY, date TEXT NOT NULL, doc_no TEXT NOT NULL, site_label ${T}, responsible ${T},
  product_id TEXT NOT NULL REFERENCES products(id), type TEXT NOT NULL CHECK(type IN (${q(MOVE_TYPE)})), qty REAL NOT NULL CHECK(qty>0), note ${T},
  project_id TEXT REFERENCES projects(id), location_id TEXT NOT NULL REFERENCES locations(id), employee_id TEXT REFERENCES employees(id),
  supplier_id TEXT REFERENCES suppliers(id), unit_cost REAL CHECK(unit_cost IS NULL OR unit_cost>=0), evidence ${T},
  source TEXT NOT NULL CHECK(source IN ('opening','purchase','return','issue')), created_at TEXT NOT NULL, created_by INTEGER) STRICT;
CREATE INDEX IF NOT EXISTS movements_stock ON movements(product_id, location_id);
CREATE INDEX IF NOT EXISTS movements_doc ON movements(doc_no);
CREATE TABLE IF NOT EXISTS requisitions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), location_id TEXT NOT NULL REFERENCES locations(id),
  requester_id TEXT REFERENCES employees(id), requester_user INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN (${q(REQ_STATUS)})),
  need_date ${T}, note ${T}, created_at TEXT NOT NULL, approved_by INTEGER, approved_at ${T}, issued_by INTEGER, issued_at ${T}, reason ${T}) STRICT;
CREATE TABLE IF NOT EXISTS requisition_lines(req_id TEXT NOT NULL REFERENCES requisitions(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id), qty REAL NOT NULL CHECK(qty>0), issued REAL NOT NULL DEFAULT 0 CHECK(issued>=0), PRIMARY KEY(req_id, seq)) STRICT;
CREATE TABLE IF NOT EXISTS quotes(id TEXT PRIMARY KEY, date TEXT NOT NULL, customer_name TEXT NOT NULL, project_name ${T},
  status TEXT NOT NULL DEFAULT 'ร่าง' CHECK(status IN (${q(QUOTE_STATUS)})), subtotal REAL NOT NULL DEFAULT 0, vat_rate REAL NOT NULL DEFAULT 0.07 CHECK(vat_rate>=0 AND vat_rate<=0.2),
  net REAL NOT NULL DEFAULT 0, customer_id TEXT REFERENCES customers(id), project_id TEXT REFERENCES projects(id), valid_until ${T}, payment_terms ${T},
  author_id TEXT REFERENCES employees(id), pdf_link ${T}, note ${T}, created_by INTEGER, created_at TEXT NOT NULL, updated_at ${T},
  sent_at ${T}, decided_at ${T}) STRICT;
CREATE TABLE IF NOT EXISTS quote_lines(quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE, seq INTEGER NOT NULL, description TEXT NOT NULL,
  unit ${T}, qty REAL NOT NULL CHECK(qty>0), unit_price REAL NOT NULL CHECK(unit_price>=0), amount REAL NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN (${q(LINE_KIND)})), product_id TEXT REFERENCES products(id), PRIMARY KEY(quote_id, seq)) STRICT;
CREATE TABLE IF NOT EXISTS installs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), product_id TEXT NOT NULL REFERENCES products(id),
  serial ${T}, spot ${T}, install_date ${T}, tech_id TEXT REFERENCES employees(id), warranty_end ${T}, req_doc_no ${T},
  status TEXT NOT NULL DEFAULT 'ติดตั้งแล้ว' CHECK(status IN (${q(INSTALL_STATUS)})), link ${T}) STRICT;
CREATE TABLE IF NOT EXISTS leads(id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, line_id ${T}, email ${T},
  area TEXT NOT NULL, address ${T}, services TEXT NOT NULL, detail ${T}, preferred_date ${T}, consent_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ใหม่' CHECK(status IN (${q(LEAD_STATUS)})), assigned_to TEXT REFERENCES employees(id), customer_id ${T}, project_id ${T},
  note ${T}, ip_hash ${T}) STRICT;
CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, mime TEXT NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')), bytes BLOB NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS portfolio(id TEXT PRIMARY KEY, service TEXT NOT NULL CHECK(service IN (${q(SERVICES)})), title TEXT NOT NULL, caption ${T}, place ${T},
  media_id TEXT NOT NULL REFERENCES media(id), published INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS counters(name TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;
-- a form sent twice (double tap, retry on a bad connection) returns the first result instead of a second document
CREATE TABLE IF NOT EXISTS idem(token TEXT PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER, username ${T}, action TEXT NOT NULL, entity ${T}, entity_id ${T},
  detail ${T}, ip ${T}) STRICT;
CREATE INDEX IF NOT EXISTS audit_at ON audit(at);
`;

/** Open (or create) the database. The file is readable by its owner only (it holds customer contacts and costs). */
export function openDb(path = ':memory:') {
  const fresh = path !== ':memory:' && !existsSync(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  db.exec(SCHEMA);
  const have = new Set(db.prepare('PRAGMA table_info(employees)').all().map(c => c.name));
  for (const [c, d] of EMP_COLS) if (!have.has(c)) db.exec(`ALTER TABLE employees ADD COLUMN ${c} ${d}`);
  if (fresh) try { chmodSync(path, 0o600); } catch { /* not supported on this OS */ }
  const seeded = db.prepare("SELECT value FROM meta WHERE key='schema'").get();
  if (!seeded) {
    db.prepare("INSERT INTO meta(key,value) VALUES('schema','1')").run();
    // the company sheet's หมวดระบบ tab
    const cat = db.prepare('INSERT OR IGNORE INTO categories(code,name,examples) VALUES (?,?,?)');
    [['LAN', 'สายสัญญาณ LAN', 'สาย Cat6, Patch Panel, Keystone'], ['FIBER', 'เคเบิลใยแก้วนำแสง', 'สาย Fiber, ODF, Pigtail'],
     ['CCTV', 'กล้องวงจรปิด', 'กล้อง IP, NVR'], ['NET', 'เครือข่ายและอินเทอร์เน็ต', 'Router, Switch, Access Point'],
     ['SMART', 'Smart System', 'Controller, Sensor, Gateway']].forEach(r => cat.run(...r));
    const set = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
    Object.entries(DEFAULT_SETTINGS).forEach(([k, v]) => set.run(k, String(v)));
  }
  return db;
}

export const DEFAULT_SETTINGS = {
  company_name: 'IN IDEA NETWORK', company_legal: '', company_address: '', company_tax_id: '', company_phone: '', company_email: '',
  company_line: '', service_area: '', vat_rate: '0.07', quote_valid_days: '30', payment_terms: 'ชำระ 50% เมื่ออนุมัติ ส่วนที่เหลือเมื่อส่งมอบงาน',
  quote_footer: 'ราคานี้รวมการติดตั้งและทดสอบตามรายการ ไม่รวมงานโยธาหรือรายการที่ไม่ได้ระบุ'
};

/** Run fn inside BEGIN IMMEDIATE … COMMIT (stock and numbering must not interleave). */
export function tx(db, fn) {
  if (db.inTx) return fn();
  db.exec('BEGIN IMMEDIATE');
  db.inTx = true;
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  finally { db.inTx = false; }
}

/** Next number for a series: C-0001, QT-2611-0001, MV-000001 … (call inside tx). */
export function nextId(db, prefix, { width = 4, monthly = false } = {}) {
  const name = monthly ? prefix + '-' + bkkYYMM() : prefix;
  db.prepare('INSERT INTO counters(name,value) VALUES (?,1) ON CONFLICT(name) DO UPDATE SET value=value+1').run(name);
  const { value } = db.prepare('SELECT value FROM counters WHERE name=?').get(name);
  return name + '-' + String(value).padStart(width, '0');
}

/** Same token sent again → the id made the first time; otherwise run make() and remember its id (inside tx). */
export function once(db, kind, token, make) {
  if (token) {
    const hit = db.prepare('SELECT ref FROM idem WHERE token=? AND kind=?').get(token, kind);
    if (hit) return { id: hit.ref, replay: true };
  }
  const id = make();
  if (token) db.prepare('INSERT INTO idem(token,kind,ref,created_at) VALUES (?,?,?,?)').run(token, kind, id, new Date().toISOString());
  return { id, replay: false };
}

export function getSettings(db) {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
}
