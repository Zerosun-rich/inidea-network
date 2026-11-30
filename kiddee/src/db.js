// SQLite (built into Node). Table and column names follow the KIDDEE development sheet:
// Packages(package_id,label,hours,max_places,price_thb) · Fleet(vehicle_id,seats) · Drivers(driver_id,display_name)
// Places(place_id,name_th,name_en) · Bookings(booking_id,package_id,place_ids,vehicle_id,driver_id,start_at,end_at,passengers,booking_status,payment_status)
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync } from 'node:fs';
import { nowIso } from './util.js';

// Booking and payment are two separate state machines (see booking.js for the allowed moves).
export const BOOKING_STATUS = ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'expired', 'no_show'];
export const PAYMENT_STATUS = ['unpaid', 'awaiting_review', 'paid', 'rejected', 'refunded'];
export const ROLES = ['owner', 'dispatcher', 'driver'];

const q = list => list.map(s => `'${s}'`).join(',');
const T = "TEXT NOT NULL DEFAULT ''";
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS packages(package_id TEXT PRIMARY KEY, label TEXT NOT NULL, label_en ${T}, hours INTEGER NOT NULL CHECK(hours BETWEEN 1 AND 16),
  max_places INTEGER NOT NULL CHECK(max_places BETWEEN 1 AND 20), price_thb INTEGER NOT NULL DEFAULT 0 CHECK(price_thb>=0),
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS fleet(vehicle_id TEXT PRIMARY KEY, seats INTEGER NOT NULL CHECK(seats BETWEEN 1 AND 20), label ${T}, plate ${T},
  active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name ${T},
  role TEXT NOT NULL CHECK(role IN (${q(ROLES)})), pass TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1,
  failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_login ${T}) STRICT;
CREATE TABLE IF NOT EXISTS drivers(driver_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, display_name_en ${T}, phone ${T}, languages ${T},
  user_id INTEGER UNIQUE REFERENCES users(id), active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE TABLE IF NOT EXISTS places(place_id TEXT PRIMARY KEY, name_th TEXT NOT NULL, name_en TEXT NOT NULL, area ${T}, sample INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS bookings(booking_id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES packages(package_id),
  vehicle_id TEXT NOT NULL REFERENCES fleet(vehicle_id), driver_id TEXT NOT NULL REFERENCES drivers(driver_id),
  start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, block_end_ms INTEGER NOT NULL,
  passengers INTEGER NOT NULL CHECK(passengers BETWEEN 1 AND 20), price_thb INTEGER NOT NULL CHECK(price_thb>=0),
  booking_status TEXT NOT NULL DEFAULT 'pending' CHECK(booking_status IN (${q(BOOKING_STATUS)})),
  payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK(payment_status IN (${q(PAYMENT_STATUS)})),
  hold_until INTEGER NOT NULL DEFAULT 0, customer_name TEXT NOT NULL, phone TEXT NOT NULL, email ${T}, lang TEXT NOT NULL DEFAULT 'th' CHECK(lang IN ('th','en')),
  pickup ${T}, note ${T}, driver_pref TEXT NOT NULL DEFAULT 'any', payment_ref ${T}, cancel_reason ${T}, source TEXT NOT NULL DEFAULT 'web',
  consent_at ${T}, created_at TEXT NOT NULL, created_by INTEGER, updated_at ${T},
  CHECK(end_ms>start_ms AND block_end_ms>=end_ms)) STRICT;
CREATE INDEX IF NOT EXISTS bookings_vehicle ON bookings(vehicle_id, start_ms);
CREATE INDEX IF NOT EXISTS bookings_driver ON bookings(driver_id, start_ms);
CREATE INDEX IF NOT EXISTS bookings_phone ON bookings(phone, start_ms);
CREATE TABLE IF NOT EXISTS booking_places(booking_id TEXT NOT NULL REFERENCES bookings(booking_id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  place_id TEXT NOT NULL REFERENCES places(place_id), PRIMARY KEY(booking_id, seq)) STRICT;
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL,
  created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL, ip ${T}) STRICT;
-- the same booking sent twice (double tap, retry on a bad connection) returns the first booking
CREATE TABLE IF NOT EXISTS idem(token TEXT PRIMARY KEY, booking_id TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER, username ${T}, action TEXT NOT NULL, entity ${T}, entity_id ${T},
  detail ${T}, ip ${T}) STRICT;
CREATE INDEX IF NOT EXISTS audit_entity ON audit(entity, entity_id);
`;

export const DEFAULT_SETTINGS = {
  company_name: 'KIDDEE Samui Journey', company_phone: '', company_line: '', company_email: '',
  open_time: '08:00', close_time: '20:00',   // first pick-up and latest drop-off (Bangkok time)
  slot_minutes: '30',                        // start times offered every 30 minutes
  buffer_minutes: '30',                      // car and driver rest / charge / travel between two trips
  lead_minutes: '180',                       // book at least 3 hours ahead on the website
  max_days_ahead: '90',
  hold_minutes: '30',                        // an unpaid web booking keeps its slot this long, then expires
  require_paid_to_confirm: '1',
  payment_note_th: 'โอนเข้าบัญชีบริษัทหรือ PromptPay แล้วแจ้งเลขอ้างอิงการโอนในหน้านี้ ทีมงานจะตรวจและยืนยันการจอง (ตัวอย่าง DEV — ยังไม่ได้เชื่อมระบบรับชำระจริง)',
  payment_note_en: 'Pay by bank transfer or PromptPay, then enter the transfer reference here. Our team will check it and confirm your trip. (DEV sample — no real payment gateway yet)'
};

/** Development data from the KIDDEE sheet. price_thb is empty in the sheet: the numbers below are DEV samples to replace in หลังบ้าน → ข้อมูลหลัก. */
export const SHEET_DATA = {
  packages: [['P3', '3 ชั่วโมง', '3 hours', 3, 3, 1500], ['P6', '6 ชั่วโมง', '6 hours', 6, 6, 2700], ['P8', '8 ชั่วโมง', '8 hours', 8, 8, 3400], ['PD', 'เต็มวัน', 'Full day', 10, 10, 4200]],
  fleet: [['EV01', 3], ['EV02', 3], ['EV03', 3]],
  drivers: [['D01', 'คนขับตัวอย่าง A', 'Sample driver A'], ['D02', 'คนขับตัวอย่าง B', 'Sample driver B']],
  places: [['L01', 'วัดพระใหญ่', 'Big Buddha Temple', 'บ่อผุด', 0], ['L02', 'หาดละไม', 'Lamai Beach', 'ละไม', 0],
    // extra DEV places so the "choose places" step has something to choose from (marked sample=1)
    ['L03', 'หมู่บ้านชาวประมงบ่อผุด', "Fisherman's Village", 'บ่อผุด', 1], ['L04', 'น้ำตกหน้าเมือง', 'Na Muang Waterfall', 'หน้าเมือง', 1],
    ['L05', 'หินตาหินยาย', 'Hin Ta Hin Yai', 'ละไม', 1], ['L06', 'จุดชมวิวลาดเกาะ', 'Lad Koh Viewpoint', 'เฉวง', 1]]
};

export function openDb(path = ':memory:') {
  const fresh = path !== ':memory:' && !existsSync(path);
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  db.exec(SCHEMA);
  if (fresh) try { chmodSync(path, 0o600); } catch { /* not supported */ }
  if (!db.prepare("SELECT 1 FROM meta WHERE key='schema'").get()) {
    tx(db, () => {
      db.prepare("INSERT INTO meta(key,value) VALUES('schema','1')").run();
      const set = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)');
      Object.entries(DEFAULT_SETTINGS).forEach(([k, v]) => set.run(k, v));
      const p = db.prepare('INSERT INTO packages(package_id,label,label_en,hours,max_places,price_thb,sort) VALUES (?,?,?,?,?,?,?)');
      SHEET_DATA.packages.forEach((r, i) => p.run(...r, i));
      const f = db.prepare('INSERT INTO fleet(vehicle_id,seats,label) VALUES (?,?,?)');
      SHEET_DATA.fleet.forEach(r => f.run(...r, 'รถ EV ' + r[1] + ' ที่นั่ง'));
      const d = db.prepare('INSERT INTO drivers(driver_id,display_name,display_name_en) VALUES (?,?,?)');
      SHEET_DATA.drivers.forEach(r => d.run(...r));
      const l = db.prepare('INSERT INTO places(place_id,name_th,name_en,area,sample,sort) VALUES (?,?,?,?,?,?)');
      SHEET_DATA.places.forEach((r, i) => l.run(...r, i));
    });
  }
  return db;
}

/** BEGIN IMMEDIATE … COMMIT: the availability check and the insert of a booking can never interleave with another booking. */
export function tx(db, fn) {
  if (db.inTx) return fn();
  db.exec('BEGIN IMMEDIATE');
  db.inTx = true;
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  finally { db.inTx = false; }
}

export function getSettings(db) {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of db.prepare('SELECT key,value FROM settings').all()) out[r.key] = r.value;
  return out;
}

export function audit(db, actor, action, entity = '', entityId = '', detail = '') {
  db.prepare('INSERT INTO audit(at,user_id,username,action,entity,entity_id,detail,ip) VALUES (?,?,?,?,?,?,?,?)')
    .run(nowIso(), actor?.userId || null, actor?.username || (actor?.public ? 'ลูกค้า (หน้าเว็บ)' : 'ระบบ'), action, entity, String(entityId || ''),
      String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 1000), actor?.ipHash || '');
}
