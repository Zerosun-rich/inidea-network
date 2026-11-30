// Master data kept by the owner: packages (prices), cars, drivers, places, and the booking rules.
import { tx, audit, getSettings, DEFAULT_SETTINGS } from './db.js';
import { fail, M, text, int, code, bool, minutesOf } from './util.js';

export function listAll(db) {
  return {
    packages: db.prepare('SELECT * FROM packages ORDER BY sort,package_id').all(),
    fleet: db.prepare('SELECT * FROM fleet ORDER BY vehicle_id').all(),
    drivers: db.prepare('SELECT d.*, u.username FROM drivers d LEFT JOIN users u ON u.id=d.user_id ORDER BY d.driver_id').all(),
    places: db.prepare('SELECT * FROM places ORDER BY sort,place_id').all()
  };
}

const KINDS = {
  packages: {
    key: 'package_id', label: M('รหัสแพ็กเกจ', 'Package id'),
    read: b => ({ label: text(b.label, { required: true, max: 40, label: M('ชื่อแพ็กเกจ', 'Name') }), label_en: text(b.label_en, { max: 40, label: M('ชื่ออังกฤษ', 'English name') }),
      hours: int(Number(b.hours), { min: 1, max: 16, label: M('จำนวนชั่วโมง', 'Hours') }), max_places: int(Number(b.max_places), { min: 1, max: 20, label: M('จำนวนสถานที่สูงสุด', 'Max places') }),
      price_thb: int(Number(b.price_thb), { min: 0, max: 1_000_000, label: M('ราคา', 'Price') }), sort: int(Number(b.sort || 0), { min: 0, max: 999, label: M('ลำดับ', 'Order') }) })
  },
  fleet: {
    key: 'vehicle_id', label: M('รหัสรถ', 'Vehicle id'),
    read: b => ({ seats: int(Number(b.seats), { min: 1, max: 20, label: M('จำนวนที่นั่ง', 'Seats') }), label: text(b.label, { max: 60, label: M('ชื่อรถ', 'Name') }),
      plate: text(b.plate, { max: 20, label: M('ทะเบียน', 'Plate') }) })
  },
  drivers: {
    key: 'driver_id', label: M('รหัสคนขับ', 'Driver id'),
    read: b => ({ display_name: text(b.display_name, { required: true, max: 60, label: M('ชื่อที่แสดง', 'Display name') }),
      display_name_en: text(b.display_name_en, { max: 60, label: M('ชื่ออังกฤษ', 'English name') }), phone: text(b.phone, { max: 20, label: M('เบอร์โทร', 'Phone') }),
      languages: text(b.languages, { max: 60, label: M('ภาษา', 'Languages') }) })
  },
  places: {
    key: 'place_id', label: M('รหัสสถานที่', 'Place id'),
    read: b => ({ name_th: text(b.name_th, { required: true, max: 80, label: M('ชื่อไทย', 'Thai name') }), name_en: text(b.name_en, { required: true, max: 80, label: M('ชื่ออังกฤษ', 'English name') }),
      area: text(b.area, { max: 40, label: M('พื้นที่', 'Area') }), sort: int(Number(b.sort || 0), { min: 0, max: 999, label: M('ลำดับ', 'Order') }) })
  }
};

/** Add or edit one row. Ids never change (bookings point at them); rows are switched off instead of deleted. */
export function save(db, actor, kind, b) {
  const k = KINDS[kind] || fail('ไม่พบประเภทข้อมูล', 404);
  const id = code(String(b[k.key] || '').toUpperCase(), k.label);
  const row = k.read(b), active = b.active == null ? 1 : (bool(b.active) ? 1 : 0);
  return tx(db, () => {
    const old = db.prepare(`SELECT * FROM ${kind} WHERE ${k.key}=?`).get(id);
    if (kind === 'fleet' && old && row.seats < old.seats) {
      const big = db.prepare(`SELECT booking_id FROM bookings WHERE vehicle_id=? AND passengers>? AND booking_status IN ('pending','confirmed') LIMIT 1`).get(id, row.seats);
      if (big) fail(`ลดที่นั่งไม่ได้: ${big.booking_id} มีผู้โดยสารมากกว่า ${row.seats} คน`);
    }
    const cols = Object.keys(row);
    if (old) db.prepare(`UPDATE ${kind} SET ${cols.map(c => c + '=?').join(',')}, active=? WHERE ${k.key}=?`).run(...cols.map(c => row[c]), active, id);
    else db.prepare(`INSERT INTO ${kind}(${k.key},${cols.join(',')},active) VALUES (?,${cols.map(() => '?').join(',')},?)`).run(id, ...cols.map(c => row[c]), active);
    const changed = old ? cols.filter(c => String(old[c]) !== String(row[c])).concat(old.active !== active ? ['active'] : []) : ['ใหม่'];
    audit(db, actor, old ? 'แก้ไขข้อมูลหลัก' : 'เพิ่มข้อมูลหลัก', kind, id, old ? changed.map(c => c === 'active' ? `active ${old.active}→${active}` : `${c}: ${old[c]} → ${row[c]}`).join(' · ') : JSON.stringify(row));
    return db.prepare(`SELECT * FROM ${kind} WHERE ${k.key}=?`).get(id);
  });
}

const SETTING_RULES = {
  company_name: v => text(v, { required: true, max: 80, label: M('ชื่อบริษัท', 'Company') }),
  company_phone: v => text(v, { max: 30, label: M('เบอร์โทร', 'Phone') }), company_line: v => text(v, { max: 60, label: M('LINE', 'LINE') }),
  company_email: v => text(v, { max: 120, label: M('อีเมล', 'Email') }),
  open_time: v => { const s = text(v, { max: 5 }); if (!/^([01]\d|2[0-3]):(00|30)$/.test(s)) fail('เวลาเปิดต้องเป็น HH:00 หรือ HH:30'); return s; },
  close_time: v => { const s = text(v, { max: 5 }); if (!/^([01]\d|2[0-3]):(00|30)$/.test(s)) fail('เวลาปิดต้องเป็น HH:00 หรือ HH:30'); return s; },
  slot_minutes: v => String(int(Number(v), { min: 15, max: 120, label: M('ช่วงเวลาเริ่ม', 'Slot') })),
  buffer_minutes: v => String(int(Number(v), { min: 0, max: 240, label: M('เวลาพักรถ', 'Buffer') })),
  lead_minutes: v => String(int(Number(v), { min: 0, max: 7 * 24 * 60, label: M('จองล่วงหน้า', 'Lead time') })),
  max_days_ahead: v => String(int(Number(v), { min: 1, max: 365, label: M('จองล่วงหน้าได้สูงสุด', 'Max days') })),
  hold_minutes: v => String(int(Number(v), { min: 5, max: 24 * 60, label: M('เวลาถือคิว', 'Hold') })),
  require_paid_to_confirm: v => bool(v) ? '1' : '0',
  payment_note_th: v => text(v, { max: 600, label: M('ข้อความการชำระ (ไทย)', 'Payment note (TH)') }),
  payment_note_en: v => text(v, { max: 600, label: M('ข้อความการชำระ (อังกฤษ)', 'Payment note (EN)') })
};
export function saveSettings(db, actor, body) {
  const next = {};
  for (const [k, v] of Object.entries(body || {})) if (SETTING_RULES[k]) next[k] = SETTING_RULES[k](v);
  const merged = { ...getSettings(db), ...next };
  if (minutesOf(merged.close_time) - minutesOf(merged.open_time) < 3 * 60) fail('เวลาเปิด–ปิดต้องห่างกันอย่างน้อย 3 ชั่วโมง');
  return tx(db, () => {
    const up = db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    const old = getSettings(db);
    const changed = Object.keys(next).filter(k => old[k] !== next[k]);
    changed.forEach(k => up.run(k, next[k]));
    if (changed.length) audit(db, actor, 'แก้ไขตั้งค่า', 'settings', '', changed.map(k => `${k}: ${old[k]} → ${next[k]}`).join(' · ').slice(0, 900));
    return getSettings(db);
  });
}
export const settingKeys = Object.keys(DEFAULT_SETTINGS);
