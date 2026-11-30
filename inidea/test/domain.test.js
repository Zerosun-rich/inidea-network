// Business rules: stock formula, requisitions (ask → approve → hand over), quotations (sheet rounding, frozen names), survey requests, S/N, sheet columns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seedDev } from '../data/dev.js';
import { permsFor } from '../src/auth.js';
import * as st from '../src/domain/stock.js';
import * as qt from '../src/domain/quotes.js';
import * as crm from '../src/domain/crm.js';
import { TABS, toCsv } from '../src/sheets.js';
import { bahtText, round2 } from '../src/util.js';

process.env.DEV_PASSWORD = 'Dev-pass-2026!x';
function setup() {
  const db = openDb(), { ids } = seedDev(db);
  const U = Object.fromEntries(db.prepare('SELECT id,username,role,employee_id FROM users').all()
    .map(u => [u.username, { userId: u.id, username: u.username, role: u.role, employeeId: u.employee_id, name: u.username, perms: permsFor(u.role) }]));
  return { db, ids, U };
}
const bal = (db, p, w) => w ? st.balanceAt(db, p, w) : db.prepare("SELECT COALESCE(SUM(CASE WHEN type='รับเข้า' THEN qty ELSE -qty END),0) AS b FROM movements WHERE product_id=?").get(p).b;

test('stock = Σ รับเข้า − Σ เบิกออก; opening balance only once per product per store; no future receipts', () => {
  const { db, ids, U } = setup(), cable = ids.products[0];
  assert.equal(bal(db, cable), 1300);              // 1,220 in the main store + 80 on the van
  assert.equal(bal(db, cable, ids.W2), 80);
  assert.throws(() => st.createReceipt(db, U.stock, { source: 'opening', location_id: ids.W1, lines: [{ product_id: cable, qty: 5 }] }), /ลงไปแล้ว/);
  assert.throws(() => st.createReceipt(db, U.stock, { source: 'purchase', location_id: ids.W1, date: '2099-01-01', lines: [{ product_id: cable, qty: 5 }] }), /ไม่เกินวันนี้/);
  assert.throws(() => st.createReceipt(db, U.stock, { source: 'return', location_id: ids.W1, lines: [{ product_id: cable, qty: 5 }] }), /ระบุโครงการ/);
  assert.throws(() => st.createReceipt(db, U.stock, { source: 'purchase', location_id: ids.W1, lines: [{ product_id: cable, qty: 1 }, { product_id: cable, qty: 2 }] }), /ซ้ำ/);
  const doc = st.createReceipt(db, U.stock, { source: 'purchase', location_id: ids.W1, supplier_id: ids.V1, lines: [{ product_id: cable, qty: 0.1, unit_cost: 6.4 }, { product_id: ids.products[1], qty: 0.2 }] });
  assert.match(doc, /^RC-\d{4}-\d{4}$/);
  assert.equal(bal(db, cable), 1300.1);
  const status = id => st.listProducts(db).find(x => x.id === id).status;
  assert.equal(status(ids.products[5]), 'ปกติ');           // NVR: 3 in stock, reorder point 2
  assert.equal(status(ids.products[6]), 'ถึงจุดสั่งซื้อ');   // HDD: 2 in stock, reorder point 3
});

test('requisition: tied to a job; nobody approves their own; stock moves only when handed over, never below zero at that store', () => {
  const { db, ids, U } = setup(), cable = ids.products[0];
  assert.throws(() => st.createRequisition(db, U.tech, { location_id: ids.W1, lines: [{ product_id: cable, qty: 10 }] }), /โครงการ/);
  const token = 'tok-' + 'x'.repeat(20);
  const id = st.createRequisition(db, U.tech, { token, project_id: ids.J1, location_id: ids.W2, lines: [{ product_id: cable, qty: 120 }] });
  assert.equal(st.createRequisition(db, U.tech, { token, project_id: ids.J1, location_id: ids.W2, lines: [{ product_id: cable, qty: 120 }] }), id, 'double tap = same requisition');
  assert.equal(bal(db, cable, ids.W2), 80, 'asking does not move stock');
  assert.throws(() => st.decideRequisition(db, U.tech, id, { approve: true }), /ของตัวเอง/);
  assert.throws(() => st.issueRequisition(db, U.stock, id), /ยังไม่ได้อนุมัติ/);
  assert.throws(() => st.decideRequisition(db, U.manager, id, { approve: false }), /เหตุผล/);
  st.decideRequisition(db, U.manager, id, { approve: true });
  assert.equal(bal(db, cable, ids.W2), 80, 'approving does not move stock');
  assert.equal(st.listProducts(db).find(p => p.id === cable).available, 1300 - 120, 'approved but not handed over = reserved');
  assert.throws(() => st.issueRequisition(db, U.stock, id), /ไม่พอจ่าย/);           // only 80 m on the van
  const r = st.issueRequisition(db, U.stock, id, { lines: [{ product_id: cable, qty: 80 }] }); // hand over what is there
  assert.equal(r.status, 'จ่ายแล้ว');
  assert.equal(r.lines[0].issued, 80);
  assert.equal(bal(db, cable, ids.W2), 0);
  assert.equal(db.prepare("SELECT doc_no, project_id, type FROM movements WHERE source='issue'").get().doc_no, id);
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(ids.J1).status, 'กำลังติดตั้ง');
  assert.throws(() => st.issueRequisition(db, U.stock, id), /จ่ายแล้ว/);
  assert.throws(() => st.cancelRequisition(db, U.tech, id), /จ่ายแล้ว/);
});

test('a requisition cannot be made for a finished or cancelled job; the requester or an approver may cancel', () => {
  const { db, ids, U } = setup();
  const id = st.createRequisition(db, U.tech, { project_id: ids.J1, location_id: ids.W1, lines: [{ product_id: ids.products[1], qty: 5 }] });
  assert.throws(() => st.cancelRequisition(db, U.stock, id), /ผู้ขอหรือผู้อนุมัติ/);
  assert.equal(st.cancelRequisition(db, U.tech, id, 'สั่งผิด').status, 'ยกเลิก');
  db.prepare("UPDATE projects SET status='ส่งมอบ' WHERE id=?").run(ids.J1);
  assert.throws(() => st.createRequisition(db, U.tech, { project_id: ids.J1, location_id: ids.W1, lines: [{ product_id: ids.products[1], qty: 1 }] }), /ส่งมอบแล้ว/);
});

test('quotation: amount = ROUND(qty×price,2), net = ROUND(subtotal×1.07,2), baht text', () => {
  const { db, ids, U } = setup();
  const id = qt.saveQuote(db, U.sales, { customer_id: ids.C2, project_id: ids.J2, lines: [
    { description: 'สาย', unit: 'เมตร', qty: 3, unit_price: 33.335 }, { product_id: ids.products[4], qty: 4, unit_price: 2590 }, { description: 'ค่าแรง', qty: 1.5, unit_price: 999.99, kind: 'ค่าแรง' }] });
  const q = qt.getQuote(db, id);
  assert.deepEqual(q.lines.map(l => l.unit_price), [33.34, 2590, 999.99]); // prices keep 2 decimals
  assert.deepEqual(q.lines.map(l => l.amount), [100.02, 10360, 1499.99]); // 1.5 × 999.99 = 1499.985 → 1499.99
  assert.equal(q.subtotal, 11960.01);
  assert.equal(q.net, 12797.21);       // 11960.01 × 1.07 = 12797.2107
  assert.equal(q.lines[1].description, 'กล้อง IP 4MP ภาพสีกลางคืน'); // filled from the product
  assert.equal(q.lines[1].kind, 'อุปกรณ์');
  assert.equal(q.baht_text, 'หนึ่งหมื่นสองพันเจ็ดร้อยเก้าสิบเจ็ดบาทยี่สิบเอ็ดสตางค์');
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(ids.J2).status, 'เสนอราคา');
  assert.throws(() => qt.saveQuote(db, U.sales, { customer_id: ids.C1, project_id: ids.J2, lines: [] }), /ลูกค้ารายอื่น/);
});

test('quotation flow: lines change only in ร่าง; ส่งแล้ว freezes the names; อนุมัติ moves the job to รอติดตั้ง', () => {
  const { db, ids, U } = setup();
  const id = qt.saveQuote(db, U.sales, { customer_id: ids.C2, project_id: ids.J2, lines: [] });
  assert.throws(() => qt.setQuoteStatus(db, U.sales, id, 'ส่งแล้ว'), /ยังไม่มีรายการ/);
  qt.saveQuote(db, U.sales, { id, customer_id: ids.C2, project_id: ids.J2, lines: [{ description: 'กล้อง', qty: 1, unit_price: 1000 }] });
  qt.setQuoteStatus(db, U.sales, id, 'ส่งแล้ว');
  assert.throws(() => qt.saveQuote(db, U.sales, { id, customer_id: ids.C2, lines: [{ description: 'x', qty: 1, unit_price: 1 }] }), /เฉพาะใบเสนอราคาสถานะ "ร่าง"/);
  crm.saveCustomer(db, U.sales, { id: ids.C2, name: 'ชื่อใหม่ของลูกค้า', phone: '0812223333' });
  assert.equal(qt.getQuote(db, id).customer_name, 'ร้านกาแฟบ้านสวน (ตัวอย่าง)', 'the sent document keeps the name of the day it was sent');
  assert.throws(() => qt.setQuoteStatus(db, U.sales, id, 'ส่งแล้ว'), /ไม่ได้/);
  qt.setQuoteStatus(db, U.sales, id, 'อนุมัติ');
  assert.equal(db.prepare('SELECT status FROM projects WHERE id=?').get(ids.J2).status, 'รอติดตั้ง');
  assert.throws(() => qt.setQuoteStatus(db, U.sales, id, 'ยกเลิก'), /ไม่ได้/);
  const copy = qt.copyQuote(db, U.sales, id);
  assert.equal(qt.getQuote(db, copy).status, 'ร่าง');
  assert.equal(qt.getQuote(db, copy).customer_name, 'ชื่อใหม่ของลูกค้า');
});

test('survey request → customer + project (สำรวจ) in one step', () => {
  const { db, U } = setup();
  assert.throws(() => crm.createLead(db, { name: 'a', phone: '0812345678', area: 'x', services: [], consent: true }), /บริการ/);
  assert.throws(() => crm.createLead(db, { name: 'a', phone: '12', area: 'x', services: ['cctv'], consent: true }), /เบอร์โทร/);
  assert.throws(() => crm.createLead(db, { name: 'a', phone: '0812345678', area: 'x', services: ['cctv'] }), /ยินยอม/);
  const id = crm.createLead(db, { name: 'คุณทดสอบ', phone: '+66 81 234 5678', area: 'บางนา', services: ['cctv', 'hack'], consent: true });
  const l = db.prepare('SELECT * FROM leads WHERE id=?').get(id);
  assert.deepEqual([l.phone, l.services], ['0812345678', 'cctv']);
  const r = crm.convertLead(db, U.sales, id);
  assert.match(r.customer_id, /^C-\d{4}$/); assert.match(r.project_id, /^P-\d{4}$/);
  const p = db.prepare('SELECT * FROM projects WHERE id=?').get(r.project_id);
  assert.deepEqual([p.status, p.system, p.lead_id], ['สำรวจ', 'CCTV', id]);
  assert.throws(() => crm.convertLead(db, U.sales, id), /เป็นโครงการแล้ว/);
});

test('installed devices: one S/N per product unless removed; requisition must belong to the job', () => {
  const { db, ids, U } = setup(), cam = ids.products[4];
  crm.saveInstall(db, U.tech, { project_id: ids.J2, product_id: cam, serial: 'SN-001', spot: 'หน้าร้าน' });
  assert.throws(() => crm.saveInstall(db, U.tech, { project_id: ids.J1, product_id: cam, serial: 'SN-001' }), /S\/N/);
  assert.throws(() => crm.saveInstall(db, U.tech, { project_id: ids.J2, product_id: cam, serial: 'SN-002', req_doc_no: 'RQ-0000-0001' }), /ใบเบิก/);
});

test('sheet tabs: same headers as row 1 of the company sheet; CSV neutralises formulas', () => {
  assert.deepEqual(TABS['สินค้า'].headers.slice(0, 8), ['รหัสสินค้า', 'ชื่ออุปกรณ์ / รุ่น', 'หน่วย', 'จุดสั่งซื้อ', 'รับเข้า', 'เบิกออก', 'คงเหลือ', 'สถานะ']);
  assert.equal(TABS['ทะเบียนราคา'].headers.length, 18);
  assert.equal(TABS['รับเบิก'].headers.length, 15);
  assert.equal(TABS['_คำขอสำรวจ'].headers.length, 17);
  assert.ok(!('_บัญชีผู้ใช้' in TABS), 'password hashes are never exported');
  const { db, U } = setup();
  crm.saveCustomer(db, U.sales, { name: '=HYPERLINK("http://evil")', phone: '0811111111' });
  assert.match(toCsv(db, 'ลูกค้า'), /,"'=HYPERLINK\(""http:\/\/evil""\)",/);
});

test('Thai baht text and rounding', () => {
  assert.equal(bahtText(21), 'ยี่สิบเอ็ดบาทถ้วน');
  assert.equal(bahtText(1000001), 'หนึ่งล้านเอ็ดบาทถ้วน');
  assert.equal(bahtText(0.5), 'ห้าสิบสตางค์');
  assert.equal(round2(1.005), 1.01);
});
