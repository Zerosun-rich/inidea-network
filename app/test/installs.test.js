// อุปกรณ์ติดตั้ง: several S/N at once, no duplicate S/N, warranty from months, requisition must belong to the job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { permsFor } from '../src/perms.js';
import { seedMaster } from '../data/sample.js';
import { createUser } from '../src/domain/users.js';
import { createRequisition } from '../src/domain/stock.js';
import { addInstalls, updateInstall, listInstalls, addMonths, warrantyOf, installCounts } from '../src/domain/installs.js';
import { bkkDate, addDays } from '../src/util.js';

function world() {
  const db = openDb(':memory:'), m = seedMaster(db);
  const actor = (username, role, emp) => {
    const { id } = createUser(db, null, { username, role, employee_id: emp, password: 'Long-enough-pw-1', mustChange: false });
    return { userId: id, username, role, perms: permsFor(role), employeeId: emp, employeeName: username };
  };
  return { db, m, tech: actor('tech', 'tech', m.team[4]) };
}

test('months → warranty end; month ends clamp; warranty states', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-11-30', 12), '2027-11-30');
  assert.equal(addMonths('2026-12-15', 2), '2027-02-15');
  const t = '2026-11-30';
  assert.deepEqual(warrantyOf('', t), { warranty: '', days_left: null });
  assert.equal(warrantyOf('2026-11-29', t).warranty, 'หมดประกัน');
  assert.equal(warrantyOf('2026-11-30', t).warranty, 'ใกล้หมดประกัน');
  assert.equal(warrantyOf('2026-12-30', t).warranty, 'ใกล้หมดประกัน');
  assert.equal(warrantyOf('2026-12-31', t).warranty, 'ในประกัน');
});

test('a technician records 3 cameras by S/N; duplicates are refused; edit and claim', () => {
  const { db, m, tech } = world();
  const cam = m.ids.find(id => id.startsWith('CCTV')) || m.ids[1];
  const today = bkkDate();
  const r = addInstalls(db, tech, { project_id: m.p1, product_id: cam, serials: 'SN-A1\nSN-A2\n sn-a3 ', spot: 'ประตูหน้า', warranty_months: 12 });
  assert.deepEqual(r.ids, ['INS-00001', 'INS-00002', 'INS-00003']);
  const rows = listInstalls(db, { project: m.p1 });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].warranty_end, addMonths(today, 12));
  assert.equal(rows[0].warranty, 'ในประกัน');
  assert.equal(rows[0].tech_id, m.team[4], 'the technician who records is the installer by default');
  assert.equal(listInstalls(db, { q: 'SN-A2' }).length, 1, 'search by S/N');
  assert.throws(() => addInstalls(db, tech, { project_id: m.p1, product_id: cam, serials: ['SN-A1'] }), /บันทึกไว้แล้ว/);
  assert.throws(() => addInstalls(db, tech, { project_id: m.p1, product_id: cam, serials: ['X1', 'x1'] }), /ซ้ำ/);
  assert.throws(() => addInstalls(db, tech, { project_id: m.p1, product_id: cam, serials: ['X9'], install_date: addDays(today, 1) }), /ไม่เกินวันนี้/);
  assert.throws(() => addInstalls(db, tech, { project_id: m.p1, product_id: cam, serials: ['X9'], warranty_end: addDays(today, -1) }), /ไม่ก่อนวันที่ติดตั้ง/);
  // without S/N: count rows
  assert.equal(addInstalls(db, tech, { project_id: m.p1, product_id: cam, count: 2 }).ids.length, 2);
  // edit: S/N of another device is refused, a claim is recorded
  assert.throws(() => updateInstall(db, tech, 'INS-00002', { project_id: m.p1, product_id: cam, serial: 'SN-A1' }), /บันทึกไว้แล้ว/);
  const e = updateInstall(db, tech, 'INS-00002', { project_id: m.p1, product_id: cam, serial: 'SN-A2', status: 'ส่งเคลม', warranty_end: addDays(today, 10) });
  assert.equal(e.status, 'ส่งเคลม'); assert.equal(e.warranty, 'ใกล้หมดประกัน');
  assert.deepEqual(installCounts(db), { warranty_soon: 1, claims: 1 });
  // a device taken back frees its S/N
  updateInstall(db, tech, 'INS-00001', { project_id: m.p1, product_id: cam, serial: 'SN-A1', status: 'ถอดคืน' });
  assert.equal(addInstalls(db, tech, { project_id: m.p1, product_id: cam, serials: ['SN-A1'] }).ids.length, 1);
});

test('the requisition number must be a requisition of the same job', () => {
  const { db, m, tech } = world();
  const { id } = createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: m.ids[0], qty: 1 }] });
  assert.equal(addInstalls(db, tech, { project_id: m.p1, product_id: m.ids[0], serials: ['Q1'], req_doc_no: id.toLowerCase() }).ids.length, 1);
  assert.throws(() => addInstalls(db, tech, { project_id: m.p1, product_id: m.ids[0], serials: ['Q2'], req_doc_no: 'RQ-0000-9999' }), /ไม่พบใบเบิก/);
  if (m.p2) assert.throws(() => addInstalls(db, tech, { project_id: m.p2, product_id: m.ids[0], serials: ['Q3'], req_doc_no: id }), /เป็นของโครงการ/);
});
