// The two DEV scenarios from the brief + the rules around them (stock never below zero, approval, VAT, statuses).
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { permsFor, strip } from '../src/perms.js';
import { seedMaster } from '../data/sample.js';
import { createUser } from '../src/domain/users.js';
import { listProducts, createRequisition, approveRequisition, rejectRequisition, issueRequisition, cancelRequisition, createReceipt, balanceAt, listMovements, getProduct } from '../src/domain/stock.js';
import { createQuote, updateQuote, setQuoteStatus, getQuote, copyQuote } from '../src/domain/quotes.js';
import { createLead, convertLead, getLead } from '../src/domain/leads.js';
import { dashboard } from '../src/domain/site.js';
import { bahtText, round2 } from '../src/util.js';

function world() {
  const db = openDb(':memory:'), m = seedMaster(db);
  const actor = (username, role, emp) => {
    const { id } = createUser(db, null, { username, role, employee_id: emp, password: 'Long-enough-pw-1', mustChange: false });
    return { userId: id, username, role, perms: permsFor(role), employeeId: emp, employeeName: username };
  };
  return { db, m, owner: actor('owner', 'owner', m.team[0]), manager: actor('manager', 'admin', m.team[1]), sales: actor('sales', 'sales', m.team[2]),
    stock: actor('stock', 'stock', m.team[3]), tech: actor('tech', 'tech', m.team[4]) };
}
const product = (db, id) => listProducts(db).find(p => p.id === id);

test('scenario 1 — a technician draws LAN cable for a job: request → approve → issue deducts stock (and only then)', () => {
  const { db, m, manager, stock, tech } = world();
  const cable = m.ids[0];
  assert.equal(product(db, cable).balance, 730); // 610 at the main store + 120 in the van
  const { id } = createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: cable, qty: 305 }], note: 'อาคาร A ชั้น 1', token: 'tok-scenario-1-aaaaaaaa' });
  assert.match(id, /^RQ-\d{4}-0001$/);
  // the same form sent twice (double tap) does not make a second requisition
  assert.equal(createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: cable, qty: 305 }], token: 'tok-scenario-1-aaaaaaaa' }).id, id);
  assert.equal(product(db, cable).balance, 730, 'asking for items does not move stock');
  assert.throws(() => issueRequisition(db, stock, id), /ยังไม่ได้รับอนุมัติ/);
  assert.throws(() => approveRequisition(db, tech, id) && 0, /ตัวเอง/, 'the requester cannot approve their own request');
  approveRequisition(db, manager, id);
  assert.equal(product(db, cable).reserved, 305, 'approved but not handed over = reserved');
  const done = issueRequisition(db, stock, id, { lines: [{ seq: 1, qty: 300 }] }); // 5 m short on the day
  assert.equal(done.status, 'จ่ายแล้ว');
  assert.equal(product(db, cable).balance, 430);
  assert.equal(balanceAt(db, cable, m.w1), 310);
  const mv = listMovements(db, { doc: id });
  assert.equal(mv.length, 1);
  assert.deepEqual([mv[0].type, mv[0].qty, mv[0].project_id, mv[0].location_id, mv[0].employee_id], ['เบิกออก', 300, m.p1, m.w1, m.team[4]]);
  assert.match(mv[0].site_label, /เดินสาย LAN อาคาร A/);
  assert.throws(() => issueRequisition(db, stock, id), /จ่ายแล้ว/, 'cannot hand over twice');
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(m.p1).status, 'กำลังติดตั้ง', 'the job starts when materials leave the store');
});

test('stock never goes below zero at a location; reject / cancel; opening balance once', () => {
  const { db, m, manager, stock, tech } = world();
  const rj45 = m.ids[1];
  const { id } = createRequisition(db, tech, { project_id: m.p1, location_id: m.w2, lines: [{ product_id: rj45, qty: 80 }] }); // van has 50
  approveRequisition(db, manager, id);
  assert.throws(() => issueRequisition(db, stock, id), /ไม่พอ: มี 50 ตัว ต้องการ 80 ตัว/);
  assert.equal(product(db, rj45).balance, 130, 'nothing moved after the failed issue');
  issueRequisition(db, stock, id, { lines: [{ seq: 1, qty: 50 }] });
  assert.equal(balanceAt(db, rj45, m.w2), 0);
  const r2 = createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: rj45, qty: 1 }] }).id;
  assert.throws(() => rejectRequisition(db, manager, r2, ''), /เหตุผล/);
  assert.equal(rejectRequisition(db, manager, r2, 'ใช้ของในรถก่อน').status, 'ไม่อนุมัติ');
  const r3 = createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: rj45, qty: 1 }] }).id;
  assert.equal(cancelRequisition(db, tech, r3, 'ไม่ใช้แล้ว').status, 'ยกเลิก');
  assert.throws(() => createReceipt(db, stock, { source: 'opening', location_id: m.w1, lines: [{ product_id: rj45, qty: 5 }] }), /ยอดตั้งต้น.*ลงไปแล้ว/);
  const rc = createReceipt(db, stock, { source: 'purchase', location_id: m.w1, supplier_id: m.v1, lines: [{ product_id: rj45, qty: 200, unit_cost: 3.8 }] }).id;
  assert.match(rc, /^RC-\d{4}-\d{4}$/);
  assert.equal(product(db, rj45).balance, 280);
  assert.equal(product(db, rj45).last_cost, 3.8);
  assert.throws(() => createReceipt(db, stock, { source: 'return', location_id: m.w1, lines: [{ product_id: rj45, qty: 1 }] }), /ต้องระบุโครงการ/);
  assert.throws(() => createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: rj45, qty: 1 }, { product_id: rj45, qty: 2 }] }), /ซ้ำ/);
  assert.throws(() => createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: rj45, qty: -3 }] }), /จำนวน/);
});

test('low-stock status follows the sheet: ติดลบ / ถึงจุดสั่งซื้อ / ปกติ', () => {
  const { db, m } = world();
  assert.equal(product(db, m.ids[1]).status, 'ปกติ'); // 130 > 100
  const { db: db2, m: m2, manager, stock, tech } = world();
  const id = createRequisition(db2, tech, { project_id: m2.p1, location_id: m2.w1, lines: [{ product_id: m2.ids[1], qty: 40 }] }).id;
  approveRequisition(db2, manager, id); issueRequisition(db2, stock, id);
  assert.equal(product(db2, m2.ids[1]).status, 'ถึงจุดสั่งซื้อ'); // 90 ≤ 100
  const d = dashboard(db2, { ...stock });
  assert.ok(d.low_stock.some(p => p.id === m2.ids[1]));
});

test('scenario 2 — sales issues a CCTV quotation: lines, VAT 7%, preview data, sent → waiting → approved', () => {
  const { db, m, sales, owner } = world();
  const { id } = createQuote(db, sales, { customer_id: m.c2, project_id: m.p2, token: 'tok-scenario-2-bbbbbbbb' });
  assert.match(id, /^QT-\d{4}-0001$/);
  let q = updateQuote(db, sales, id, { lines: [
    { product_id: m.ids[4], qty: 4, unit_price: 2390 },                      // dome cameras (description and unit from the product)
    { product_id: m.ids[5], qty: 2, unit_price: 2590 },
    { product_id: m.ids[6], qty: 1, unit_price: 5900 },
    { product_id: m.ids[7], qty: 1, unit_price: 2600 },
    { description: 'ค่าแรงติดตั้งกล้องและเดินสาย พร้อมตั้งค่าดูผ่านมือถือ', unit: 'จุด', qty: 6, unit_price: 800, kind: 'ค่าแรง' }] });
  assert.equal(q.lines[0].description, 'กล้อง IP Dome 4MP');
  assert.equal(q.lines[0].kind, 'อุปกรณ์');
  assert.equal(q.subtotal, 9560 + 5180 + 5900 + 2600 + 4800);   // 28,040
  assert.equal(q.net, round2(28040 * 1.07));                       // 30,002.80
  assert.equal(q.vat, 1962.8);
  assert.equal(q.status, 'ร่าง');
  assert.equal(q.cost_total, undefined, 'sales never sees purchase cost');
  assert.ok(getQuote(db, id, owner.perms).margin > 0, 'the owner sees the margin');
  setQuoteStatus(db, sales, id, 'ส่งแล้ว');
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(m.p2).status, 'เสนอราคา');
  assert.throws(() => updateQuote(db, sales, id, { lines: [] }), /เฉพาะ.*ร่าง/);
  const d = dashboard(db, sales);
  assert.equal(d.cards.quotes_waiting, 1);
  assert.equal(d.quotes_waiting[0].net, 30002.8);
  // the customer name on a sent quote stays as it was on that day
  db.prepare('UPDATE customers SET name=? WHERE id=?').run('ชื่อใหม่', m.c2);
  assert.equal(getQuote(db, id).customer_name, 'ร้านกาแฟริมทะเล (ตัวอย่าง)');
  q = setQuoteStatus(db, sales, id, 'อนุมัติ');
  assert.equal(q.status, 'อนุมัติ');
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(m.p2).status, 'รอติดตั้ง');
  assert.throws(() => setQuoteStatus(db, sales, id, 'ร่าง'), /ไม่ได้/);
  const copy = copyQuote(db, sales, id);
  assert.equal(getQuote(db, copy).lines.length, 5);
  assert.equal(getQuote(db, copy).status, 'ร่าง');
  assert.throws(() => setQuoteStatus(db, sales, createQuote(db, sales, { customer_id: m.c1 }).id, 'ส่งแล้ว'), /ยังไม่มีรายการ/);
  assert.throws(() => createQuote(db, sales, { customer_id: m.c1, project_id: m.p2 }), /ลูกค้ารายอื่น/);
});

test('public survey request → project (status สำรวจ)', () => {
  const { db, sales } = world();
  assert.throws(() => createLead(db, { name: 'ก', phone: '0812345678', area: 'สมุย', services: ['cctv'], consent: false }), /ยินยอม/);
  assert.throws(() => createLead(db, { name: 'ก', phone: '12345', area: 'สมุย', services: ['cctv'], consent: true }), /เบอร์โทร/);
  assert.throws(() => createLead(db, { name: 'ก', phone: '0812345678', area: 'สมุย', services: ['hack'], consent: true }), /บริการ/);
  const id = createLead(db, { name: 'คุณทดสอบ', phone: '081-234-5678', area: 'อ.เกาะสมุย', services: ['cctv', 'wifi'], consent: true, detail: '<script>x</script>' });
  assert.equal(getLead(db, id).phone, '0812345678');
  const { project_id } = convertLead(db, sales, id);
  const p = db.prepare('SELECT * FROM projects WHERE id=?').get(project_id);
  assert.deepEqual([p.status, p.system, p.lead_id], ['สำรวจ', 'CCTV', id]);
  assert.equal(getLead(db, id).status, 'เป็นโครงการ');
  assert.throws(() => convertLead(db, sales, id), /เป็นโครงการ.*แล้ว/);
});

test('field filtering: a technician never receives cost or selling price, not even inside nested rows', () => {
  const { db, m } = world();
  const json = x => JSON.stringify(x);
  const techView = strip(listProducts(db), permsFor('tech'));
  assert.ok(!/cost_ref|price_ref|stock_value|last_cost|unit_cost/.test(json(techView)));
  const one = strip(getProduct(db, m.ids[0]), permsFor('tech'));
  assert.ok(one.movements.length > 0 && !/unit_cost|cost_ref|price_ref/.test(json(one)));
  const salesView = strip(getProduct(db, m.ids[0]), permsFor('sales'));
  assert.ok('price_ref' in salesView && !/cost_ref|unit_cost|last_cost/.test(json(salesView)));
  const stockView = strip(getProduct(db, m.ids[0]), permsFor('stock'));
  assert.ok('cost_ref' in stockView && !('price_ref' in stockView));
});

test('Thai baht text', () => {
  const cases = [[0, 'ศูนย์บาทถ้วน'], [1, 'หนึ่งบาทถ้วน'], [11, 'สิบเอ็ดบาทถ้วน'], [21, 'ยี่สิบเอ็ดบาทถ้วน'], [101, 'หนึ่งร้อยเอ็ดบาทถ้วน'],
    [1234.5, 'หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์'], [30002.8, 'สามหมื่นสองบาทแปดสิบสตางค์'], [1000001, 'หนึ่งล้านเอ็ดบาทถ้วน'],
    [21000000, 'ยี่สิบเอ็ดล้านบาทถ้วน'], [0.01, 'หนึ่งสตางค์'], [1100000.25, 'หนึ่งล้านหนึ่งแสนบาทยี่สิบห้าสตางค์']];
  for (const [n, want] of cases) assert.equal(bahtText(n), want, String(n));
});
