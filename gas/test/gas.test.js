// The Apps Script version against a fake of the company sheet: the two sample jobs end to end, the sheet's own
// formulas and validation, and the security rules (roles, tokens, public functions). Run: node --test test/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { createFakeGas } = require('./fakegas.js');

const PW = 'Ini-Network-2569!';
const pwOf = name => PW + '#' + name.length + name.charCodeAt(0); // must not contain the user name
function boot() {
  const g = createFakeGas({ quiet: true });
  g.asEditor('owner@example.com');
  g.run('iniMenuSetup');
  const once = /รหัสใช้ครั้งเดียว: (\S+)/.exec(g.ui.alerts[0][1])[1];
  g.asVisitor();
  const api = (token, method, p, body) => g.call('api', method, p, body === undefined ? null : body, token || '');
  const ok = (r, what) => { assert.equal(r.status, 200, (what || '') + ' → ' + JSON.stringify(r.data)); return r.data; };
  let login = ok(api('', 'POST', '/api/auth/login', { username: 'owner', password: once }), 'first login');
  assert.equal(login.user.must_change, true);
  assert.equal(api(login.token, 'GET', '/api/admin/dashboard').status, 403, 'must change first');
  login = ok(api(login.token, 'POST', '/api/auth/password', { current: once, next: PW }), 'change password');
  const owner = login.token;
  const user = (username, role, employee) => {
    const u = ok(api(owner, 'POST', '/api/admin/users', { username, role, employee_id: employee }), 'add ' + username);
    let l = ok(api('', 'POST', '/api/auth/login', { username, password: u.password }));
    l = ok(api(l.token, 'POST', '/api/auth/password', { current: u.password, next: pwOf(username) }));
    return l.token;
  };
  return { g, api, ok, owner, user };
}
const rowsOf = (g, tab) => { const sh = g.tab(tab), out = []; for (let r = 2; r <= sh.getLastRow(); r++) { const v = sh.getRange(r, 1, 1, sh.getLastColumn()).getValues()[0]; if (v[0] !== '') out.push({ r, v }); } return out; };

test('two sample jobs: technician LAN requisition and sales CCTV quotation, written into the company sheet', () => {
  const { g, api, ok, owner, user } = boot();
  // team
  const emp = n => ok(api(owner, 'POST', '/api/admin/employees', { name: n[0], duty: n[1], phone: n[2] })).id;
  const [eTech, eStock, eSales, eAdmin] = [['ช่างเอ (ตัวอย่าง)', 'ช่างเดินสาย', '081-234-5678'], ['คลัง บี (ตัวอย่าง)', 'คลังสินค้า', ''], ['ขาย ซี (ตัวอย่าง)', 'ฝ่ายขาย', ''], ['ผจก. ดี (ตัวอย่าง)', 'ผู้จัดการ', '']].map(emp);
  assert.deepEqual([eTech, eStock, eSales, eAdmin], ['E-0001', 'E-0002', 'E-0003', 'E-0004']);
  assert.equal(g.tab('ทีมงาน').getRange(2, 4).getValues()[0][0], '0812345678', 'phone keeps its leading 0 (plain text)');
  const tech = user('tech1', 'tech', eTech), stock = user('stock1', 'stock', eStock), sales = user('sales1', 'sales', eSales), admin = user('admin1', 'admin', eAdmin);

  // products (owner sees cost and price)
  const prod = b => ok(api(owner, 'POST', '/api/admin/products', b)).id;
  const cable = prod({ name: 'สาย LAN Cat6 UTP (ตัวอย่าง)', unit: 'เมตร', category: 'LAN', reorder_point: 100, cost_ref: 9.5, price_ref: 18 });
  const cam = prod({ name: 'กล้อง IP 4MP (ตัวอย่าง)', unit: 'ตัว', category: 'CCTV', reorder_point: 2, cost_ref: 1450, price_ref: 2390 });
  const nvr = prod({ name: 'NVR 8 ช่อง (ตัวอย่าง)', unit: 'เครื่อง', category: 'CCTV', reorder_point: 1, cost_ref: 2900, price_ref: 4590 });
  assert.deepEqual([cable, cam, nvr], ['LAN-0001', 'CCTV-0001', 'CCTV-0002']);

  // opening stock (stock user) → รับเบิก rows; the sheet's own formulas agree
  const rc = ok(api(stock, 'POST', '/api/admin/receipts', { source: 'opening', location_id: 'W-01', token: 'tok-opening-0000001', lines: [{ product_id: cable, qty: 305, unit_cost: 9.5 }, { product_id: cam, qty: 6, unit_cost: 1450 }, { product_id: nvr, qty: 1, unit_cost: 2900 }] }));
  assert.equal(rc.id, 'RC-2611-0001');
  const pRow = rowsOf(g, 'สินค้า').find(x => x.v[0] === cable).v;
  assert.deepEqual([pRow[4], pRow[5], pRow[6], pRow[7]], [305, 0, 305, 'ปกติ'], 'formulas E:H in สินค้า');

  // job 1 — LAN for a sample customer
  const c1 = ok(api(sales, 'POST', '/api/admin/customers', { name: 'บริษัท ตัวอย่าง รีสอร์ท จำกัด', phone: '077-123-456', tax_id: '0105559999999' })).id;
  const p1 = ok(api(sales, 'POST', '/api/admin/projects', { customer_id: c1, name: 'เดินสาย LAN อาคาร A (ตัวอย่าง)', system: 'LAN', status: 'รอติดตั้ง' })).id;
  const rq = ok(api(tech, 'POST', '/api/admin/requisitions', { project_id: p1, location_id: 'W-01', token: 'tok-req-000000000001', lines: [{ product_id: cable, qty: 120 }] }));
  assert.equal(rq.id, 'RQ-2611-0001');
  assert.equal(ok(api(tech, 'POST', '/api/admin/requisitions', { project_id: p1, location_id: 'W-01', token: 'tok-req-000000000001', lines: [{ product_id: cable, qty: 120 }] })).id, rq.id, 'sent twice = one requisition');
  assert.equal(rowsOf(g, '_ใบเบิก').length, 1);
  let p = ok(api(owner, 'GET', '/api/admin/products/' + cable));
  assert.deepEqual([p.balance, p.reserved, p.available], [305, 0, 305], 'asking does not touch stock');
  assert.equal(api(tech, 'POST', `/api/admin/requisitions/${rq.id}/approve`, {}).status, 403);
  assert.equal(api(tech, 'POST', `/api/admin/requisitions/${rq.id}/issue`, {}).status, 403);
  assert.equal(api(stock, 'POST', `/api/admin/requisitions/${rq.id}/issue`, {}).status, 409, 'not approved yet');
  ok(api(admin, 'POST', `/api/admin/requisitions/${rq.id}/approve`, {}));
  p = ok(api(owner, 'GET', '/api/admin/products/' + cable));
  assert.deepEqual([p.balance, p.reserved, p.available], [305, 120, 185]);
  const issued = ok(api(stock, 'POST', `/api/admin/requisitions/${rq.id}/issue`, {}));
  assert.equal(issued.status, 'จ่ายแล้ว');
  const mv = rowsOf(g, 'รับเบิก').filter(x => x.v[1] === rq.id);
  assert.equal(mv.length, 1);
  assert.deepEqual([mv[0].v[4], mv[0].v[5], mv[0].v[6], mv[0].v[9], mv[0].v[10]], [cable, 'เบิกออก', 120, p1, 'W-01']);
  assert.equal(rowsOf(g, 'สินค้า').find(x => x.v[0] === cable).v[6], 185, 'sheet balance after issue');
  assert.equal(ok(api(owner, 'GET', '/api/admin/projects/' + p1)).status, 'กำลังติดตั้ง');
  const rq2 = ok(api(tech, 'POST', '/api/admin/requisitions', { project_id: p1, location_id: 'W-01', token: 'tok-req-000000000002', lines: [{ product_id: cable, qty: 500 }] })).id;
  ok(api(admin, 'POST', `/api/admin/requisitions/${rq2}/approve`, {}));
  const short = api(stock, 'POST', `/api/admin/requisitions/${rq2}/issue`, {});
  assert.equal(short.status, 409); assert.match(short.data.error, /ไม่พอ/);

  // job 2 — CCTV: survey from the public site → sales converts → quotation
  const bot = g.call('publicSurvey', { services: ['cctv'], name: 'x', phone: '0811111111', area: 'x', consent: true, elapsed: 300 });
  assert.ok(bot.error, 'too fast = bot');
  assert.ok(g.call('publicSurvey', { services: ['cctv'], name: 'x', phone: '0811111111', area: 'x', consent: true, elapsed: 5000, website: 'spam' }).error, 'honeypot');
  const lead = g.call('publicSurvey', { services: ['cctv', 'wifi'], name: 'คุณตัวอย่าง', phone: '089-765-4321', area: 'อ.เกาะสมุย', address: '99/9 ม.1', detail: 'กล้อง 4 ตัว (ตัวอย่าง)', consent: true, elapsed: 8000, token: 'a'.repeat(36) });
  assert.equal(lead.id, 'SR-2611-0001');
  assert.equal(g.call('publicSurvey', { services: ['cctv'], name: 'คุณตัวอย่าง', phone: '0897654321', area: 'อ.เกาะสมุย', consent: true, elapsed: 8000, token: 'b'.repeat(36) }).id, lead.id, 'same phone within 10 min = same request');
  assert.equal(api(tech, 'GET', '/api/admin/leads').status, 403);
  const conv = ok(api(sales, 'POST', `/api/admin/leads/${lead.id}/convert`, {}));
  assert.deepEqual(conv, { customer_id: 'C-0002', project_id: 'P-0002' });
  const qt = ok(api(sales, 'POST', '/api/admin/quotes', { customer_id: conv.customer_id, project_id: conv.project_id, token: 'tok-quote-0000000001' })).id;
  assert.equal(qt, 'QT-2611-0001');
  const lines = [{ product_id: cam, qty: 4, unit_price: 2390 }, { product_id: nvr, qty: 1, unit_price: 4590 }, { description: 'ค่าแรงติดตั้งและเดินสาย (ตัวอย่าง)', unit: 'งาน', qty: 1, unit_price: 3500, kind: 'ค่าแรง' }];
  let q = ok(api(sales, 'PUT', '/api/admin/quotes/' + qt, { lines, note: '=HYPERLINK("http://evil","x")' }));
  assert.deepEqual([q.subtotal, q.vat, q.net], [17650, 1235.5, 18885.5]);
  assert.equal(q.note, '=HYPERLINK("http://evil","x")', 'text comes back as typed');
  assert.equal(q.cost_total, undefined, 'sales never sees cost');
  const qRow = rowsOf(g, 'ทะเบียนราคา').find(x => x.v[0] === qt);
  assert.deepEqual([qRow.v[5], qRow.v[7]], [17650, 18885.5], 'sheet formulas F/H give the same totals');
  assert.equal(typeof g.tab('ทะเบียนราคา').raw(qRow.r, 15), 'object', 'a leading = is stored as text, not a formula');
  const lineRows = rowsOf(g, 'รายการราคา').filter(x => x.v[0] === qt);
  assert.deepEqual(lineRows.map(x => x.v[6]), [1, 2, 3]); assert.deepEqual(lineRows.map(x => x.v[5]), [9560, 4590, 3500]);
  // fewer lines reuse the rows, more lines move as one block — rows of รายการราคา are never deleted
  ok(api(sales, 'PUT', '/api/admin/quotes/' + qt, { lines: lines.slice(0, 2) }));
  ok(api(sales, 'PUT', '/api/admin/quotes/' + qt, { lines: lines.concat([{ description: 'สาย LAN 20 ม. (ตัวอย่าง)', unit: 'เมตร', qty: 20, unit_price: 18, kind: 'อุปกรณ์', product_id: cable }]) }));
  const after = rowsOf(g, 'รายการราคา').filter(x => x.v[0] === qt);
  assert.deepEqual(after.map(x => x.v[6]), [1, 2, 3, 4]);
  assert.ok(after.every((x, i) => i === 0 || x.r === after[i - 1].r + 1), 'one block, in order (the print tab lists them in sheet order)');
  assert.equal(g.ss.deletes.filter(d => d[0] === 'รายการราคา').length, 0);
  assert.equal(g.tab('รายการราคา').getMaxRows(), 1501);
  // send → project เสนอราคา, locked; approve → รอติดตั้ง
  ok(api(sales, 'POST', `/api/admin/quotes/${qt}/status`, { status: 'ส่งแล้ว' }));
  assert.equal(api(sales, 'PUT', '/api/admin/quotes/' + qt, { lines }).status, 409);
  assert.equal(ok(api(owner, 'GET', '/api/admin/projects/' + conv.project_id)).status, 'เสนอราคา');
  // preview + PDF in Drive
  const html = ok(api(sales, 'GET', `/api/admin/quotes/${qt}/print`)).html;
  assert.match(html, /QT-2611-0001/); assert.match(html, /19,270.70/); assert.match(html, /หนึ่งหมื่นเก้าพันสองร้อยเจ็ดสิบบาทเจ็ดสิบสตางค์/);
  assert.doesNotMatch(html, /HYPERLINK\("http/, 'escaped'); assert.match(html, /=HYPERLINK\(&quot;http/);
  const pdf1 = ok(api(sales, 'POST', `/api/admin/quotes/${qt}/pdf`, {}));
  assert.equal(pdf1.shared, true);
  const f1 = [...g.files.values()].find(f => pdf1.url.includes(f.id));
  assert.equal(f1.sharing, 'ANYONE_WITH_LINK'); assert.equal(f1.parent.name, 'ใบเสนอราคา'); assert.equal(f1.parent.parent.name, 'IN IDEA NETWORK');
  assert.equal(rowsOf(g, 'ทะเบียนราคา').find(x => x.v[0] === qt).v[13], pdf1.url, 'link kept in ทะเบียนราคา!N');
  const pdf2 = ok(api(sales, 'POST', `/api/admin/quotes/${qt}/pdf`, {}));
  assert.equal(f1.trashed, true, 'previous PDF of this quotation goes to the bin');
  assert.notEqual(pdf2.url, pdf1.url);
  ok(api(sales, 'POST', `/api/admin/quotes/${qt}/status`, { status: 'อนุมัติ' }));
  assert.equal(ok(api(owner, 'GET', '/api/admin/projects/' + conv.project_id)).status, 'รอติดตั้ง');
  const dash = ok(api(owner, 'GET', '/api/admin/dashboard'));
  assert.equal(dash.cards.req_pending, 0); assert.equal(dash.cards.req_to_issue, 1);

  // dates go in as real dates and come back as yyyy-mm-dd in the sheet's time zone
  assert.equal(typeof g.tab('ทะเบียนราคา').raw(qRow.r, 2), 'object');
  assert.equal(ok(api(sales, 'GET', '/api/admin/quotes/' + qt)).date, '2026-11-29');
  // audit trail written
  assert.ok(rowsOf(g, '_บันทึกการใช้งาน').length > 20);
});

test('roles never see what they should not: cost, price, other people\'s requisitions, the public API', () => {
  const { g, api, ok, owner, user } = boot();
  const e = ok(api(owner, 'POST', '/api/admin/employees', { name: 'ช่าง (ตัวอย่าง)' })).id;
  const tech = user('tech1', 'tech', e), sales = user('sales1', 'sales'), stock = user('stock1', 'stock');
  ok(api(owner, 'POST', '/api/admin/products', { name: 'สาย (ตัวอย่าง)', unit: 'ม.', category: 'LAN', cost_ref: 9, price_ref: 18 }));
  ok(api(owner, 'POST', '/api/admin/portfolio', { service: 'cctv', title: 'งานตัวอย่าง', image: 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]).toString('base64') }));
  const has = (x, k) => JSON.stringify(x).includes('"' + k + '"');
  const t = ok(api(tech, 'GET', '/api/admin/products')), s = ok(api(sales, 'GET', '/api/admin/products')), k = ok(api(stock, 'GET', '/api/admin/products'));
  assert.ok(!has(t, 'cost_ref') && !has(t, 'price_ref') && !has(t, 'stock_value'));
  assert.ok(has(s, 'price_ref') && !has(s, 'cost_ref') && !has(s, 'last_cost'));
  assert.ok(has(k, 'cost_ref') && !has(k, 'price_ref'));
  const look = ok(api(tech, 'GET', '/api/admin/lookups'));
  assert.ok(!has(look, 'cost_ref') && !has(look, 'price_ref'));
  for (const p of ['/api/admin/quotes', '/api/admin/customers', '/api/admin/users', '/api/admin/settings', '/api/admin/audit', '/api/admin/export', '/api/admin/receipts'])
    assert.equal(api(tech, 'GET', p).status, 403, p);
  assert.equal(api(sales, 'GET', '/api/admin/users').status, 403);
  const pub = JSON.stringify(g.call('publicSite'));
  assert.doesNotMatch(pub, /cost|price|stock|balance|ต้นทุน|ราคา|คงเหลือ/i);
  assert.match(pub, /lh3\.googleusercontent\.com/);
});

test('sign-in: tokens, lockout, expiry, logout everywhere, forced change', () => {
  const { g, api, ok, owner, user } = boot();
  const tech = user('tech1', 'tech');
  assert.equal(api('', 'GET', '/api/admin/dashboard').status, 401);
  assert.equal(api(tech.slice(0, -2) + 'xx', 'GET', '/api/admin/dashboard').status, 401, 'bad signature');
  const [payload, sig] = tech.split('.');
  const forged = Buffer.from(JSON.stringify({ u: 1, v: 2, e: Date.now() * 2 })).toString('base64url') + '.' + sig;
  assert.equal(api(forged, 'GET', '/api/admin/users').status, 401, 'cannot become the owner');
  assert.deepEqual(ok(api('junk', 'GET', '/api/auth/me')), { signed_in: false });
  for (let i = 0; i < 5; i++) assert.equal(api('', 'POST', '/api/auth/login', { username: 'tech1', password: 'wrong-' + i }).status, 401);
  assert.equal(api('', 'POST', '/api/auth/login', { username: 'tech1', password: pwOf('tech1') }).status, 429, 'locked even with the right password');
  g.advance(16 * 60000);
  const again = ok(api('', 'POST', '/api/auth/login', { username: 'tech1', password: pwOf('tech1') })).token;
  ok(api(again, 'POST', '/api/auth/logout', {}));
  assert.equal(api(tech, 'GET', '/api/admin/dashboard').status, 401, 'logout ends the other device too');
  g.advance(4 * 24 * 3600000);
  assert.equal(api(owner, 'GET', '/api/admin/dashboard').status, 401, 'expired after 3 days');
  const fresh = ok(api('', 'POST', '/api/auth/login', { username: 'owner', password: PW })).token;
  const r = ok(api(fresh, 'POST', '/api/admin/users/2/reset', {}));
  assert.equal(api('', 'POST', '/api/auth/login', { username: 'tech1', password: pwOf('tech1') }).status, 401, 'old password gone');
  const t2 = ok(api('', 'POST', '/api/auth/login', { username: 'tech1', password: r.password })).token;
  const blocked = api(t2, 'GET', '/api/admin/products');
  assert.equal(blocked.status, 403); assert.equal(blocked.data.must_change, true);
  assert.equal(api(t2, 'POST', '/api/auth/password', { current: r.password, next: 'password123456' }).status, 400, 'easy password refused');
  const pass = g.ss.getSheetByName('_บัญชีผู้ใช้').getRange(2, 5).getValues()[0][0];
  assert.match(pass, /^pbkdf2\$1500\$/); assert.ok(!pass.includes(PW));
});

test('the sheet menu only works for an editor with the sheet open; web visitors can call only the entry points', () => {
  const { g } = boot();
  g.asVisitor();
  for (const fn of ['iniMenuSetup', 'iniMenuResetOwner', 'iniMenuOpenLimits', 'iniMenuLinks', 'iniMenuLink', 'iniMenuUnlink', 'onOpen'])
    assert.throws(() => g.run(fn), /เมนูในชีต|getUi/, fn);
  const src = fs.readdirSync(path.join(__dirname, '..', 'src')).filter(f => f.endsWith('.gs')).map(f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8')).join('\n');
  const callable = [...src.matchAll(/^(?:async\s+)?function\s+([\w$]+)/gm)].map(m => m[1]).filter(n => !n.endsWith('_')).sort();
  assert.deepEqual(callable, ['api', 'doGet', 'doPost', 'iniMenuLink', 'iniMenuLinks', 'iniMenuOpenLimits', 'iniMenuResetOwner', 'iniMenuSetup', 'iniMenuUnlink', 'onOpen', 'publicSite', 'publicSurvey']);
  assert.equal(g.run('doGet', { parameter: { page: 'admin' } }).file, 'Admin');
  assert.equal(g.run('doGet', { parameter: {} }).file, 'Site');
  assert.equal(g.run('doGet', { parameter: { page: '../x' } }).file, 'Site');
});

test('text stays text in the company sheet (phones, codes that look like dates, formulas)', () => {
  const { g, api, ok, owner } = boot();
  const id = ok(api(owner, 'POST', '/api/admin/customers', { name: '+ตัวอย่าง', contact: '1-2', address: '2026-01-02T10:00', note: '@mention', phone: '0812345678', tax_id: '0105559999999' })).id;
  const c = ok(api(owner, 'GET', '/api/admin/customers')).find(x => x.id === id);
  assert.deepEqual([c.name, c.contact, c.address, c.note, c.phone, c.tax_id], ['+ตัวอย่าง', '1-2', '2026-01-02T10:00', '@mention', '0812345678', '0105559999999']);
  const sh = g.tab('ลูกค้า');
  assert.equal(typeof sh.raw(2, 5), 'object', '"1-2" kept as text, not turned into a date');
  assert.equal(sh.raw(2, 6), '0812345678'); assert.equal(sh._fmt['2,6'], '@');
});

test('template limits: 300 quotations are not a wall once the sheet is opened up', () => {
  const g = createFakeGas({ quiet: true });
  g.asEditor();
  g.run('ensureTabs_');
  const sh = g.tab('ทะเบียนราคา');
  for (let i = 0; i < 300; i++) sh._data[i + 1] = ['QT-2601-' + String(i + 1).padStart(4, '0'), { date: '2026-01-05' }, 'ลูกค้าตัวอย่าง', '', 'ยกเลิก', sh._data[i + 1] ? sh._data[i + 1][5] : '', 0.07, sh._data[i + 1] ? sh._data[i + 1][7] : ''];
  g.call('createUser_', { role: 'owner', username: 'x' }, { username: 'owner', role: 'owner', password: PW, mustChange: false });
  g.asVisitor();
  const api = (t, m, p, b) => g.call('api', m, p, b === undefined ? null : b, t || '');
  const tok = api('', 'POST', '/api/auth/login', { username: 'owner', password: PW }).data.token;
  const cust = api(tok, 'POST', '/api/admin/customers', { name: 'ลูกค้า (ตัวอย่าง)' }).data.id;
  const q = api(tok, 'POST', '/api/admin/quotes', { customer_id: cust }).data.id;
  const bad = api(tok, 'PUT', '/api/admin/quotes/' + q, { lines: [{ description: 'ค่าแรง', unit: 'งาน', qty: 1, unit_price: 100 }] });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /ขยายชีต/);
  g.asEditor(); g.run('iniMenuOpenLimits'); g.asVisitor();
  assert.match(g.ui.alerts.at(-1)[1], /รายการราคา!A2:A → ทะเบียนราคา ถึงแถว 1000/);
  assert.equal(api(tok, 'PUT', '/api/admin/quotes/' + q, { lines: [{ description: 'ค่าแรง', unit: 'งาน', qty: 1, unit_price: 100 }] }).status, 200);
  assert.equal(g.tab('Dashboard').raw(5, 2), "=COUNTA('ทะเบียนราคา'!A2:A)");
  assert.equal(g.tab('ใบเสนอราคา').raw(9, 1), "=IF(B2=\"\",\"\",IFNA(FILTER('รายการราคา'!B2:F,'รายการราคา'!A2:A=B2),\"\"))");
  g.asEditor(); g.run('iniMenuOpenLimits');
  assert.match(g.ui.alerts.at(-1)[1], /ไม่มีช่วงที่ต้องขยาย/, 'running it again changes nothing');
});

test('a moved or inserted column in the company sheet stops the system instead of writing into the wrong column', () => {
  const { g, api, ok, owner } = boot();
  ok(api(owner, 'POST', '/api/admin/customers', { name: 'ลูกค้า (ตัวอย่าง)' }));
  const sh = g.tab('ลูกค้า');
  const row1 = sh._data[0].slice();
  sh._data[0].splice(2, 0, 'คอลัมน์ใหม่');                       // someone inserts a column at C
  const r = api(owner, 'GET', '/api/admin/customers');
  assert.equal(r.status, 500); assert.match(r.data.error, /แท็บ "ลูกค้า" คอลัมน์ C .*อย่าย้าย/);
  assert.equal(api(owner, 'POST', '/api/admin/customers', { name: 'อีกราย' }).status, 500, 'nothing written');
  sh._data[0] = row1;
  assert.equal(ok(api(owner, 'GET', '/api/admin/customers')).length, 1, 'works again once the column is back');
  // a "(ระบบ)" column the company already uses for something else is never overwritten
  g.tab('ทะเบียนราคา')._data[0][14] = 'โน้ตของฝ่ายบัญชี';
  g.asEditor(); assert.throws(() => g.run('iniMenuSetup'), /คอลัมน์ O มีหัว "โน้ตของฝ่ายบัญชี"/); g.asVisitor();
  assert.equal(g.tab('ทะเบียนราคา')._data[0][14], 'โน้ตของฝ่ายบัญชี');
});

test('PDF: made through a temporary Google Doc that is removed again; works without the Drive service too', () => {
  for (const noDriveService of [false, true]) {
    const g = createFakeGas({ quiet: true, noDriveService });
    g.asEditor(); g.run('iniMenuSetup'); g.asVisitor();
    const pw = /รหัสใช้ครั้งเดียว: (\S+)/.exec(g.ui.alerts[0][1])[1];
    const api = (t, m, p, b) => g.call('api', m, p, b === undefined ? null : b, t || '');
    let t = api('', 'POST', '/api/auth/login', { username: 'owner', password: pw }).data.token;
    t = api(t, 'POST', '/api/auth/password', { current: pw, next: PW }).data.token;
    const c = api(t, 'POST', '/api/admin/customers', { name: 'ลูกค้า (ตัวอย่าง)' }).data.id;
    const q = api(t, 'POST', '/api/admin/quotes', { customer_id: c, lines: [{ description: 'ค่าแรง', unit: 'งาน', qty: 1, unit_price: 500 }] }).data.id;
    const r = api(t, 'POST', `/api/admin/quotes/${q}/pdf`, {});
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const all = [...g.files.values()];
    assert.equal(all.filter(f => f.imported).length, 0, 'temporary Doc removed');
    const pdf = all.find(f => r.data.url.includes(f.id));
    assert.equal(pdf.getMimeType(), 'application/pdf'); assert.equal(pdf.getName(), q + ' (ร่าง).pdf');
  }
});

test('linked to the server version: one-time pairing, signed pushes only, the sheet\'s own pages step aside', () => {
  const crypto = require('crypto');
  const EXEC = 'https://script.google.com/macros/s/AKfycbTESTtestTESTtestTESTtest0123456789/exec';
  const g = createFakeGas({ quiet: true, execUrl: EXEC });
  g.asEditor(); g.run('iniMenuSetup'); g.run('iniMenuLink'); g.asVisitor();
  const dlg = g.ui.dialogs.at(-1).html, code = /var code="([A-Z0-9-]+)"/.exec(dlg)[1];
  assert.match(dlg, new RegExp('value="' + EXEC.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '"'), 'the web-app link is filled in');
  const post = body => JSON.parse(g.run('doPost', { postData: { contents: JSON.stringify(body) } }).getContent());
  const pair = c => post({ payload: JSON.stringify({ action: 'pair', code: c, server: 'https://inidea-network.onrender.com', ts: Date.now() }) });
  assert.match(pair('WRONG-CODE').error, /ไม่ถูกต้อง/);
  const ok = pair(code.toLowerCase());
  assert.equal(ok.ok, true); assert.ok(ok.secret.length >= 40); assert.match(ok.sheet, /IN IDEA NETWORK/);
  assert.match(pair(code).error, /หมดอายุหรือใช้ไปแล้ว/, 'a code works once');
  // signed push of two tabs
  let t = Date.parse('2026-11-29T03:00:00Z');
  const send = (tabs, { secret = ok.secret, ts = ++t } = {}) => { const payload = JSON.stringify({ action: 'sync', ts, tabs }); return post({ payload, sig: crypto.createHmac('sha256', secret).update(payload).digest('hex') }); };
  const products = [{ id: 'LAN-0001', name: 'สาย LAN (ตัวอย่าง)', unit: 'เมตร', reorder_point: 100, category: 'LAN', brand: '', model: '', spec: '', supplier_id: '', cost_ref: 9, price_ref: 18, inactive: '' }];
  const movements = [{ date: '2026-11-29', doc_no: 'RC-2611-0001', site_label: 'ยอดตั้งต้น', responsible: 'ตัวอย่าง', product_id: 'LAN-0001', type: 'รับเข้า', qty: 305, note: '', id: 'MV-000001', project_id: '', location_id: 'W-01', employee_id: '', supplier_id: '', unit_cost: 9, evidence: '' }];
  const r = send({ products, movements, locations: [{ id: 'W-01', name: 'คลังหลัก', address: '', keeper_id: '', note: '', inactive: '' }] });
  assert.deepEqual(r, { ok: true, written: { locations: 1, products: 1, movements: 1 } });
  const row = g.tab('สินค้า').getRange(2, 1, 1, 8).getValues()[0];
  assert.deepEqual([row[0], row[4], row[6], row[7]], ['LAN-0001', 305, 305, 'ปกติ'], 'formula columns stay formulas and agree');
  assert.equal(send({ products }, { secret: 'not-the-secret' }).error, 'ลายเซ็นไม่ถูกต้อง');
  assert.match(send({ products }, { ts: t - 5 }).error, /เก่าหรือส่งซ้ำ/, 'replay refused');
  assert.equal(send({ products: [] }).written.products, 0);
  assert.equal(g.tab('สินค้า').getRange(2, 1).getValues()[0][0], '', 'tab emptied when the server has no rows');
  assert.match(String(g.tab('สินค้า').raw(2, 5)), /^=IF\(A2=""/, 'and the template formula is still there');
  // the script's own web pages point to the server; nothing is written here any more
  assert.match(g.run('doGet', { parameter: { page: 'admin' } }).html, /ระบบย้ายไปอยู่ที่เว็บไซต์ของบริษัทแล้ว.*onrender\.com\/admin/s);
  assert.equal(g.call('api', 'POST', '/api/auth/login', { username: 'owner', password: 'x' }, '').status, 410);
  assert.match(g.call('publicSurvey', { services: ['cctv'], name: 'x', phone: '0811111111', area: 'x', consent: true, elapsed: 5000 }).error, /ระบบย้ายไปที่/);
  g.asEditor(); g.run('iniMenuUnlink'); g.asVisitor();
  assert.equal(g.run('doGet', { parameter: {} }).file, 'Site', 'unlinked: the sheet version works again');
  assert.match(send({ products }).error, /ไม่ได้เชื่อม/);
});

test('team structure in ทีมงาน G:H, heads approve only their ลูกทีม, people pages with the same numbers as the server version', () => {
  const { g, api, ok, owner, user } = boot();
  const emp = (name, extra) => ok(api(owner, 'POST', '/api/admin/employees', Object.assign({ name, duty: 'ช่างติดตั้ง' }, extra || {}))).id;
  const eHead = emp('หัวหน้า เอ (ตัวอย่าง)', { level: 'หัวหน้า' }), eSub = emp('ลูกทีม บี (ตัวอย่าง)'), eOther = emp('ช่าง ซี (ตัวอย่าง)'), eSales = emp('ขาย ดี (ตัวอย่าง)');
  const team = g.tab('ทีมงาน');
  assert.deepEqual(team._data[0].slice(6, 8), ['ระดับ (ระบบ)', 'หัวหน้า (ระบบ)'], 'the new "(ระบบ)" headers arrive with the first write');
  assert.equal(api(owner, 'PUT', '/api/admin/employees/' + eSub, { name: 'ลูกทีม บี (ตัวอย่าง)', level: 'ลูกน้อง', lead_id: eOther }).status, 400, 'the head must be a หัวหน้า');
  ok(api(owner, 'PUT', '/api/admin/employees/' + eSub, { name: 'ลูกทีม บี (ตัวอย่าง)', duty: 'ช่างติดตั้ง', level: 'ลูกน้อง', lead_id: eHead }));
  assert.deepEqual(rowsOf(g, 'ทีมงาน').find(x => x.v[0] === eSub).v.slice(6, 8), ['ลูกน้อง', eHead]);
  const down = api(owner, 'PUT', '/api/admin/employees/' + eHead, { name: 'หัวหน้า เอ (ตัวอย่าง)', level: 'ลูกน้อง' });
  assert.equal(down.status, 409); assert.match(down.data.error, /ลูกทีม 1 คน/);
  const head = user('head1', 'tech', eHead), sub = user('sub1', 'tech', eSub), other = user('other1', 'tech', eOther), sales = user('sales1', 'sales', eSales);
  const admin = user('admin1', 'admin', '');
  const meH = ok(api(head, 'GET', '/api/auth/me')), meS = ok(api(sub, 'GET', '/api/auth/me'));
  assert.equal(meH.user.is_head, true); assert.ok(meH.perms.indexOf('team:lead') >= 0);
  assert.equal(meS.user.lead_name, 'หัวหน้า เอ (ตัวอย่าง)'); assert.ok(meS.perms.indexOf('team:lead') < 0);
  // a customer, a late job for the ลูกทีม, stock to ask for
  const c = ok(api(owner, 'POST', '/api/admin/customers', { name: 'ลูกค้า (ตัวอย่าง)' })).id;
  const p = ok(api(owner, 'POST', '/api/admin/projects', { customer_id: c, name: 'งาน LAN (ตัวอย่าง)', owner_id: eSub, start_date: '2020-01-01', due_date: '2020-01-31', status: 'กำลังติดตั้ง' })).id;
  const cable = ok(api(owner, 'POST', '/api/admin/products', { name: 'สาย LAN (ตัวอย่าง)', unit: 'เมตร', category: 'LAN', cost_ref: 9, price_ref: 18 })).id;
  ok(api(owner, 'POST', '/api/admin/receipts', { source: 'opening', location_id: 'W-01', lines: [{ product_id: cable, qty: 100, unit_cost: 9 }] }));
  const ask = t => ok(api(t, 'POST', '/api/admin/requisitions', { project_id: p, location_id: 'W-01', lines: [{ product_id: cable, qty: 5 }] })).id;
  const r1 = ask(sub), r2 = ask(head), r3 = ask(other);
  assert.deepEqual(ok(api(head, 'GET', '/api/admin/requisitions')).map(r => r.id).sort(), [r1, r2].sort(), 'own + ลูกทีม, not someone else\'s');
  assert.equal(ok(api(head, 'GET', '/api/admin/requisitions/' + r1)).can_approve, true);
  assert.equal(api(head, 'GET', '/api/admin/requisitions/' + r3).status, 404);
  assert.equal(api(head, 'POST', '/api/admin/requisitions/' + r3 + '/approve', {}).status, 403);
  assert.equal(api(head, 'POST', '/api/admin/requisitions/' + r2 + '/approve', {}).status, 403, 'not their own');
  assert.equal(api(sub, 'POST', '/api/admin/requisitions/' + r1 + '/approve', {}).status, 403);
  const home = ok(api(head, 'GET', '/api/admin/dashboard'));
  assert.equal(home.cards.team_pending, 1); assert.equal(home.team_pending[0].id, r1);
  const tv = ok(api(head, 'GET', '/api/admin/team'));
  assert.equal(tv.mine, true); assert.equal(tv.cards.people, 2); assert.equal(tv.cards.jobs_overdue, 1);
  assert.deepEqual(tv.pending.map(r => [r.id, r.can_approve]).sort(), [[r1, true], [r2, false]].sort());
  assert.doesNotMatch(JSON.stringify(tv), /sales_month|"net"|price|cost/);
  assert.equal(ok(api(head, 'POST', '/api/admin/requisitions/' + r1 + '/approve', {})).status, 'อนุมัติ');
  for (const pth of ['/api/admin/team', '/api/admin/exec']) assert.equal(api(sub, 'GET', pth).status, 403, pth);
  assert.equal(api(head, 'GET', '/api/admin/team?lead=' + eOther).status, 403);
  const my = ok(api(sub, 'GET', '/api/admin/my'));
  assert.equal(my.employee.lead.name, 'หัวหน้า เอ (ตัวอย่าง)'); assert.equal(my.jobs[0].id, p); assert.ok(my.jobs[0].days_late > 300);
  assert.equal(my.reqs[0].status, 'อนุมัติ'); assert.ok(!('quotes' in my) && !('sales_month' in my.cards));
  // sales closes a quotation this month → the overview counts it, the team table and the people without a team
  const q = ok(api(sales, 'POST', '/api/admin/quotes', { customer_id: c, lines: [{ description: 'ค่าแรงติดตั้ง', unit: 'จุด', qty: 4, unit_price: 1000, kind: 'ค่าแรง' }] })).id;
  ok(api(sales, 'POST', '/api/admin/quotes/' + q + '/status', { status: 'ส่งแล้ว' })); ok(api(sales, 'POST', '/api/admin/quotes/' + q + '/status', { status: 'อนุมัติ' }));
  assert.equal(ok(api(sales, 'GET', '/api/admin/my')).cards.sales_month, 4280);
  assert.equal(api(sales, 'GET', '/api/admin/exec').status, 403);
  const ex = ok(api(admin, 'GET', '/api/admin/exec'));
  assert.equal(ex.cards.sales_month, 4280); assert.equal(ex.cards.win_rate, 100); assert.equal(ex.cards.jobs_overdue, 1); assert.equal(ex.sales_6m[5].won, 4280);
  assert.ok(ex.cards.stock_value > 0); assert.equal(ex.cards.issued_cost_month, 0);
  assert.equal(ex.teams[0].head.id, eHead); assert.equal(ex.teams[0].size, 2);
  assert.deepEqual(ex.teams[1].names, ['ช่าง ซี (ตัวอย่าง)', 'ขาย ดี (ตัวอย่าง)']); assert.equal(ex.teams[1].sales_month, 4280);
  assert.equal(ex.top_customers[0].value, 4280); assert.equal(ex.overdue[0].id, p);
  assert.equal(ok(api(admin, 'GET', '/api/admin/team?lead=' + eHead)).pending.length, 1, 'the head\'s own request still waits for a manager');
});

test('survey revisions, geometry, field progress and BOQ quote share the project and preserve stock', () => {
  const {api,ok,owner,user}=boot(), tech=user('surveyor','tech'), path='/api/admin/surveys/';
  const customer_id=ok(api(owner,'POST','/api/admin/customers',{name:'ตัวอย่าง'})).id;
  const id=ok(api(owner,'POST','/api/admin/projects',{customer_id,name:'ตัวอย่างพื้นที่',system:'LAN'})).id;
  const pid=ok(api(owner,'POST','/api/admin/products',{name:'สายตัวอย่าง',category:'LAN',unit:'เมตร',price_ref:18})).id;
  const record=ok(api(tech,'GET',path+id));
  record.plan.points.push({label:'AP',x:2,y:1,z:2.5,progress:35});
  record.plan.materials.push({product_id:pid,qty:12});
  assert.equal(ok(api(tech,'PUT',path+id,record)).revision,1);
  assert.equal(api(tech,'PUT',path+id,record).status,409);
  record.revision=1; record.plan.points[0].z=9;
  assert.equal(api(tech,'PUT',path+id,record).status,400);
  assert.equal(ok(api(tech,'GET',path+id)).plan.points[0].progress,35);
  assert.equal(api(tech,'POST',path+id+'/quote',{revision:1}).status,403);
  const q=ok(api(owner,'POST',path+id+'/quote',{revision:1}));
  assert.equal(ok(api(owner,'POST',path+id+'/quote',{revision:1})).id,q.id);
  const quote=ok(api(owner,'GET','/api/admin/quotes/'+q.id));
  assert.equal(quote.project_id,id);assert.equal(quote.lines[0].qty,12);assert.equal(quote.lines[0].unit_price,18);
  assert.equal(ok(api(owner,'GET','/api/admin/products/'+pid)).balance,0);
});

test('restricted CFO records, monthly gaps, canvas revisions and project assessment',()=>{
  const {api,ok,owner,user}=boot(), path='/api/admin/cfo', tech=user('fielduser','tech');
  assert.equal(api(tech,'GET',path).status,403);
  const write=(kind,key,data,revision=0)=>api(owner,'PUT',path,{kind,key,data,revision});
  const cash={opening:500,received:100,paid:200};
  assert.equal(ok(write('cash','2026-08',cash)).revision,1);
  assert.equal(write('cash','2026-08',cash).status,409);
  assert.equal(write('cash','2026-10',{...cash,paid:-1}).status,400);
  ok(write('cash','2026-10',cash));
  const blocks=Array.from({length:9},(_,i)=>'ช่อง '+i);
  ok(write('canvas','company',{blocks}));
  const customer_id=ok(api(owner,'POST','/api/admin/customers',{name:'ตัวอย่าง'})).id;
  const id=ok(api(owner,'POST','/api/admin/projects',{customer_id,name:'ตัวอย่าง',system:'LAN'})).id;
  ok(write('review',id,{month:'2026-10',steps:[true,true,true,false,false],kpi:'งานแก้',unit:'จุด',direction:'lower',target:2,actual:1}));
  const report=ok(api(owner,'GET',path));
  assert.equal(report.history.at(-2).data,null);
  assert.equal(report.reviews[0].data.sop,60);
  assert.equal(report.reviews[0].data.passed,true);
  assert.equal(report.canvas.data.blocks.length,9);
  const vm=require('node:vm');
  const src=fs.readFileSync(require.resolve('../../app/public/assets/admin/views/cfo.js'),'utf8').replace(/^import .*$/mg,'').replace(/^export /mg,'');
  const forecast=vm.runInNewContext(src+'\nforecast');
  assert.equal(forecast(report.history,0,0).length,0);
  const history=['2026-10','2026-11','2026-12'].map(month=>({month,data:cash}));
  const projection=forecast(history,10,-25);
  assert.equal(projection[0].month,'2027-01');assert.equal(projection[2].data.balance,280);
});

test('invalid quotation lines leave the draft header, numbering and old lines intact',()=>{
  const {api,ok,owner}=boot(), path='/api/admin/quotes';
  const customer_id=ok(api(owner,'POST','/api/admin/customers',{name:'QA ตัวอย่าง'})).id;
  const line={description:'รายการทดสอบ',qty:1,unit_price:10};
  const bad={...line,qty:-1};
  assert.equal(api(owner,'POST',path,{customer_id,lines:[line,bad]}).status,400);
  assert.equal(ok(api(owner,'GET',path)).length,0);
  const id=ok(api(owner,'POST',path,{customer_id,note:'เดิม',lines:[line]})).id;
  assert.equal(api(owner,'PUT',path+'/'+id,{note:'ใหม่',lines:[bad]}).status,400);
  const q=ok(api(owner,'GET',path+'/'+id));
  assert.equal(q.note,'เดิม');
  assert.equal(q.lines[0].qty,1);
  assert.equal(api(owner,'PUT',path+'/'+id,{lines:[{...line,qty:0.0001}]}).status,400);
});

test('inventory quantities rounded to zero cannot create receipts or requisitions',()=>{
  const {api,ok,owner}=boot();
  const product_id=ok(api(owner,'POST','/api/admin/products',{name:'QA ตัวอย่าง',unit:'เมตร',category:'LAN'})).id;
  const customer_id=ok(api(owner,'POST','/api/admin/customers',{name:'QA ตัวอย่าง'})).id;
  const project_id=ok(api(owner,'POST','/api/admin/projects',{customer_id,name:'QA ตัวอย่าง',system:'LAN'})).id;
  const body={source:'opening',project_id,location_id:'W-01',lines:[{product_id,qty:0.0001}]};
  assert.equal(api(owner,'POST','/api/admin/receipts',body).status,400);
  assert.equal(api(owner,'POST','/api/admin/requisitions',body).status,400);
  assert.equal(ok(api(owner,'GET','/api/admin/receipts')).length,0);
  assert.equal(ok(api(owner,'GET','/api/admin/requisitions')).length,0);
});

test('repeat BOQ conversion keeps the original quote after its note changes',()=>{
  const {api,ok,owner,g}=boot();
  const customer_id=ok(api(owner,'POST','/api/admin/customers',{name:'QA ตัวอย่าง'})).id;
  const project=ok(api(owner,'POST','/api/admin/projects',{customer_id,name:'QA ตัวอย่าง',system:'LAN'})).id;
  const product_id=ok(api(owner,'POST','/api/admin/products',{name:'QA ตัวอย่าง',category:'LAN',unit:'เมตร'})).id;
  const path='/api/admin/surveys/'+project;
  const record=ok(api(owner,'GET',path));
  record.plan.materials.push({product_id,qty:1});
  const revision=ok(api(owner,'PUT',path,record)).revision;
  const q=ok(api(owner,'POST',path+'/quote',{revision}));
  ok(api(owner,'PUT','/api/admin/quotes/'+q.id,{note:'แก้หมายเหตุ'}));
  g.eval("CacheService.getScriptCache().put("+JSON.stringify('idem:quote:survey-quote-'+project+'-'+revision)+",'',1)");
  assert.equal(ok(api(owner,'POST',path+'/quote',{revision})).id,q.id);
});
