// DEV only (npm run dev): the KIDDEE sheet's sample booking DEMO001, a few more sample trips around today, and demo accounts.
// Never used by npm start. Every sample name says "ตัวอย่าง".
import { createUser } from '../src/auth.js';
import { createBooking, setPaymentStatus, setBookingStatus } from '../src/booking.js';
import { tx, audit } from '../src/db.js';
import { bkkDate, addDays, nowIso } from '../src/util.js';

export function seedDev(db, now = Date.now()) {
  const accounts = [
    { username: 'owner', name: 'เจ้าของ (ตัวอย่าง)', role: 'owner' },
    { username: 'dispatch', name: 'แอดมินจัดคิว (ตัวอย่าง)', role: 'dispatcher' },
    { username: 'driver.a', name: 'คนขับตัวอย่าง A', role: 'driver', driver_id: 'D01' }
  ].map(a => {
    const password = process.env.DEV_PASSWORD || undefined;
    const r = createUser(db, null, { ...a, password, mustChange: false });
    return { ...a, password: r.password };
  });
  const sys = { userId: null, username: 'DEV seed' };

  // the sheet's row: DEMO001 · P3 · L01,L02 · EV01 · D01 · 2026-12-01 09:00–12:00 +07:00 · 2 · pending · awaiting_review
  tx(db, () => {
    if (db.prepare("SELECT 1 FROM bookings WHERE booking_id='DEMO001'").get()) return;
    const s = Date.parse('2026-12-01T09:00:00+07:00'), e = Date.parse('2026-12-01T12:00:00+07:00');
    db.prepare(`INSERT INTO bookings(booking_id,package_id,vehicle_id,driver_id,start_ms,end_ms,block_end_ms,passengers,price_thb,booking_status,payment_status,hold_until,
      customer_name,phone,lang,pickup,note,driver_pref,source,created_at,updated_at) VALUES ('DEMO001','P3','EV01','D01',?,?,?,2,1500,'pending','awaiting_review',0,
      'ลูกค้าตัวอย่าง DEMO','0812345678','th','โรงแรมตัวอย่าง หาดเฉวง','แถวจากชีต KIDDEE (Bookings)','D01','staff',?,?)`).run(s, e, e + 30 * 60_000, nowIso(), nowIso());
    db.prepare("INSERT INTO booking_places(booking_id,seq,place_id) VALUES ('DEMO001',1,'L01'),('DEMO001',2,'L02')").run();
    audit(db, sys, 'นำเข้าแถวตัวอย่างจากชีต', 'booking', 'DEMO001');
  });

  // more sample trips so the dashboard has something to show
  const today = bkkDate(now);
  const sample = [
    [1, '10:00', 'P6', ['L03', 'L04', 'L05'], 3, 'ตัวอย่าง: Emma Clarke', '0891112222', 'en', 'paid', 'confirmed'],
    [1, '13:00', 'P3', ['L06'], 2, 'ตัวอย่าง: คุณนิดา', '0893334444', 'th', 'awaiting_review', null],
    [2, '08:00', 'PD', ['L01', 'L02', 'L03', 'L04', 'L05'], 3, 'ตัวอย่าง: Kim family', '0895556666', 'en', 'paid', null],
    [2, '15:00', 'P3', ['L02', 'L05'], 1, 'ตัวอย่าง: คุณต้น', '0897778888', 'th', 'unpaid', null],
    [3, '09:30', 'P8', ['L01', 'L03', 'L04', 'L06'], 2, 'ตัวอย่าง: Lukas M.', '0899990000', 'en', 'paid', 'confirmed']
  ];
  const prices = Object.fromEntries(db.prepare('SELECT package_id,price_thb FROM packages').all().map(p => [p.package_id, p.price_thb]));
  for (const [d, t, pkg, places, pax, name, tel, lang, pay, st] of sample) {
    try {
      const { booking } = createBooking(db, { package_id: pkg, place_ids: places, date: addDays(today, d), time: t, driver: 'any', passengers: pax, name, phone: tel,
        pickup: 'โรงแรมตัวอย่าง', lang, quoted_price: prices[pkg] }, { actor: sys, now });
      if (pay === 'awaiting_review') setPaymentStatus(db, sys, booking.booking_id, 'awaiting_review', 'DEV-REF-0001', { now });
      if (pay === 'paid') setPaymentStatus(db, sys, booking.booking_id, 'paid', 'DEV-CASH', { now });
      if (st) setBookingStatus(db, sys, booking.booking_id, st, '', { now });
    } catch (e) { console.log('DEV sample skipped:', e.message); }
  }
  return accounts;
}
