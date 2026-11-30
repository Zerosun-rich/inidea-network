// Domain rules: price, seats, places, Bangkok time, car/driver queue with rest buffer, double submit, holds, the two status machines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import * as bk from '../src/booking.js';

const NOW = Date.parse('2026-11-30T08:00:00+07:00'); // a fixed "now" in Bangkok
const MIN = 60_000;
const staff = { userId: 1, username: 'tester' };
const base = (o = {}) => ({ package_id: 'P3', place_ids: ['L01', 'L02'], date: '2026-12-01', time: '09:00', driver: 'any', passengers: 2,
  name: 'ลูกค้าทดสอบ', phone: '0812345678', pickup: 'Hotel', consent: true, quoted_price: 1500, ...o });
const book = (db, o, opt = {}) => bk.createBooking(db, base(o), { now: NOW, ...opt });
const err = (fn, code) => assert.throws(fn, e => (code ? e.code === code : true) && e.expose, `expected ${code}`);
const count = db => db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n;

test('the sheet data is loaded: packages, 3 EVs with 3 seats, 2 drivers, places', () => {
  const db = openDb(), c = bk.catalog(db, NOW);
  assert.deepEqual(c.packages.map(p => [p.package_id, p.hours, p.max_places]), [['P3', 3, 3], ['P6', 6, 6], ['P8', 8, 8], ['PD', 10, 10]]);
  assert.equal(c.max_passengers, 3);
  assert.deepEqual(c.drivers.map(d => d.driver_id), ['D01', 'D02']);
  assert.ok(c.places.find(p => p.place_id === 'L01' && p.name_en === 'Big Buddha Temple'));
  assert.equal(c.rules.timezone, 'Asia/Bangkok');
  for (const d of c.drivers) assert.ok(!('phone' in d) && !('user_id' in d), 'no staff contact data on the public catalog');
});

test('price is decided by the server; a different quoted price is refused', () => {
  const db = openDb();
  err(() => book(db, { quoted_price: 1 }), 'price_changed');
  err(() => book(db, { quoted_price: undefined }), 'price_changed');
  const { booking } = book(db, {});
  assert.equal(booking.price_thb, 1500);
  db.prepare("UPDATE packages SET price_thb=1800 WHERE package_id='P3'").run();
  err(() => book(db, { time: '14:00', phone: '0899999999' }), 'price_changed'); // the visitor still saw 1500
  assert.equal(book(db, { time: '14:00', phone: '0899999999', quoted_price: 1800 }).booking.price_thb, 1800);
});

test('seats and places are checked on the server', () => {
  const db = openDb();
  err(() => book(db, { passengers: 4 }), 'too_many_passengers');
  err(() => book(db, { passengers: 0 }));
  err(() => book(db, { place_ids: ['L01', 'L02', 'L03', 'L04'] }), 'too_many_places');
  err(() => book(db, { place_ids: ['L01', 'L01'] }));
  err(() => book(db, { place_ids: [] }));
  db.prepare("UPDATE places SET active=0 WHERE place_id='L02'").run();
  err(() => book(db, {}));
  err(() => book(db, { place_ids: ['L01'], package_id: 'NOPE' }));
});

test('times are Bangkok time (+07:00), inside service hours, with lead time and a booking window', () => {
  const db = openDb();
  const { booking } = book(db, { place_ids: ['L01'] });
  assert.equal(booking.start_at, '2026-12-01T09:00:00+07:00');
  assert.equal(booking.end_at, '2026-12-01T12:00:00+07:00');
  assert.equal(booking.start_ms, Date.UTC(2026, 11, 1, 2, 0));
  err(() => book(db, { time: '18:00' }), 'bad_time');            // 18:00 + 3h ends after 20:00
  err(() => book(db, { time: '09:15' }), 'bad_time');            // not on the 30-minute grid
  err(() => book(db, { date: '2026-11-30', time: '10:00' }), 'too_soon'); // now is 08:00, lead time 3 h
  err(() => book(db, { date: '2026-11-29' }));
  err(() => book(db, { date: '2027-06-01' }));
  err(() => book(db, { date: '2026-02-30' }));
  // staff may book a phone customer for later today without the lead time
  assert.ok(bk.createBooking(db, base({ date: '2026-11-30', time: '10:00', phone: '0800000001', consent: false }), { actor: staff, now: NOW }).booking);
});

test('a driver cannot be double-booked; the 30-minute rest after a trip is kept', () => {
  const db = openDb();
  book(db, { driver: 'D01' });                                                      // 09:00–12:00, blocks to 12:30
  err(() => book(db, { driver: 'D01', time: '10:00', phone: '0811111111' }), 'slot_taken');
  err(() => book(db, { driver: 'D01', time: '12:00', phone: '0811111111' }), 'slot_taken'); // inside the rest time
  const ok = book(db, { driver: 'D01', time: '12:30', phone: '0811111111' }).booking;
  assert.equal(ok.driver_id, 'D01');
  assert.notEqual(book(db, { driver: 'any', time: '10:00', phone: '0822222222' }).booking.driver_id, 'D01');
});

test('queue capacity: 2 drivers → the third trip at the same time is refused, and availability agrees', () => {
  const db = openDb();
  const a = book(db, { phone: '0811111111' }).booking, b = book(db, { phone: '0822222222' }).booking;
  assert.notEqual(a.driver_id, b.driver_id);
  assert.notEqual(a.vehicle_id, b.vehicle_id);
  err(() => book(db, { phone: '0833333333' }), 'slot_taken');
  const av = bk.availability(db, { date: '2026-12-01', package_id: 'P3', passengers: 2 }, { now: NOW });
  assert.equal(av.slots.find(s => s.time === '09:00').available, false);
  assert.equal(av.slots.find(s => s.time === '12:30').available, true);
});

test('the same booking sent twice gives one booking (idempotency key, and the same person without a key)', () => {
  const db = openDb();
  const k = 'k'.repeat(20);
  const first = book(db, { idem_key: k }), again = book(db, { idem_key: k });
  assert.equal(again.replay, true);
  assert.equal(again.booking.booking_id, first.booking.booking_id);
  const noKey = book(db, {});
  assert.equal(noKey.booking.booking_id, first.booking.booking_id);
  assert.equal(count(db), 1);
  err(() => book(db, { idem_key: 'bad key!' }));
});

test('an unpaid web booking holds its slot for 30 minutes, then expires and frees the car and driver', () => {
  const db = openDb();
  const a = book(db, { driver: 'D01' }).booking;
  assert.equal(a.hold_until, NOW + 30 * MIN);
  const later = NOW + 31 * MIN;
  const av = bk.availability(db, { date: '2026-12-01', package_id: 'P3', passengers: 2, driver: 'D01' }, { now: later });
  assert.equal(av.slots.find(s => s.time === '09:00').available, true);
  assert.equal(bk.getBooking(db, a.booking_id).booking_status, 'expired');
  err(() => bk.customerPayment(db, a.booking_id, '0812345678', 'REF1', { now: later }), 'cannot_pay');
  // a payment sent in time keeps the slot past the hold
  const b = book(db, { driver: 'D02', phone: '0899999999' }).booking;
  bk.customerPayment(db, b.booking_id, '089-999-9999', 'REF2', { now: NOW + 5 * MIN });
  bk.sweepExpired(db, NOW + 120 * MIN);
  assert.equal(bk.getBooking(db, b.booking_id).booking_status, 'pending');
  assert.equal(bk.getBooking(db, b.booking_id).payment_status, 'awaiting_review');
});

test('booking status and payment status are separate machines with guarded moves', () => {
  const db = openDb();
  const id = book(db, {}).booking.booking_id;
  err(() => bk.setBookingStatus(db, staff, id, 'confirmed', '', { now: NOW }));     // not paid yet
  err(() => bk.setBookingStatus(db, staff, id, 'completed', '', { now: NOW }));     // pending → completed is not a move
  err(() => bk.setPaymentStatus(db, staff, id, 'refunded', '', { now: NOW }));      // unpaid → refunded is not a move
  bk.customerPayment(db, id, '0812345678', 'TRX-1', { now: NOW });
  let b = bk.setPaymentStatus(db, staff, id, 'rejected', '', { now: NOW + MIN });
  assert.equal(b.booking_status, 'pending');
  assert.equal(b.hold_until, NOW + MIN + 30 * MIN, 'a rejected payment gets a fresh hold');
  bk.customerPayment(db, id, '0812345678', 'TRX-2', { now: NOW + 2 * MIN });
  b = bk.setPaymentStatus(db, staff, id, 'paid', '', { now: NOW + 3 * MIN });
  assert.equal(b.booking_status, 'pending', 'paying does not confirm by itself');
  b = bk.setBookingStatus(db, staff, id, 'confirmed', '', { now: NOW + 4 * MIN });
  assert.deepEqual([b.booking_status, b.payment_status], ['confirmed', 'paid']);
  err(() => bk.setPaymentStatus(db, staff, id, 'refunded', '', { now: NOW }));      // refund only after cancelling
  err(() => bk.setBookingStatus(db, staff, id, 'cancelled', '', { now: NOW }));     // a reason is required
  b = bk.setBookingStatus(db, staff, id, 'cancelled', 'ลูกค้าเปลี่ยนแผน', { now: NOW });
  assert.equal(b.payment_status, 'paid', 'cancelling leaves the payment as it was');
  b = bk.setPaymentStatus(db, staff, id, 'refunded', 'คืนผ่านบัญชีเดิม', { now: NOW });
  assert.deepEqual([b.booking_status, b.payment_status], ['cancelled', 'refunded']);
  const hist = db.prepare("SELECT detail FROM audit WHERE entity='booking' AND entity_id=? ORDER BY id").all(id).map(r => r.detail).join('\n');
  assert.match(hist, /payment: awaiting_review → rejected/);
  assert.match(hist, /booking: confirmed → cancelled/);
});

test('trips start only near their time; finished trips cannot be moved again', () => {
  const db = openDb();
  const id = book(db, {}).booking.booking_id;
  bk.setPaymentStatus(db, staff, id, 'paid', 'cash', { now: NOW });
  bk.setBookingStatus(db, staff, id, 'confirmed', '', { now: NOW });
  err(() => bk.setBookingStatus(db, staff, id, 'in_progress', '', { now: NOW }));
  const start = Date.parse('2026-12-01T08:50:00+07:00');
  bk.setBookingStatus(db, staff, id, 'in_progress', '', { now: start });
  bk.setBookingStatus(db, staff, id, 'completed', '', { now: start + 180 * MIN });
  err(() => bk.setBookingStatus(db, staff, id, 'cancelled', 'x', { now: start }));
});

test('customer lookup needs booking number + phone; customers cancel only before paying', () => {
  const db = openDb();
  const id = book(db, {}).booking.booking_id;
  err(() => bk.findForCustomer(db, id, '0800000000', NOW), 'not_found');
  err(() => bk.findForCustomer(db, 'KD000000-XXXX', '0812345678', NOW), 'not_found');
  assert.equal(bk.findForCustomer(db, id.toLowerCase(), '+66812345678', NOW).booking_id, id);
  const v = bk.publicView(db, bk.findForCustomer(db, id, '0812345678', NOW));
  assert.ok(!('phone' in v) && !('driver_phone' in v) && !('note' in v), 'the public view hides contact details');
  bk.customerPayment(db, id, '0812345678', 'TRX-9', { now: NOW });
  err(() => bk.customerCancel(db, id, '0812345678', { now: NOW }), 'cannot_cancel');
  const id2 = book(db, { time: '13:00', phone: '0877777777' }).booking.booking_id;
  assert.equal(bk.customerCancel(db, id2, '0877777777', { now: NOW }).booking_status, 'cancelled');
});

test('re-assigning a car or driver checks the same clashes and seat count', () => {
  const db = openDb();
  const a = book(db, { driver: 'D01' }).booking, b = book(db, { driver: 'D02', phone: '0811111111' }).booking;
  assert.throws(() => bk.assign(db, staff, b.booking_id, { driver_id: 'D01' }, { now: NOW }), /งานชน/);
  assert.throws(() => bk.assign(db, staff, b.booking_id, { vehicle_id: a.vehicle_id }, { now: NOW }), /งานชน/);
  db.prepare("INSERT INTO fleet(vehicle_id,seats) VALUES ('EV09',1)").run();
  assert.throws(() => bk.assign(db, staff, b.booking_id, { vehicle_id: 'EV09' }, { now: NOW }), /นั่งได้ 1 คน/);
  const free = ['EV01', 'EV02', 'EV03'].find(v => v !== a.vehicle_id && v !== b.vehicle_id);
  assert.equal(bk.assign(db, staff, b.booking_id, { vehicle_id: free }, { now: NOW }).vehicle_id, free);
});

test('CSV export uses the sheet Bookings columns in order', () => {
  const db = openDb();
  book(db, {});
  const [head, row] = bk.bookingsCsv(db, NOW).replace(/^﻿/, '').split('\r\n');
  assert.equal(head, 'booking_id,package_id,place_ids,vehicle_id,driver_id,start_at,end_at,passengers,booking_status,payment_status');
  assert.match(row, /^KD261201-[A-Z2-9]{4},P3,"L01,L02",EV0\d,D0\d,2026-12-01T09:00:00\+07:00,2026-12-01T12:00:00\+07:00,2,pending,unpaid$/);
});
