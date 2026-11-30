// Customer site: places → package → date & time → driver → details → booking number. Thai / English.
// The page only suggests: the server re-checks price, seats, places and the car/driver queue when the booking is sent.
import { h, $, $$, mount, clear, api, baht, newKey, icon } from './dom.js';

const T = {
  th: {
    skip: 'ข้ามไปที่การจอง', nav_packages: 'แพ็กเกจ', nav_how: 'ขั้นตอน', nav_lookup: 'ตรวจสอบการจอง', cta: 'จองทริป',
    hero_title: 'เที่ยวสมุยด้วยรถ EV\nพร้อมคนขับท้องถิ่น', hero_sub: 'เลือกสถานที่ที่อยากไป เลือกเวลา แล้วเราพาไปถึงทุกจุดอย่างเงียบ สะอาด และตรงเวลา', hero_cta: 'เริ่มจองทริป',
    fact1_b: 'EV ทุกคัน', fact1: 'ไม่มีควัน ไม่มีเสียงดัง', seats: n => `${n} ที่นั่ง`, fact2: 'ต่อคัน นั่งสบาย', fact3_b: 'ราคาเดียว', fact3: 'ต่อคัน ไม่คิดตามหัว',
    pk_title: 'แพ็กเกจ ราคาต่อคัน', pk_sub: 'ยิ่งนานยิ่งไปได้หลายที่ ราคานี้รวมรถ คนขับ และไฟชาร์จแล้ว', pk_note: 'ราคาตัวอย่างสำหรับทดสอบระบบ (DEV) — เปลี่ยนได้ที่หลังบ้าน',
    per_car: '/ คัน', hours: n => `${n} ชั่วโมง`, up_to_places: n => `ไปได้สูงสุด ${n} สถานที่`, up_to_pax: n => `ผู้โดยสารสูงสุด ${n} คน`, choose_pk: 'เลือกแพ็กเกจนี้', popular: 'นิยม',
    bk_title: 'จองทริปของคุณ', bk_sub: '6 ขั้นตอน ใช้เวลาประมาณ 2 นาที ราคาและคิวรถตรวจสอบจริงทุกครั้งก่อนยืนยัน',
    s1: 'สถานที่', s2: 'แพ็กเกจ', s3: 'วันและเวลา', s4: 'คนขับ', s5: 'รายละเอียด', s6: 'ยืนยัน',
    s1_t: 'อยากไปที่ไหนบ้าง', s1_p: 'เลือกได้หลายที่ เรียงตามลำดับที่กด คนขับจะวางเส้นทางให้', picked: (n, m) => m ? `เลือกแล้ว ${n} / ${m}` : `เลือกแล้ว ${n}`,
    s2_t: 'เลือกแพ็กเกจ', s2_p: n => `คุณเลือกไว้ ${n} สถานที่ แพ็กเกจที่ไปไม่ครบจะเลือกไม่ได้`, too_few: n => `ไปได้แค่ ${n} ที่`,
    s3_t: 'เลือกวันและเวลารับ', s3_p: 'เวลาประเทศไทย · เวลาที่ขีดฆ่าคือเต็มแล้วหรือใกล้เกินไป', pax: 'จำนวนผู้โดยสาร', date: 'วันที่', times: 'เวลารับ',
    pick_date: 'เลือกวันที่ก่อน แล้วเวลาที่ว่างจะแสดงที่นี่', no_slots: 'วันนี้เต็มแล้ว ลองวันอื่นหรือลดจำนวนผู้โดยสาร', until: t => `ถึง ${t}`,
    leg_free: 'ว่าง', leg_full: 'เต็ม / ใกล้เกินไป', loading: 'กำลังโหลด…',
    s4_t: 'เลือกคนขับ', s4_p: t => `คนขับที่ว่างเวลา ${t}`, any: 'ให้ระบบเลือกคนขับที่ว่าง', any_s: 'เร็วที่สุด เราเลือกคนที่เหมาะกับเส้นทางให้', speaks: l => `ภาษา: ${l}`, local: 'คนขับท้องถิ่น',
    s5_t: 'ข้อมูลผู้จอง', s5_p: 'ใช้สำหรับติดต่อและให้คนขับไปรับ', f_name: 'ชื่อผู้จอง', f_phone: 'เบอร์โทร', f_email: 'อีเมล', optional: '(ไม่บังคับ)',
    f_pickup: 'จุดรับ (โรงแรม / ที่อยู่)', f_pickup_ph: 'เช่น โรงแรมบนหาดเฉวง ห้อง 204', f_note: 'หมายเหตุถึงคนขับ', f_note_ph: 'เช่น มีเด็กเล็ก ต้องการคาร์ซีท',
    consent: 'ฉันยอมรับเงื่อนไขการจอง และยินยอมให้ใช้ชื่อ เบอร์โทร และจุดรับ เพื่อการให้บริการทริปนี้เท่านั้น',
    s6_t: 'ตรวจสอบก่อนยืนยัน', s6_p: 'กดยืนยันแล้วระบบจะกันรถและคนขับไว้ให้ทันที', r_places: 'สถานที่', r_pkg: 'แพ็กเกจ', r_when: 'วันเวลา', r_pax: 'ผู้โดยสาร', r_driver: 'คนขับ',
    r_name: 'ผู้จอง', r_pickup: 'จุดรับ', r_total: 'ราคารวม', confirm: 'ยืนยันการจอง', sending: 'กำลังจอง…', persons: n => `${n} คน`,
    back: 'ย้อนกลับ', next: 'ถัดไป', sum_title: 'สรุปการจอง', sum_none: 'ยังไม่ได้เลือก', sum_total: 'ราคารวม', sum_per: 'ต่อคัน รวมคนขับ',
    t_id: 'เลขที่การจอง', t_copy: 'คัดลอก', t_copied: 'คัดลอกแล้ว', hold: 'ชำระและแจ้งเลขอ้างอิงภายใน', hold_end: 'หมดเวลากันคิวแล้ว กรุณาจองใหม่',
    pay_t: 'แจ้งชำระเงิน', pay_ref: 'เลขอ้างอิงการโอน', pay_btn: 'ส่งเลขอ้างอิง', pay_sent: 'ส่งแล้ว ทีมงานกำลังตรวจสอบ', cancel_btn: 'ยกเลิกการจองนี้', cancel_sure: 'กดอีกครั้งเพื่อยืนยันการยกเลิก',
    keep: 'เก็บเลขที่การจองไว้ ใช้ร่วมกับเบอร์โทรเพื่อตรวจสอบหรือแจ้งชำระภายหลัง', new_booking: 'จองทริปใหม่', vehicle: 'รถ',
    lk_title: 'ตรวจสอบการจอง', lk_sub: 'ใช้เลขที่การจองและเบอร์โทรที่ใช้จอง เพื่อดูสถานะ แจ้งชำระเงิน หรือยกเลิก', lk_id: 'เลขที่การจอง', lk_btn: 'ดูการจอง',
    how_title: 'จองแล้วเกิดอะไรต่อ', how1_b: 'ได้เลขที่การจองทันที', how1: m => `ระบบกันคิวรถและคนขับไว้ให้ ${m} นาที`, how2_b: 'ชำระและแจ้งเลขอ้างอิง', how2: 'โอนหรือ PromptPay แล้วใส่เลขอ้างอิงในหน้าการจอง',
    how3_b: 'ทีมงานยืนยัน', how3: 'เมื่อตรวจการชำระแล้ว สถานะจะเปลี่ยนเป็น "ยืนยันแล้ว"', how4_b: 'คนขับไปรับตามเวลา', how4: 'ที่จุดรับที่คุณระบุ พร้อมพาไปทุกสถานที่ที่เลือก',
    foot_tz: 'เวลาทั้งหมดเป็นเวลาประเทศไทย (Asia/Bangkok, UTC+7)', foot_dev: 'ระบบทดสอบ (DEV): ข้อมูลตัวอย่างจากชีต KIDDEE · ยังไม่มีการรับชำระเงินจริง',
    e_places: 'กรุณาเลือกสถานที่อย่างน้อย 1 แห่ง', e_pkg: 'กรุณาเลือกแพ็กเกจ', e_time: 'กรุณาเลือกเวลา', e_name: 'กรุณากรอกชื่อ', e_phone: 'กรุณากรอกเบอร์โทรให้ถูกต้อง',
    e_email: 'อีเมลไม่ถูกต้อง', e_pickup: 'กรุณาระบุจุดรับ', e_consent: 'กรุณายอมรับเงื่อนไขก่อนจอง', e_load: 'โหลดข้อมูลไม่สำเร็จ', retry: 'ลองใหม่',
    status: { pending: 'รอยืนยัน', confirmed: 'ยืนยันแล้ว', in_progress: 'กำลังเดินทาง', completed: 'เสร็จสิ้น', cancelled: 'ยกเลิกแล้ว', expired: 'หมดเวลา', no_show: 'ไม่มาตามนัด' },
    pay: { unpaid: 'ยังไม่ชำระ', awaiting_review: 'รอตรวจการชำระ', paid: 'ชำระแล้ว', rejected: 'การชำระตรวจไม่ผ่าน', refunded: 'คืนเงินแล้ว' },
    dateFmt: { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, locale: 'th-TH'
  },
  en: {
    skip: 'Skip to booking', nav_packages: 'Packages', nav_how: 'How it works', nav_lookup: 'My booking', cta: 'Book a trip',
    hero_title: 'See Samui by EV\nwith a local driver', hero_sub: 'Pick the places you want to see and a time. We take you to every stop, quietly, cleanly and on time.', hero_cta: 'Start booking',
    fact1_b: 'All-electric', fact1: 'No fumes, no engine noise', seats: n => `${n} seats`, fact2: 'per car, room to relax', fact3_b: 'One price', fact3: 'per car, not per person',
    pk_title: 'Packages, priced per car', pk_sub: 'Longer trips reach more places. Car, driver and charging are included.', pk_note: 'Sample prices for system testing (DEV), set in the back office',
    per_car: '/ car', hours: n => `${n} hours`, up_to_places: n => `Up to ${n} places`, up_to_pax: n => `Up to ${n} passengers`, choose_pk: 'Choose this package', popular: 'Popular',
    bk_title: 'Book your trip', bk_sub: 'Six short steps, about two minutes. Price and car availability are checked live before we confirm.',
    s1: 'Places', s2: 'Package', s3: 'Date & time', s4: 'Driver', s5: 'Details', s6: 'Confirm',
    s1_t: 'Where would you like to go?', s1_p: 'Pick as many as you like, in the order you tap them. Your driver plans the route.', picked: (n, m) => m ? `${n} of ${m} chosen` : `${n} chosen`,
    s2_t: 'Choose a package', s2_p: n => `You picked ${n} place${n === 1 ? '' : 's'}. Packages that cannot reach them all are disabled.`, too_few: n => `Only ${n} places`,
    s3_t: 'Pick a date and pick-up time', s3_p: 'Thailand time. Struck-out times are full or too soon.', pax: 'Passengers', date: 'Date', times: 'Pick-up time',
    pick_date: 'Choose a date and the free times appear here', no_slots: 'This day is full. Try another day or fewer passengers.', until: t => `until ${t}`,
    leg_free: 'Free', leg_full: 'Full / too soon', loading: 'Loading…',
    s4_t: 'Choose your driver', s4_p: t => `Drivers free at ${t}`, any: 'Any available driver', any_s: 'Fastest. We match a driver to your route.', speaks: l => `Speaks: ${l}`, local: 'Local driver',
    s5_t: 'Your details', s5_p: 'So we can reach you and your driver can find you.', f_name: 'Full name', f_phone: 'Phone', f_email: 'Email', optional: '(optional)',
    f_pickup: 'Pick-up point (hotel / address)', f_pickup_ph: 'e.g. a hotel on Chaweng Beach, room 204', f_note: 'Note for your driver', f_note_ph: 'e.g. travelling with a toddler, need a child seat',
    consent: 'I accept the booking terms and agree that my name, phone and pick-up point are used only to run this trip.',
    s6_t: 'Check before you confirm', s6_p: 'When you confirm, the car and driver are held for you straight away.', r_places: 'Places', r_pkg: 'Package', r_when: 'When', r_pax: 'Passengers', r_driver: 'Driver',
    r_name: 'Name', r_pickup: 'Pick-up', r_total: 'Total', confirm: 'Confirm booking', sending: 'Booking…', persons: n => `${n} passenger${n === 1 ? '' : 's'}`,
    back: 'Back', next: 'Next', sum_title: 'Your trip', sum_none: 'Not chosen yet', sum_total: 'Total', sum_per: 'per car, driver included',
    t_id: 'Booking number', t_copy: 'Copy', t_copied: 'Copied', hold: 'Pay and send the reference within', hold_end: 'The hold has ended. Please book again.',
    pay_t: 'Send payment', pay_ref: 'Transfer reference', pay_btn: 'Send reference', pay_sent: 'Sent. Our team is checking it.', cancel_btn: 'Cancel this booking', cancel_sure: 'Tap again to confirm cancelling',
    keep: 'Keep your booking number. With your phone number it lets you check or pay later.', new_booking: 'Book another trip', vehicle: 'Car',
    lk_title: 'Check a booking', lk_sub: 'Use your booking number and the phone you booked with to see the status, send payment or cancel.', lk_id: 'Booking number', lk_btn: 'Find booking',
    how_title: 'What happens next', how1_b: 'Instant booking number', how1: m => `Your car and driver are held for ${m} minutes`, how2_b: 'Pay and send the reference', how2: 'Bank transfer or PromptPay, then enter the reference on your booking',
    how3_b: 'We confirm', how3: 'Once the payment is checked, your booking shows "Confirmed"', how4_b: 'Picked up on time', how4: 'From the point you gave us, to every place you chose',
    foot_tz: 'All times are Thailand time (Asia/Bangkok, UTC+7)', foot_dev: 'Test system (DEV): sample data from the KIDDEE sheet · no real payments yet',
    e_places: 'Please choose at least one place', e_pkg: 'Please choose a package', e_time: 'Please choose a time', e_name: 'Please enter your name', e_phone: 'Please enter a valid phone number',
    e_email: 'Email is not valid', e_pickup: 'Please enter a pick-up point', e_consent: 'Please accept the terms to book', e_load: 'Could not load', retry: 'Try again',
    status: { pending: 'Pending', confirmed: 'Confirmed', in_progress: 'On the trip', completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired', no_show: 'No-show' },
    pay: { unpaid: 'Unpaid', awaiting_review: 'Payment under review', paid: 'Paid', rejected: 'Payment not accepted', refunded: 'Refunded' },
    dateFmt: { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }, locale: 'en-GB'
  }
};
const STATUS_TONE = { pending: 'warn', confirmed: 'ok', in_progress: 'info', completed: 'ok', cancelled: 'bad', expired: 'bad', no_show: 'bad' };
const PAY_TONE = { unpaid: 'warn', awaiting_review: 'info', paid: 'ok', rejected: 'bad', refunded: '' };

let lang = (() => {
  const ok = v => v === 'th' || v === 'en';
  const q = new URLSearchParams(location.search).get('lang');
  if (ok(q)) return q;
  try { const saved = localStorage.getItem('kd-lang'); if (ok(saved)) return saved; } catch { /* private mode */ }
  return (navigator.language || 'th').toLowerCase().startsWith('th') ? 'th' : 'en';
})();
const t = (k, ...a) => { const v = T[lang][k] ?? T.th[k]; return typeof v === 'function' ? v(...a) : v; };
const errText = e => (lang === 'en' ? e.en : e.message) || e.message;
const pName = p => lang === 'en' ? p.name_en : p.name_th;
const pkLabel = p => (lang === 'en' && (p.label_en || p.package_label_en)) || p.label || p.package_label;
const dName = d => (lang === 'en' && (d.display_name_en || d.driver_name_en)) || d.display_name || d.driver_name;
const fmtDate = ymd => new Date(ymd + 'T12:00:00+07:00').toLocaleDateString(t('locale'), { ...t('dateFmt'), timeZone: 'Asia/Bangkok' });

const S = { cat: null, step: 1, places: [], pkg: null, passengers: 1, date: '', time: '', driver: 'any', avail: null, availKey: '', loadingAvail: false,
  d: { name: '', phone: '', email: '', pickup: '', note: '', consent: false }, key: '', busy: false, err: '', result: null, resultPhone: '' };
const pkgOf = id => S.cat?.packages.find(p => p.package_id === id);

/* ---------- language ---------- */
function applyLang() {
  document.documentElement.lang = lang;
  try { localStorage.setItem('kd-lang', lang); } catch { /* private mode */ }
  for (const el of $$('[data-i18n]')) {
    const k = el.dataset.i18n, v = k === 'how1' ? t(k, S.cat?.rules.hold_minutes || 30) : t(k);
    if (typeof v !== 'string') continue;
    if (v.includes('\n')) mount(el, ...v.split('\n').flatMap((s, i) => i ? [h('br'), s] : [s])); else el.textContent = v;
  }
  for (const b of $$('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  if (S.cat) { $('#fact-seats').textContent = t('seats', S.cat.max_passengers); renderPackages(); renderContact(); }
  render();
  if (lkState.booking) renderLookup();
}

/* ---------- packages band ---------- */
function renderPackages() {
  const best = S.cat.packages.length > 1 ? S.cat.packages[1].package_id : '';
  mount($('#pk-grid'), S.cat.packages.map(p => h('article.pk', { class: p.package_id === best ? 'best' : '' },
    p.package_id === best ? h('span.tag', t('popular')) : null,
    h('h3', pkLabel(p)),
    h('div.price', baht(p.price_thb), ' ', h('small', t('per_car'))),
    h('ul', h('li', icon('clock'), t('hours', p.hours)), h('li', icon('pin'), t('up_to_places', p.max_places)), h('li', icon('users'), t('up_to_pax', S.cat.max_passengers))),
    h('a.btn.btn-ghost', { href: '#book', onclick: () => { S.pkg = p.package_id; if (S.places.length > p.max_places) S.places = S.places.slice(0, p.max_places); go(S.places.length ? 3 : 1); } }, t('choose_pk'))
  )));
}
function renderContact() {
  const c = S.cat.company, el = $('#contact');
  mount(el, c.phone ? h('a', { href: 'tel:' + c.phone.replace(/[^\d+]/g, '') }, c.phone) : null, c.line ? h('span', 'LINE: ' + c.line) : null, c.email ? h('a', { href: 'mailto:' + c.email }, c.email) : null);
}

/* ---------- wizard ---------- */
const STEPS = ['s1', 's2', 's3', 's4', 's5', 's6'];
const valid = n => ({
  1: S.places.length > 0,
  2: !!S.pkg && S.places.length <= (pkgOf(S.pkg)?.max_places || 0),
  3: !!S.date && !!S.time && !!slotOf(S.time)?.available,
  4: S.driver === 'any' || !!slotOf(S.time)?.drivers.includes(S.driver),
  5: !detailErrors().length,
  6: true
}[n]);
const firstInvalid = () => { for (let i = 1; i <= 5; i++) if (!valid(i)) return i; return 6; };
const slotOf = tm => S.avail?.slots.find(s => s.time === tm);
function go(n) {
  if (S.result) return;
  S.step = Math.max(1, Math.min(n, firstInvalid()));
  S.err = '';
  if (S.step === 3) loadAvail();
  if (S.step === 6 && !S.key) S.key = newKey();
  render();
  const panel = $('#step-panel');
  if (panel && panel.getBoundingClientRect().top < 60) $('#book').scrollIntoView({ block: 'start' });
}
/** Anything chosen before the review step changes → a new booking attempt (new idempotency key). */
const changed = () => { S.key = ''; };

function render() {
  if (!S.cat) return;
  renderSteps(); renderSummary();
  const panel = $('#step-panel');
  if (S.result) { mount(panel, ticket(S.result, S.resultPhone, true)); return; }
  mount(panel, [null, stepPlaces, stepPackage, stepTime, stepDriver, stepDetails, stepReview][S.step]());
}
function renderSteps() {
  const max = S.result ? 0 : firstInvalid();
  mount($('#steps'), STEPS.map((k, i) => {
    const n = i + 1, done = S.result || (n < S.step && valid(n)) || (n !== S.step && valid(n) && n < max);
    return h('li', { class: n === S.step && !S.result ? 'on' : done ? 'done' : '' },
      h('button', { type: 'button', disabled: !!S.result || n > max, 'aria-current': n === S.step ? 'step' : null, 'aria-label': `${n}. ${t(k)}`, onclick: () => go(n) }, t(k)));
  }));
}
const head = (title, sub, extra) => h('div.panel-head', h('div', h('h3', title), sub ? h('p', sub) : null), extra || null);
const navRow = (back, nextBtn) => h('div.nav-row',
  back ? h('button.btn.btn-ghost', { type: 'button', onclick: () => go(S.step - 1) }, icon('back'), t('back')) : h('span'),
  nextBtn || h('button.btn.btn-pri', { type: 'button', onclick: () => tryNext() }, t('next'), icon('chev')));
function tryNext() {
  if (!valid(S.step)) {
    S.err = { 1: t('e_places'), 2: t('e_pkg'), 3: t('e_time'), 4: t('e_time'), 5: detailErrors()[0]?.[1] }[S.step] || '';
    if (S.step === 5) S.touched = true;
    render(); return;
  }
  go(S.step + 1);
}
const errLine = () => h('p.err', { role: 'alert' }, S.err || '');

function stepPlaces() {
  const max = S.pkg ? pkgOf(S.pkg).max_places : Math.max(...S.cat.packages.map(p => p.max_places));
  const full = S.places.length >= max;
  return h('div',
    head(t('s1_t'), t('s1_p'), h('span.counter', { class: full ? 'full' : '' }, t('picked', S.places.length, S.pkg ? max : 0))),
    h('div.choices', { role: 'group', 'aria-label': t('s1') }, S.cat.places.map(p => {
      const i = S.places.indexOf(p.place_id), on = i >= 0;
      return h('button.choice', { type: 'button', 'aria-pressed': String(on), disabled: !on && full,
        onclick: () => { S.places = on ? S.places.filter(x => x !== p.place_id) : [...S.places, p.place_id]; changed(); S.err = ''; render(); } },
        h('span.tick', icon('check')), h('span', h('b', pName(p)), h('small', lang === 'en' ? p.name_th : p.name_en)), on ? h('span.order', '#' + (i + 1)) : null);
    })),
    errLine(), navRow(false));
}
function stepPackage() {
  const n = S.places.length;
  return h('div', head(t('s2_t'), t('s2_p', n)),
    h('div.choices', { role: 'radiogroup', 'aria-label': t('s2') }, S.cat.packages.map(p => {
      const ok = p.max_places >= n, on = S.pkg === p.package_id;
      return h('button.choice.radio', { type: 'button', role: 'radio', 'aria-checked': String(on), disabled: !ok,
        onclick: () => { if (S.pkg !== p.package_id) { S.pkg = p.package_id; S.time = ''; S.avail = null; changed(); } S.err = ''; render(); } },
        h('span.tick', icon('check')), h('span', h('b', pkLabel(p)), h('small', ok ? t('up_to_places', p.max_places) : t('too_few', p.max_places))), h('span.num', baht(p.price_thb)));
    })),
    errLine(), navRow(true));
}
function stepTime() {
  const max = S.cat.max_passengers;
  const setPax = v => { S.passengers = Math.max(1, Math.min(max, v)); S.time = ''; changed(); loadAvail(); render(); };
  const slots = S.loadingAvail ? h('div.slots', Array.from({ length: 8 }, () => h('div.skeleton')))
    : !S.date ? h('p.empty', t('pick_date'))
    : !S.avail ? h('p.empty', t('loading'))
    : !S.avail.slots.some(s => s.available) ? h('p.empty', t('no_slots'))
    : h('div.slots', { role: 'radiogroup', 'aria-label': t('times') }, S.avail.slots.map(s => h('button.slot', { type: 'button', role: 'radio', 'aria-pressed': String(S.time === s.time), 'aria-checked': String(S.time === s.time), disabled: !s.available,
        onclick: () => { S.time = s.time; if (S.driver !== 'any' && !s.drivers.includes(S.driver)) S.driver = 'any'; changed(); S.err = ''; render(); } }, s.time, h('small', t('until', s.end)))));
  return h('div', head(t('s3_t'), t('s3_p')),
    h('div.row-2',
      h('div.fld', h('span', t('pax')), h('div.stepper', h('button', { type: 'button', 'aria-label': '−', disabled: S.passengers <= 1, onclick: () => setPax(S.passengers - 1) }, '−'),
        h('output', { 'aria-live': 'polite' }, String(S.passengers)), h('button', { type: 'button', 'aria-label': '+', disabled: S.passengers >= max, onclick: () => setPax(S.passengers + 1) }, '+'))),
      h('label.fld', h('span', t('date')), h('input#bk-date', { type: 'date', min: S.cat.rules.today, max: S.cat.rules.last_day, value: S.date, required: true,
        onchange: e => { S.date = e.target.value; S.time = ''; changed(); loadAvail(); render(); } }))),
    h('div.fld', h('span', t('times')), slots),
    S.avail && S.date ? h('div.legend', h('span', '● ' + t('leg_free')), h('span', '— ' + t('leg_full'))) : null,
    errLine(), navRow(true));
}
async function loadAvail() {
  if (!S.date || !S.pkg) return;
  const key = [S.date, S.pkg, S.passengers].join('|');
  if (S.availKey === key && S.avail) return;
  S.availKey = key; S.loadingAvail = true; render();
  try {
    const a = await api(`/api/public/availability?date=${encodeURIComponent(S.date)}&package=${encodeURIComponent(S.pkg)}&passengers=${S.passengers}`);
    if (S.availKey !== key) return;
    S.avail = a;
    if (S.time && !slotOf(S.time)?.available) S.time = '';
  } catch (e) { S.avail = null; S.availKey = ''; S.err = errText(e); }
  S.loadingAvail = false; render();
}
function stepDriver() {
  const slot = slotOf(S.time), free = new Set(slot?.drivers || []);
  const opt = (id, title, sub) => h('button.choice.radio', { type: 'button', role: 'radio', 'aria-checked': String(S.driver === id), disabled: id !== 'any' && !free.has(id),
    onclick: () => { S.driver = id; changed(); render(); } }, h('span.tick', icon('check')), h('span', h('b', title), h('small', sub)));
  return h('div', head(t('s4_t'), t('s4_p', S.time)),
    h('div.choices', { role: 'radiogroup', 'aria-label': t('s4') },
      opt('any', t('any'), t('any_s')),
      S.cat.drivers.filter(d => free.has(d.driver_id)).map(d => opt(d.driver_id, dName(d), d.languages ? t('speaks', d.languages) : t('local')))),
    errLine(), navRow(true));
}
function detailErrors() {
  const d = S.d, out = [];
  if (!d.name.trim()) out.push(['name', t('e_name')]);
  if (!/^\+?\d{8,15}$/.test(d.phone.replace(/[\s\-().]/g, ''))) out.push(['phone', t('e_phone')]);
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) out.push(['email', t('e_email')]);
  if (!d.pickup.trim()) out.push(['pickup', t('e_pickup')]);
  if (!d.consent) out.push(['consent', t('e_consent')]);
  return out;
}
function stepDetails() {
  const bad = new Set(S.touched ? detailErrors().map(e => e[0]) : []);
  const inp = (k, props) => h('input', { id: 'f-' + k, name: k, value: S.d[k], 'aria-invalid': bad.has(k) ? 'true' : null,
    oninput: e => { S.d[k] = e.target.value; changed(); renderSteps(); renderSummary(); }, ...props });
  return h('form', { novalidate: true, onsubmit: e => { e.preventDefault(); tryNext(); } }, head(t('s5_t'), t('s5_p')),
    h('label.fld', h('span', t('f_name')), inp('name', { autocomplete: 'name', maxlength: 80, required: true })),
    h('div.row-2',
      h('label.fld', h('span', t('f_phone')), inp('phone', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: 24, required: true, placeholder: '08x xxx xxxx / +44 …' })),
      h('label.fld', h('span', t('f_email'), ' ', h('em', t('optional'))), inp('email', { type: 'email', autocomplete: 'email', maxlength: 120 }))),
    h('label.fld', h('span', t('f_pickup')), inp('pickup', { maxlength: 200, required: true, placeholder: t('f_pickup_ph') })),
    h('label.fld', h('span', t('f_note'), ' ', h('em', t('optional'))), h('textarea', { id: 'f-note', name: 'note', maxlength: 500, placeholder: t('f_note_ph'), oninput: e => { S.d.note = e.target.value; changed(); } }, S.d.note)),
    h('label.check', h('input', { type: 'checkbox', id: 'f-consent', checked: S.d.consent, 'aria-invalid': bad.has('consent') ? 'true' : null,
      onchange: e => { S.d.consent = e.target.checked; changed(); S.err = ''; renderSteps(); render(); } }), h('span', t('consent'))),
    h('div.hp', { 'aria-hidden': 'true' }, h('label', 'Website', h('input', { id: 'f-website', name: 'website', tabindex: '-1', autocomplete: 'off' }))),
    errLine(), navRow(true, h('button.btn.btn-pri', { type: 'submit' }, t('next'), icon('chev'))));
}
function stepReview() {
  const p = pkgOf(S.pkg), drv = S.cat.drivers.find(d => d.driver_id === S.driver);
  const row = (k, v, cls) => h('div', { class: cls || '' }, h('dt', t(k)), h('dd', v));
  return h('div', head(t('s6_t'), t('s6_p')),
    h('dl.review',
      row('r_places', S.places.map((id, i) => `${i + 1}. ${pName(S.cat.places.find(x => x.place_id === id))}`).join('  ·  ')),
      row('r_pkg', `${pkLabel(p)} · ${t('hours', p.hours)}`),
      row('r_when', `${fmtDate(S.date)} · ${S.time}–${slotOf(S.time)?.end || ''}`),
      row('r_pax', t('persons', S.passengers)),
      row('r_driver', drv ? dName(drv) : t('any')),
      row('r_name', `${S.d.name} · ${S.d.phone}`),
      row('r_pickup', S.d.pickup),
      row('r_total', baht(p.price_thb), 'total')),
    errLine(),
    navRow(true, h('button.btn.btn-sun.btn-lg', { type: 'button', disabled: S.busy, onclick: submit }, S.busy ? [h('span.spin'), t('sending')] : [icon('check'), t('confirm')])));
}
async function submit() {
  if (S.busy) return; // a second tap while the first is on its way does nothing (and the server would return the same booking)
  S.busy = true; S.err = ''; render();
  const p = pkgOf(S.pkg);
  try {
    const r = await api('/api/public/bookings', { method: 'POST', body: {
      idem_key: S.key, package_id: S.pkg, place_ids: S.places, date: S.date, time: S.time, driver: S.driver, passengers: S.passengers,
      name: S.d.name, phone: S.d.phone, email: S.d.email, pickup: S.d.pickup, note: S.d.note, consent: S.d.consent, lang, quoted_price: p.price_thb,
      website: $('#f-website')?.value || '' } });
    S.result = r.booking; S.resultPhone = S.d.phone;
    try { sessionStorage.setItem('kd-last', r.booking.booking_id); } catch { /* ignore */ }
    S.busy = false; render(); $('#book').scrollIntoView({ block: 'start' });
  } catch (e) {
    S.busy = false; S.err = errText(e);
    if (e.code === 'slot_taken' || e.code === 'too_soon') { S.time = ''; S.avail = null; S.availKey = ''; S.key = ''; S.step = 3; loadAvail(); }
    if (e.code === 'price_changed') { S.key = ''; try { S.cat = await api('/api/public/catalog'); renderPackages(); } catch { /* keep */ } }
    render();
  }
}
function renderSummary() {
  const p = pkgOf(S.pkg), drv = S.cat.drivers.find(d => d.driver_id === S.driver);
  const item = (ic, label, value) => h('li', icon(ic), h('div', h('b', label), value ? h('span', value) : h('span.none', t('sum_none'))));
  mount($('#summary'), h('h3', t('sum_title')),
    h('ul.sum-list',
      item('pin', t('s1'), S.places.length ? S.places.map(id => pName(S.cat.places.find(x => x.place_id === id))).join(', ') : ''),
      item('clock', t('s2'), p ? `${pkLabel(p)} · ${t('up_to_places', p.max_places)}` : ''),
      item('calendar', t('s3'), S.date ? `${fmtDate(S.date)}${S.time ? ' · ' + S.time : ''} · ${t('persons', S.passengers)}` : ''),
      item('user', t('s4'), S.time ? (drv ? dName(drv) : t('any')) : '')),
    h('div.sum-total', h('span', t('sum_per')), h('strong', p ? baht(p.price_thb) : '—')));
  // phone: a slim bar with the price and the next action while the wizard is on screen
  const bar = $('#mbar');
  if (S.result || !matchMedia('(max-width:980px)').matches) { bar.hidden = true; document.body.classList.remove('booking-open'); return; }
  mount(bar, h('div.mb-txt', h('b', p ? baht(p.price_thb) : '—'), [p ? pkLabel(p) : '', S.date ? fmtDate(S.date) : '', S.time].filter(Boolean).join(' · ') || t('sum_none')),
    S.step < 6 ? h('button.btn.btn-pri.btn-sm', { type: 'button', onclick: () => { tryNext(); $('#step-panel').scrollIntoView({ block: 'start' }); } }, t('next')) : null);
}

/* ---------- ticket (after booking, and in "check a booking") ---------- */
let holdTimer = null;
function ticket(b, phoneNo, fresh) {
  const box = h('div.ticket');
  const copyBtn = h('button.btn.btn-sm.btn-ghost', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(b.booking_id); copyBtn.lastChild.textContent = t('t_copied'); } catch { /* no clipboard */ } } }, icon('copy'), h('span', t('t_copy')));
  const holdEl = h('div.hold', { hidden: !b.hold_until_at }, icon('clock'), h('span', t('hold'), ' ', h('strong#hold-left', '')));
  clearInterval(holdTimer);
  if (b.hold_until_at) {
    const end = Date.parse(b.hold_until_at);
    const tick = () => { const left = end - Date.now(); const el = holdEl.querySelector('strong'); if (!el) return;
      if (left <= 0) { clearInterval(holdTimer); mount(holdEl, icon('clock'), h('span', t('hold_end'))); return; }
      el.textContent = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`; };
    tick(); holdTimer = setInterval(tick, 1000);
  }
  const msg = h('p.err', { role: 'alert' });
  const ref = h('input', { id: 'pay-ref', maxlength: 60, autocomplete: 'off', required: true });
  const sendPay = async e => {
    e.preventDefault(); msg.textContent = '';
    if (!ref.value.trim()) { msg.textContent = t('pay_ref'); return; }
    try { const r = await api(`/api/public/bookings/${encodeURIComponent(b.booking_id)}/payment`, { method: 'POST', body: { phone: phoneNo, ref: ref.value } }); update(r.booking); }
    catch (er) { msg.textContent = errText(er); }
  };
  let sure = false;
  const cancelBtn = h('button.btn.btn-danger.btn-sm', { type: 'button', onclick: async () => {
    if (!sure) { sure = true; cancelBtn.textContent = t('cancel_sure'); return; }
    try { const r = await api(`/api/public/bookings/${encodeURIComponent(b.booking_id)}/cancel`, { method: 'POST', body: { phone: phoneNo } }); update(r.booking); }
    catch (er) { msg.textContent = errText(er); }
  } }, t('cancel_btn'));
  const update = nb => { if (fresh) { S.result = nb; render(); } else { lkState.booking = nb; renderLookup(); } };
  const note = lang === 'en' ? b.payment_note.en : b.payment_note.th;
  const row = (k, v) => h('div', h('dt', t(k)), h('dd', v));
  return append(box,
    h('div.ticket-top', h('div', h('small', t('t_id')), h('div.ticket-id', b.booking_id)), copyBtn),
    h('div.ticket-body',
      h('div.chips', h('span.chip', { class: STATUS_TONE[b.booking_status] }, t('status')[b.booking_status]), h('span.chip', { class: PAY_TONE[b.payment_status] }, t('pay')[b.payment_status])),
      holdEl,
      h('dl.review',
        row('r_when', `${fmtDate(b.date)} · ${b.time}–${b.end_time}`),
        row('r_pkg', pkLabel(b)),
        row('r_places', b.places.map((p, i) => `${i + 1}. ${pName(p)}`).join('  ·  ')),
        row('r_pax', t('persons', b.passengers)),
        row('r_driver', `${dName(b)} · ${t('vehicle')} ${b.vehicle_id}`),
        row('r_pickup', b.pickup),
        h('div.total', h('dt', t('r_total')), h('dd', baht(b.price_thb)))),
      b.can_pay ? h('form.pay-box', { onsubmit: sendPay, novalidate: true }, h('h3', t('pay_t')), h('p', note),
        h('div.inline-form', h('label.fld', h('span', t('pay_ref')), ref), h('button.btn.btn-pri', { type: 'submit' }, t('pay_btn'))), msg) : b.payment_status === 'awaiting_review' ? h('p.notice', t('pay_sent')) : msg,
      h('div.nav-row', b.can_cancel ? cancelBtn : h('span'), fresh ? h('button.btn.btn-ghost', { type: 'button', onclick: resetWizard }, t('new_booking')) : null),
      fresh ? h('p.fine', t('keep')) : null));
}
const append = (el, ...k) => { el.append(...k.flat().filter(Boolean)); return el; };
function resetWizard() {
  Object.assign(S, { step: 1, places: [], pkg: null, passengers: 1, date: '', time: '', driver: 'any', avail: null, availKey: '', key: '', err: '', result: null, resultPhone: '' });
  S.d = { name: '', phone: '', email: '', pickup: '', note: '', consent: false }; S.touched = false;
  render();
}

/* ---------- check a booking ---------- */
const lkState = { booking: null, phone: '' };
function renderLookup() { mount($('#lk-result'), lkState.booking ? ticket(lkState.booking, lkState.phone, false) : null); }
$('#lk-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#lk-err'); err.textContent = '';
  const id = $('#lk-id').value.trim(), ph = $('#lk-phone').value.trim();
  if (!id || !ph) { err.textContent = lang === 'en' ? 'Please enter both fields' : 'กรุณากรอกให้ครบทั้งสองช่อง'; return; }
  const btn = e.submitter || $('#lk-form button'); btn.disabled = true;
  try { const r = await api('/api/public/lookup', { method: 'POST', body: { booking_id: id, phone: ph } }); lkState.booking = r.booking; lkState.phone = ph; renderLookup(); }
  catch (er) { lkState.booking = null; renderLookup(); err.textContent = errText(er); }
  btn.disabled = false;
});

/* ---------- start ---------- */
for (const b of $$('.lang button')) b.addEventListener('click', () => { lang = b.dataset.lang; applyLang(); });
addEventListener('resize', () => S.cat && renderSummary());
new IntersectionObserver(es => { for (const en of es) document.body.classList.toggle('booking-open', en.isIntersecting); if (S.cat) renderSummary(); const bar = $('#mbar'); if (!es[0].isIntersecting) bar.hidden = true; else if (!S.result && matchMedia('(max-width:980px)').matches) bar.hidden = false; },
  { rootMargin: '-30% 0px -30% 0px' }).observe($('#book'));
try { const last = sessionStorage.getItem('kd-last'); if (last) $('#lk-id').value = last; } catch { /* ignore */ }
async function boot() {
  try { S.cat = await api('/api/public/catalog'); }
  catch (e) { mount($('#step-panel'), h('div.empty', h('p', t('e_load') + ': ' + errText(e)), h('button.btn.btn-ghost', { type: 'button', onclick: boot }, t('retry')))); return; }
  applyLang();
}
boot();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
