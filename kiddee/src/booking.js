// Bookings: availability, the server-side checks (price, seats, places, car and driver queues) and the two status machines.
// Rule: the browser only suggests. Every number that matters is worked out again here, inside one transaction.
import { randomInt } from 'node:crypto';
import { tx, getSettings, audit, BOOKING_STATUS, PAYMENT_STATUS } from './db.js';
import { fail, M, text, int, oneOf, ymd, time, phone, email, idemKey, bool, bkkDate, bkkTime, bkkIso, bkkMs, minutesOf, hhmm, addDays, nowIso, MIN } from './util.js';

/* A booking holds its car and driver from start until end + buffer, while it is:
   confirmed / in_progress, or pending and (payment sent or paid, or still inside its hold time, or made by staff = no hold). */
const BLOCKING = `(b.booking_status IN ('confirmed','in_progress') OR (b.booking_status='pending' AND
  (b.payment_status IN ('awaiting_review','paid') OR b.hold_until=0 OR b.hold_until>:now)))`;

export const BOOKING_MOVES = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled', 'no_show'],
  in_progress: ['completed'],
  completed: [], cancelled: [], expired: [], no_show: []
};
export const PAYMENT_MOVES = {
  unpaid: ['awaiting_review', 'paid'],
  awaiting_review: ['paid', 'rejected'],
  rejected: ['awaiting_review', 'paid'],
  paid: ['refunded'],
  refunded: []
};
export const LABELS = {
  booking: { pending: M('รอยืนยัน', 'Pending'), confirmed: M('ยืนยันแล้ว', 'Confirmed'), in_progress: M('กำลังเดินทาง', 'On the trip'), completed: M('เสร็จสิ้น', 'Completed'),
    cancelled: M('ยกเลิก', 'Cancelled'), expired: M('หมดเวลา', 'Expired'), no_show: M('ลูกค้าไม่มา', 'No-show') },
  payment: { unpaid: M('ยังไม่ชำระ', 'Unpaid'), awaiting_review: M('รอตรวจสอบการชำระ', 'Payment under review'), paid: M('ชำระแล้ว', 'Paid'),
    rejected: M('ตรวจไม่ผ่าน', 'Payment not accepted'), refunded: M('คืนเงินแล้ว', 'Refunded') }
};

const cfg = db => {
  const s = getSettings(db);
  return { ...s, open: minutesOf(s.open_time), close: minutesOf(s.close_time), step: +s.slot_minutes, buffer: +s.buffer_minutes,
    lead: +s.lead_minutes, maxDays: +s.max_days_ahead, hold: +s.hold_minutes, requirePaid: s.require_paid_to_confirm === '1' };
};

/** Unpaid web bookings whose hold ran out give their slot back. Called before every availability check and booking. */
export function sweepExpired(db, now = Date.now()) {
  const rows = db.prepare(`SELECT booking_id FROM bookings WHERE booking_status='pending' AND payment_status IN ('unpaid','rejected') AND hold_until>0 AND hold_until<=?`).all(now);
  if (!rows.length) return 0;
  const up = db.prepare("UPDATE bookings SET booking_status='expired', updated_at=? WHERE booking_id=?");
  for (const r of rows) { up.run(nowIso(), r.booking_id); audit(db, null, 'หมดเวลาชำระ ปล่อยคิว', 'booking', r.booking_id); }
  return rows.length;
}

/* ---------- catalog (what the customer site may know: no phone numbers, no staff data) ---------- */
export function catalog(db, now = Date.now()) {
  const c = cfg(db);
  return {
    company: { name: c.company_name, phone: c.company_phone, line: c.company_line, email: c.company_email },
    packages: db.prepare('SELECT package_id,label,label_en,hours,max_places,price_thb FROM packages WHERE active=1 ORDER BY sort,package_id').all(),
    places: db.prepare('SELECT place_id,name_th,name_en,area FROM places WHERE active=1 ORDER BY sort,place_id').all(),
    drivers: db.prepare('SELECT driver_id,display_name,display_name_en,languages FROM drivers WHERE active=1 ORDER BY driver_id').all(),
    max_passengers: db.prepare('SELECT COALESCE(MAX(seats),0) AS n FROM fleet WHERE active=1').get().n,
    rules: { open_time: c.open_time, close_time: c.close_time, slot_minutes: c.step, lead_minutes: c.lead, max_days_ahead: c.maxDays, hold_minutes: c.hold,
      today: bkkDate(now), last_day: addDays(bkkDate(now), c.maxDays), timezone: 'Asia/Bangkok' },
    payment_note: { th: c.payment_note_th, en: c.payment_note_en }
  };
}

/* ---------- availability ---------- */
function loadDay(db, date, now, exceptId = '') {
  const from = bkkMs(date, '00:00') - 24 * 60 * MIN, to = bkkMs(date, '00:00') + 48 * 60 * MIN;
  return db.prepare(`SELECT b.booking_id,b.vehicle_id,b.driver_id,b.start_ms,b.block_end_ms FROM bookings b
    WHERE b.start_ms<:to AND b.block_end_ms>:from AND b.booking_id<>:except AND ${BLOCKING}`).all({ to, from, now, except: exceptId });
}
const clash = (rows, key, id, s, e) => rows.some(r => r[key] === id && r.start_ms < e && s < r.block_end_ms);

function slotTimes(c, hours) {
  const out = [];
  for (let m = c.open; m + hours * 60 <= c.close; m += c.step) out.push(hhmm(m));
  return out;
}

/** Who and what is free for one start time. Cars: smallest that fits, then the least used that day. */
function freeAt(db, c, day, pkg, date, hm, passengers) {
  const s = bkkMs(date, hm), e = s + pkg.hours * 60 * MIN, be = e + c.buffer * MIN;
  const use = (key, id) => day.filter(r => r[key] === id).length;
  const cars = db.prepare('SELECT vehicle_id,seats FROM fleet WHERE active=1 AND seats>=? ORDER BY seats,vehicle_id').all(passengers)
    .filter(v => !clash(day, 'vehicle_id', v.vehicle_id, s, be)).sort((a, b) => a.seats - b.seats || use('vehicle_id', a.vehicle_id) - use('vehicle_id', b.vehicle_id) || a.vehicle_id.localeCompare(b.vehicle_id));
  const drivers = db.prepare('SELECT driver_id FROM drivers WHERE active=1 ORDER BY driver_id').all()
    .filter(d => !clash(day, 'driver_id', d.driver_id, s, be)).sort((a, b) => use('driver_id', a.driver_id) - use('driver_id', b.driver_id) || a.driver_id.localeCompare(b.driver_id));
  return { s, e, be, cars, drivers: drivers.map(d => d.driver_id) };
}

function checkDate(c, date, now, staff) {
  const today = bkkDate(now);
  if (date < (staff ? addDays(today, -1) : today) || date > addDays(today, c.maxDays))
    fail(M(`เลือกวันได้ตั้งแต่วันนี้ถึงอีก ${c.maxDays} วัน`, `Please choose a date within the next ${c.maxDays} days`));
}
const getPkg = (db, id) => db.prepare('SELECT * FROM packages WHERE package_id=? AND active=1').get(String(id || '')) || fail(M('กรุณาเลือกแพ็กเกจ', 'Please choose a package'));

/** Start times of one day for a package and party size, with the drivers free at each. */
export function availability(db, input, { now = Date.now(), staff = false } = {}) {
  sweepExpired(db, now);
  const c = cfg(db), pkg = getPkg(db, input.package_id), date = ymd(input.date);
  const passengers = int(Number(input.passengers || 1), { min: 1, max: 20, label: M('จำนวนผู้โดยสาร', 'Passengers') });
  checkDate(c, date, now, staff);
  const maxSeats = db.prepare('SELECT COALESCE(MAX(seats),0) AS n FROM fleet WHERE active=1').get().n;
  if (passengers > maxSeats) fail(M(`รถหนึ่งคันนั่งได้ไม่เกิน ${maxSeats} คน`, `One car seats up to ${maxSeats}`), 400, 'too_many_passengers');
  const day = loadDay(db, date, now), minStart = now + (staff ? 0 : c.lead * MIN);
  const pref = String(input.driver || 'any');
  const slots = slotTimes(c, pkg.hours).map(t => {
    const f = freeAt(db, c, day, pkg, date, t, passengers);
    const drivers = f.cars.length ? f.drivers : [];
    const early = f.s < minStart;
    return { time: t, end: bkkTime(f.e), available: !early && (pref === 'any' ? drivers.length > 0 : drivers.includes(pref)), drivers: early ? [] : drivers, too_soon: early };
  });
  return { date, package_id: pkg.package_id, passengers, slots };
}

/* ---------- create ---------- */
const ID_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newId(db, date) {
  for (;;) {
    const id = 'KD' + date.slice(2).replace(/-/g, '') + '-' + Array.from({ length: 4 }, () => ID_ABC[randomInt(ID_ABC.length)]).join('');
    if (!db.prepare('SELECT 1 FROM bookings WHERE booking_id=?').get(id)) return id;
  }
}

/**
 * Make a booking. input: package_id, place_ids[], date, time, driver ('any' | driver_id), passengers, name, phone, email, pickup, note,
 * lang, quoted_price (what the visitor saw), consent, idem_key. Staff bookings (actor set) skip the lead time and the hold.
 */
export function createBooking(db, input, { actor = null, now = Date.now() } = {}) {
  const staff = !!actor;
  const key = idemKey(input.idem_key);
  const c = cfg(db);
  // everything that does not depend on other bookings is checked before taking the write lock
  const pkg = getPkg(db, input.package_id);
  const ids = Array.isArray(input.place_ids) ? input.place_ids.map(String) : [];
  if (!ids.length) fail(M('กรุณาเลือกสถานที่อย่างน้อย 1 แห่ง', 'Please choose at least one place'));
  if (new Set(ids).size !== ids.length) fail(M('เลือกสถานที่ซ้ำ', 'The same place was chosen twice'));
  if (ids.length > pkg.max_places) fail(M(`แพ็กเกจ ${pkg.label} เลือกได้ไม่เกิน ${pkg.max_places} แห่ง`, `${pkg.label_en || pkg.label} allows up to ${pkg.max_places} places`), 400, 'too_many_places');
  const places = ids.map(id => db.prepare('SELECT place_id FROM places WHERE place_id=? AND active=1').get(id) || fail(M('ไม่พบสถานที่ที่เลือก', 'A chosen place is not available')));
  const date = ymd(input.date), t = time(input.time);
  checkDate(c, date, now, staff);
  if (!slotTimes(c, pkg.hours).includes(t)) fail(M('เวลาที่เลือกไม่อยู่ในช่วงให้บริการ', 'That time is outside our service hours'), 400, 'bad_time');
  const start = bkkMs(date, t);
  if (start < now + (staff ? 0 : c.lead * MIN)) fail(M(`กรุณาจองล่วงหน้าอย่างน้อย ${c.lead / 60} ชั่วโมง`, `Please book at least ${c.lead / 60} hours ahead`), 400, 'too_soon');
  const maxSeats = db.prepare('SELECT COALESCE(MAX(seats),0) AS n FROM fleet WHERE active=1').get().n;
  const passengers = int(Number(input.passengers), { min: 1, max: 20, label: M('จำนวนผู้โดยสาร', 'Passengers') });
  if (passengers > maxSeats) fail(M(`รถหนึ่งคันนั่งได้ไม่เกิน ${maxSeats} คน กรุณาติดต่อเราสำหรับกลุ่มใหญ่`, `One car seats up to ${maxSeats}. Please contact us for larger groups`), 400, 'too_many_passengers');
  const pref = String(input.driver || 'any');
  if (pref !== 'any' && !db.prepare('SELECT 1 FROM drivers WHERE driver_id=? AND active=1').get(pref)) fail(M('ไม่พบคนขับที่เลือก', 'The chosen driver is not available'));
  const name = text(input.name, { required: true, max: 80, label: M('ชื่อผู้จอง', 'Name') });
  const tel = phone(input.phone), mail = email(input.email);
  const pickup = text(input.pickup, { required: true, max: 200, label: M('จุดรับ', 'Pick-up point') });
  const note = text(input.note, { max: 500, label: M('หมายเหตุ', 'Note') });
  const lang = input.lang === 'en' ? 'en' : 'th';
  if (!staff && !bool(input.consent)) fail(M('กรุณายอมรับเงื่อนไขการจองและการใช้ข้อมูล', 'Please accept the booking terms and privacy notice'));
  // the price is the server's: a visitor who saw a different price (changed since, or edited the page) is told so
  if (!staff || input.quoted_price != null) {
    const quoted = Number(input.quoted_price);
    if (quoted !== pkg.price_thb) fail(M(`ราคาแพ็กเกจเปลี่ยนเป็น ${pkg.price_thb.toLocaleString()} บาท กรุณาตรวจสอบอีกครั้ง`, `The package price is now ${pkg.price_thb.toLocaleString()} THB. Please check again`), 409, 'price_changed');
  }

  return tx(db, () => {
    if (key) {
      const hit = db.prepare('SELECT booking_id FROM idem WHERE token=?').get(key);
      if (hit) return { booking: getBooking(db, hit.booking_id), replay: true };
    }
    sweepExpired(db, now);
    // the same person pressing "book" twice without a key (old page, two tabs): one booking
    const dup = db.prepare(`SELECT b.booking_id FROM bookings b WHERE b.phone=:tel AND b.start_ms=:start AND b.package_id=:pkg AND b.created_at>:since AND ${BLOCKING}`)
      .get({ tel, start, pkg: pkg.package_id, since: new Date(now - 10 * MIN).toISOString(), now });
    if (dup) return { booking: getBooking(db, dup.booking_id), replay: true };
    const day = loadDay(db, date, now);
    const f = freeAt(db, c, day, pkg, date, t, passengers);
    const driver = pref === 'any' ? f.drivers[0] : (f.drivers.includes(pref) ? pref : null);
    const car = f.cars[0];
    if (!car || !driver) fail(pref !== 'any' && car
      ? M('คนขับที่เลือกไม่ว่างในเวลานี้แล้ว กรุณาเลือกเวลาหรือคนขับอื่น', 'That driver has just been booked for this time. Please pick another time or driver')
      : M('เวลานี้เพิ่งถูกจองไปแล้ว กรุณาเลือกเวลาอื่น', 'This time has just been booked. Please pick another time'), 409, 'slot_taken');
    const id = newId(db, date), at = new Date(now).toISOString();
    db.prepare(`INSERT INTO bookings(booking_id,package_id,vehicle_id,driver_id,start_ms,end_ms,block_end_ms,passengers,price_thb,booking_status,payment_status,
      hold_until,customer_name,phone,email,lang,pickup,note,driver_pref,source,consent_at,created_at,created_by,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,'pending','unpaid',?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, pkg.package_id, car.vehicle_id, driver, f.s, f.e, f.be, passengers, pkg.price_thb, staff ? 0 : now + c.hold * MIN,
        name, tel, mail, lang, pickup, note, pref, staff ? 'staff' : 'web', staff ? '' : at, at, actor?.userId || null, at);
    const ins = db.prepare('INSERT INTO booking_places(booking_id,seq,place_id) VALUES (?,?,?)');
    places.forEach((p, i) => ins.run(id, i + 1, p.place_id));
    if (key) db.prepare('INSERT INTO idem(token,booking_id,created_at) VALUES (?,?,?)').run(key, id, at);
    audit(db, actor || { public: true, ipHash: input.ipHash }, staff ? 'สร้างการจอง (ทีมงาน)' : 'จองผ่านหน้าเว็บ', 'booking', id,
      `${pkg.package_id} ${date} ${t} ${car.vehicle_id} ${driver} ${passengers} คน ${pkg.price_thb} บาท`);
    return { booking: getBooking(db, id), replay: false };
  });
}

/* ---------- read ---------- */
export function getBooking(db, id) {
  const b = db.prepare(`SELECT b.*, p.label AS package_label, p.label_en AS package_label_en, p.hours, d.display_name AS driver_name, d.display_name_en AS driver_name_en,
    d.phone AS driver_phone FROM bookings b JOIN packages p ON p.package_id=b.package_id JOIN drivers d ON d.driver_id=b.driver_id WHERE b.booking_id=?`).get(String(id || ''));
  if (!b) return null;
  b.places = db.prepare('SELECT bp.place_id, l.name_th, l.name_en FROM booking_places bp JOIN places l ON l.place_id=bp.place_id WHERE bp.booking_id=? ORDER BY bp.seq').all(b.booking_id);
  return shape(b);
}
const shape = b => ({
  ...b, place_ids: b.places ? b.places.map(p => p.place_id).join(',') : undefined,
  start_at: bkkIso(b.start_ms), end_at: bkkIso(b.end_ms), date: bkkDate(b.start_ms), time: bkkTime(b.start_ms), end_time: bkkTime(b.end_ms),
  hold_until_at: b.hold_until ? bkkIso(b.hold_until) : ''
});

/** What the customer sees with booking number + phone: their own trip, nothing about other trips or staff contacts. */
export function publicView(db, b) {
  const s = getSettings(db);
  return {
    booking_id: b.booking_id, package_id: b.package_id, package_label: b.package_label, package_label_en: b.package_label_en, hours: b.hours,
    places: b.places.map(({ place_id, name_th, name_en }) => ({ place_id, name_th, name_en })), start_at: b.start_at, end_at: b.end_at, date: b.date,
    time: b.time, end_time: b.end_time, passengers: b.passengers, price_thb: b.price_thb, booking_status: b.booking_status, payment_status: b.payment_status,
    hold_until_at: b.booking_status === 'pending' && ['unpaid', 'rejected'].includes(b.payment_status) ? b.hold_until_at : '',
    driver_name: b.driver_name, driver_name_en: b.driver_name_en, vehicle_id: b.vehicle_id, customer_name: b.customer_name, pickup: b.pickup,
    payment_ref: b.payment_ref ? '••••' + b.payment_ref.slice(-4) : '',
    can_pay: b.booking_status === 'pending' && ['unpaid', 'rejected'].includes(b.payment_status),
    can_cancel: b.booking_status === 'pending' && ['unpaid', 'rejected'].includes(b.payment_status),
    payment_note: { th: s.payment_note_th, en: s.payment_note_en }
  };
}

/** Booking number + phone must both match; the answer is the same whichever is wrong. */
export function findForCustomer(db, id, tel, now = Date.now()) {
  sweepExpired(db, now);
  const bid = text(id, { max: 20 }).toUpperCase();
  let p = ''; try { p = phone(tel); } catch { /* same answer as not found */ }
  const b = bid && p ? getBooking(db, bid) : null;
  if (!b || b.phone !== p) fail(M('ไม่พบการจอง ตรวจสอบเลขที่การจองและเบอร์โทรอีกครั้ง', 'Booking not found. Please check the booking number and phone'), 404, 'not_found');
  return b;
}

export function customerPayment(db, id, tel, ref, { now = Date.now(), ipHash = '' } = {}) {
  return tx(db, () => {
    const b = findForCustomer(db, id, tel, now);
    if (b.booking_status !== 'pending' || !['unpaid', 'rejected'].includes(b.payment_status))
      fail(M('การจองนี้แจ้งชำระไม่ได้แล้ว กรุณาติดต่อเรา', 'Payment can no longer be sent for this booking. Please contact us'), 409, 'cannot_pay');
    const r = text(ref, { required: true, max: 60, label: M('เลขอ้างอิงการโอน', 'Transfer reference') });
    db.prepare("UPDATE bookings SET payment_status='awaiting_review', payment_ref=?, updated_at=? WHERE booking_id=?").run(r, nowIso(), b.booking_id);
    audit(db, { public: true, ipHash }, 'ลูกค้าแจ้งชำระเงิน', 'booking', b.booking_id, 'payment: ' + b.payment_status + ' → awaiting_review');
    return getBooking(db, b.booking_id);
  });
}

export function customerCancel(db, id, tel, { now = Date.now(), ipHash = '' } = {}) {
  return tx(db, () => {
    const b = findForCustomer(db, id, tel, now);
    if (b.booking_status !== 'pending' || !['unpaid', 'rejected'].includes(b.payment_status))
      fail(M('ยกเลิกเองไม่ได้หลังแจ้งชำระแล้ว กรุณาติดต่อเรา', 'Bookings with a payment sent can only be cancelled by our team. Please contact us'), 409, 'cannot_cancel');
    db.prepare("UPDATE bookings SET booking_status='cancelled', cancel_reason='ลูกค้ายกเลิกเอง', updated_at=? WHERE booking_id=?").run(nowIso(), b.booking_id);
    audit(db, { public: true, ipHash }, 'ลูกค้ายกเลิกการจอง', 'booking', b.booking_id, 'booking: pending → cancelled');
    return getBooking(db, b.booking_id);
  });
}

/* ---------- team: status changes, re-assignment ---------- */
export function setBookingStatus(db, actor, id, next, reason = '', { now = Date.now() } = {}) {
  return tx(db, () => {
    sweepExpired(db, now);
    const b = getBooking(db, id) || fail('ไม่พบการจอง', 404);
    oneOf(next, BOOKING_STATUS, M('สถานะการจอง', 'Booking status'));
    if (!BOOKING_MOVES[b.booking_status].includes(next)) fail(`เปลี่ยนจาก "${LABELS.booking[b.booking_status].th}" เป็น "${LABELS.booking[next].th}" ไม่ได้`, 409);
    if (next === 'confirmed' && cfg(db).requirePaid && b.payment_status !== 'paid') fail('ต้องตรวจการชำระเป็น "ชำระแล้ว" ก่อนยืนยันการจอง', 409);
    if (next === 'in_progress' && now < b.start_ms - 2 * 3600_000) fail('เริ่มทริปได้ไม่เกิน 2 ชั่วโมงก่อนเวลานัด', 409);
    const why = text(reason, { max: 200, label: M('เหตุผล', 'Reason') });
    if (next === 'cancelled' && !why) fail('กรุณาระบุเหตุผลที่ยกเลิก');
    db.prepare('UPDATE bookings SET booking_status=?, cancel_reason=CASE WHEN ?<>\'\' THEN ? ELSE cancel_reason END, updated_at=? WHERE booking_id=?').run(next, why, why, nowIso(), b.booking_id);
    audit(db, actor, 'เปลี่ยนสถานะการจอง', 'booking', b.booking_id, `booking: ${b.booking_status} → ${next}${why ? ' · ' + why : ''}`);
    return getBooking(db, b.booking_id);
  });
}

export function setPaymentStatus(db, actor, id, next, ref = '', { now = Date.now() } = {}) {
  return tx(db, () => {
    sweepExpired(db, now);
    const b = getBooking(db, id) || fail('ไม่พบการจอง', 404);
    oneOf(next, PAYMENT_STATUS, M('สถานะการชำระ', 'Payment status'));
    if (!PAYMENT_MOVES[b.payment_status].includes(next)) fail(`เปลี่ยนจาก "${LABELS.payment[b.payment_status].th}" เป็น "${LABELS.payment[next].th}" ไม่ได้`, 409);
    if (['expired', 'completed', 'no_show'].includes(b.booking_status) && next !== 'refunded' && next !== 'paid') fail('การจองนี้ปิดไปแล้ว', 409);
    if (b.booking_status === 'expired' && next === 'paid') fail('การจองนี้หมดเวลาแล้ว — สร้างการจองใหม่ให้ลูกค้าแทน', 409);
    if (next === 'refunded' && b.booking_status !== 'cancelled') fail('คืนเงินได้เฉพาะการจองที่ยกเลิกแล้ว', 409);
    const r = text(ref, { max: 60, label: M('เลขอ้างอิง', 'Reference') });
    // a rejected payment gives the customer a fresh hold to send it again
    const hold = next === 'rejected' && b.hold_until ? now + cfg(db).hold * MIN : b.hold_until;
    db.prepare('UPDATE bookings SET payment_status=?, payment_ref=CASE WHEN ?<>\'\' THEN ? ELSE payment_ref END, hold_until=?, updated_at=? WHERE booking_id=?')
      .run(next, r, r, hold, nowIso(), b.booking_id);
    audit(db, actor, 'เปลี่ยนสถานะการชำระ', 'booking', b.booking_id, `payment: ${b.payment_status} → ${next}${r ? ' · ref ' + r : ''}`);
    return getBooking(db, b.booking_id);
  });
}

/** Move a trip to another car and/or driver (same time). The same clash rules as a new booking. */
export function assign(db, actor, id, { vehicle_id, driver_id }, { now = Date.now() } = {}) {
  return tx(db, () => {
    sweepExpired(db, now);
    const b = getBooking(db, id) || fail('ไม่พบการจอง', 404);
    if (!['pending', 'confirmed'].includes(b.booking_status)) fail('เปลี่ยนรถหรือคนขับได้เฉพาะการจองที่ยังไม่เริ่ม', 409);
    const car = db.prepare('SELECT * FROM fleet WHERE vehicle_id=? AND active=1').get(String(vehicle_id || b.vehicle_id)) || fail('ไม่พบรถ หรือรถปิดใช้งาน');
    const drv = db.prepare('SELECT * FROM drivers WHERE driver_id=? AND active=1').get(String(driver_id || b.driver_id)) || fail('ไม่พบคนขับ หรือคนขับปิดใช้งาน');
    if (car.seats < b.passengers) fail(`รถ ${car.vehicle_id} นั่งได้ ${car.seats} คน แต่การจองนี้มี ${b.passengers} คน`);
    const day = loadDay(db, b.date, now, b.booking_id);
    if (clash(day, 'vehicle_id', car.vehicle_id, b.start_ms, b.block_end_ms)) fail(`รถ ${car.vehicle_id} มีงานชนในช่วงเวลานี้`, 409);
    if (clash(day, 'driver_id', drv.driver_id, b.start_ms, b.block_end_ms)) fail(`${drv.display_name} มีงานชนในช่วงเวลานี้`, 409);
    db.prepare('UPDATE bookings SET vehicle_id=?, driver_id=?, updated_at=? WHERE booking_id=?').run(car.vehicle_id, drv.driver_id, nowIso(), b.booking_id);
    audit(db, actor, 'เปลี่ยนรถ/คนขับ', 'booking', b.booking_id, `${b.vehicle_id}/${b.driver_id} → ${car.vehicle_id}/${drv.driver_id}`);
    return getBooking(db, b.booking_id);
  });
}

/* ---------- lists for the back office ---------- */
export function listBookings(db, { q = '', status = '', payment = '', from = '', to = '', driver = '', limit = 300 } = {}, now = Date.now()) {
  sweepExpired(db, now);
  const where = [], a = {};
  if (q) { where.push("(b.booking_id LIKE :q OR b.customer_name LIKE :q OR b.phone LIKE :q OR b.pickup LIKE :q)"); a.q = '%' + String(q).slice(0, 60).replace(/[%_]/g, '') + '%'; }
  if (status) { where.push('b.booking_status=:status'); a.status = status; }
  if (payment) { where.push('b.payment_status=:payment'); a.payment = payment; }
  if (driver) { where.push('b.driver_id=:driver'); a.driver = driver; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('b.start_ms>=:from'); a.from = bkkMs(from, '00:00'); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('b.start_ms<:to'); a.to = bkkMs(addDays(to, 1), '00:00'); }
  const rows = db.prepare(`SELECT b.*, p.label AS package_label, p.hours, d.display_name AS driver_name,
      (SELECT group_concat(place_id, ',') FROM (SELECT place_id FROM booking_places WHERE booking_id=b.booking_id ORDER BY seq)) AS place_ids_csv,
      (SELECT group_concat(name_th, ' → ') FROM (SELECT l.name_th FROM booking_places bp JOIN places l ON l.place_id=bp.place_id WHERE bp.booking_id=b.booking_id ORDER BY bp.seq)) AS place_names
    FROM bookings b JOIN packages p ON p.package_id=b.package_id JOIN drivers d ON d.driver_id=b.driver_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY b.start_ms DESC LIMIT ${Math.min(Math.max(1, limit | 0), 2000)}`).all(a);
  return rows.map(r => ({ ...shape(r), place_ids: r.place_ids_csv || '' }));
}

export function dashboard(db, date, now = Date.now()) {
  sweepExpired(db, now);
  const c = cfg(db), d0 = bkkMs(date, '00:00'), d1 = d0 + 24 * 60 * MIN;
  const month = date.slice(0, 7), m0 = bkkMs(month + '-01', '00:00'), m1 = bkkMs(addDays(month + '-28', 4).slice(0, 7) + '-01', '00:00');
  const live = "booking_status NOT IN ('cancelled','expired')";
  const trips = listBookings(db, { from: date, to: date }, now).filter(b => !['cancelled', 'expired'].includes(b.booking_status)).reverse();
  const n = (sql, ...args) => db.prepare(sql).get(...args).n;
  return {
    date, open_time: c.open_time, close_time: c.close_time, buffer_minutes: c.buffer,
    kpi: {
      trips_today: trips.length,
      seats_today: trips.reduce((s, b) => s + b.passengers, 0),
      awaiting_review: n("SELECT COUNT(*) AS n FROM bookings WHERE payment_status='awaiting_review' AND booking_status='pending'"),
      to_confirm: n("SELECT COUNT(*) AS n FROM bookings WHERE payment_status='paid' AND booking_status='pending'"),
      unpaid_holds: n("SELECT COUNT(*) AS n FROM bookings WHERE booking_status='pending' AND payment_status IN ('unpaid','rejected')"),
      paid_month: n(`SELECT COALESCE(SUM(price_thb),0) AS n FROM bookings WHERE payment_status='paid' AND ${live} AND start_ms>=? AND start_ms<?`, m0, m1),
      bookings_month: n(`SELECT COUNT(*) AS n FROM bookings WHERE ${live} AND start_ms>=? AND start_ms<?`, m0, m1),
      fleet_hours_used: Math.round(trips.reduce((s, b) => s + (b.end_ms - b.start_ms), 0) / 3600_000 * 10) / 10,
      fleet_hours_total: db.prepare('SELECT COUNT(*) AS n FROM fleet WHERE active=1').get().n * (c.close - c.open) / 60
    },
    fleet: db.prepare('SELECT vehicle_id,seats,label,active FROM fleet ORDER BY vehicle_id').all(),
    drivers: db.prepare('SELECT driver_id,display_name,active FROM drivers ORDER BY driver_id').all(),
    trips,
    review: listBookings(db, { payment: 'awaiting_review', status: 'pending' }, now).reverse().slice(0, 20),
    confirm: listBookings(db, { payment: 'paid', status: 'pending' }, now).reverse().slice(0, 20),
    window: [d0, d1]
  };
}

/** The sheet's Bookings tab, column for column. */
export const SHEET_COLUMNS = ['booking_id', 'package_id', 'place_ids', 'vehicle_id', 'driver_id', 'start_at', 'end_at', 'passengers', 'booking_status', 'payment_status'];
export function bookingsCsv(db, now = Date.now()) {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = listBookings(db, { limit: 2000 }, now).reverse();
  return '﻿' + [SHEET_COLUMNS, ...rows.map(r => SHEET_COLUMNS.map(k => r[k]))].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
