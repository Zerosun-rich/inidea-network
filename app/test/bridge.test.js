// The server ↔ company-sheet link end to end: this server's bridge talks to the sheet's real Apps Script code
// (../gas/src, run in a fake of the company sheet with its formulas and strict validation lists).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { openDb } from '../src/db.js';
import { seedMaster, SYSTEM } from '../data/sample.js';
import { createBridge, HOOK_RE } from '../src/sheets/bridge.js';
import { createQuote, setQuoteStatus } from '../src/domain/quotes.js';
import { saveCustomer } from '../src/domain/crm.js';
import { listProducts } from '../src/domain/stock.js';
import { permsFor } from '../src/perms.js';

const require = createRequire(import.meta.url);
const { createFakeGas } = require('../../gas/test/fakegas.js');
const EXEC = 'https://script.google.com/macros/s/AKfycbTESTtestTESTtestTESTtest0123456789/exec';

function setup() {
  const g = createFakeGas({ quiet: true, execUrl: EXEC });
  g.asEditor(); g.run('iniMenuSetup'); g.run('iniMenuLink'); g.asVisitor();
  const code = /var code="([A-Z0-9-]+)"/.exec(g.ui.dialogs.at(-1).html)[1];
  const calls = [];
  const fetchImpl = async (url, o) => {
    calls.push({ url, body: JSON.parse(o.body) });
    if (url !== EXEC) throw new Error('unexpected host ' + url);
    const text = g.run('doPost', { postData: { contents: o.body } }).getContent();
    return { status: 200, ok: true, text: async () => text };
  };
  const db = openDb(':memory:'), m = seedMaster(db);
  let clock = Date.parse('2026-11-29T03:00:00Z');
  const bridge = createBridge({ db, fetchImpl, log: { error() {} }, now: () => ++clock, publicUrl: 'https://inidea-network.onrender.com' });
  return { g, db, m, bridge, code, calls };
}
const tabRows = (g, name) => { const sh = g.tab(name), out = []; for (let r = 2; r <= sh.getLastRow(); r++) { const v = sh.getRange(r, 1, 1, sh.getLastColumn()).getValues()[0]; if (v[0] !== '') out.push(v); } return out; };

test('pair with the code from the sheet menu, then the sheet mirrors the database (formulas kept, validation lists satisfied)', async () => {
  const { g, db, m, bridge, code, calls } = setup();
  const sales = { userId: 3, username: 'sales', role: 'sales', perms: permsFor('sales'), employeeId: m.team[2] };
  const q = createQuote(db, sales, { customer_id: m.c1, project_id: m.p1, lines: [{ product_id: m.ids[0], description: 'สาย LAN Cat6 UTP', unit: 'เมตร', qty: 450, unit_price: 18, kind: 'อุปกรณ์' },
    { description: 'ค่าแรงเดินสาย (ตัวอย่าง)', unit: 'จุด', qty: 24, unit_price: 350, kind: 'ค่าแรง' }] }).id;
  setQuoteStatus(db, sales, q, 'ส่งแล้ว');
  const st = await bridge.link(SYSTEM, EXEC + '#' + code);
  assert.equal(st.configured, true); assert.equal(st.last_error, ''); assert.match(st.sheet, /IN IDEA NETWORK/); assert.ok(st.last_sync);
  assert.equal(calls[0].body.sig, undefined, 'pairing carries no secret'); assert.match(calls[1].body.sig, /^[0-9a-f]{64}$/);
  // products: the sheet's own formulas give the same stock as the database
  const want = Object.fromEntries(listProducts(db, { inactive: true }).map(p => [p.id, p.balance]));
  const prods = tabRows(g, 'สินค้า');
  assert.equal(prods.length, 12);
  for (const r of prods) assert.equal(r[6], want[r[0]], 'balance of ' + r[0]);
  // quotation: subtotal and net from the sheet formulas = the database
  const dbq = db.prepare('SELECT subtotal, net FROM quotes WHERE id=?').get(q), sq = tabRows(g, 'ทะเบียนราคา').find(r => r[0] === q);
  assert.deepEqual([sq[5], sq[7], sq[4]], [dbq.subtotal, dbq.net, 'ส่งแล้ว']);
  assert.deepEqual(tabRows(g, 'รายการราคา').filter(r => r[0] === q).map(r => r[5]), [8100, 8400]);
  assert.equal(tabRows(g, 'รับเบิก').length, db.prepare('SELECT COUNT(*) n FROM movements').get().n);
  assert.equal(tabRows(g, 'ลูกค้า')[0][5], '0800000001', 'phone keeps its leading 0');
  // a change → only the tab that changed is sent
  saveCustomer(db, SYSTEM, { name: 'ลูกค้าใหม่ (ตัวอย่าง)', phone: '0812345678' });
  const d = await bridge.run();
  assert.deepEqual(Object.keys(d.written), ['customers']);
  assert.equal(tabRows(g, 'ลูกค้า').length, 3);
  assert.deepEqual(await bridge.run(), { ok: true, written: {} }, 'nothing changed → nothing sent');
  // full push repairs hand edits in the sheet
  g.tab('ลูกค้า')._data[1][1] = 'แก้มือในชีต';
  await bridge.run({ full: true });
  assert.equal(tabRows(g, 'ลูกค้า')[0][1], 'บริษัท สมุยรีสอร์ท จำกัด (ตัวอย่าง)');
});

test('the link refuses anything but a Google Apps Script web-app address, reports failures, and can be undone', async () => {
  const { db, bridge, code, calls } = setup();
  assert.ok(HOOK_RE.test(EXEC)); assert.ok(!HOOK_RE.test('https://script.google.com.evil.io/macros/s/AKfycbTESTtestTESTtestTESTtest/exec'));
  for (const bad of ['https://evil.example.com/x#' + code, 'http://script.google.com/macros/s/AKfycbTESTtestTESTtestTESTtest0123/exec#' + code, EXEC, 'nonsense'])
    await assert.rejects(bridge.link(SYSTEM, bad), /รหัสเชื่อมต่อไม่ถูกต้อง/);
  assert.equal(calls.length, 0, 'nothing was fetched for a bad code');
  await assert.rejects(bridge.link(SYSTEM, EXEC + '#ABCD-EFGH'), /ไม่ถูกต้อง/);
  await bridge.link(SYSTEM, EXEC + '#' + code);
  db.prepare("UPDATE settings SET value='wrong-secret-wrong-secret-wrong-secret-x' WHERE key='sheet_hook_secret'").run();
  await assert.rejects(bridge.run({ full: true }), /ลายเซ็นไม่ถูกต้อง/);
  assert.match(bridge.status().last_error, /ลายเซ็นไม่ถูกต้อง/);
  bridge.unlink(SYSTEM);
  assert.deepEqual(bridge.status().configured, false);
  assert.deepEqual(await bridge.run(), { skipped: true });
});
