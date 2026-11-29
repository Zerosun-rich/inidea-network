// Team structure (หัวหน้า / ลูกน้อง) and the people pages over real HTTP: who sees which team, who may approve,
// and that money never reaches a role without price:view.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedMaster } from '../data/sample.js';
import { createUser } from '../src/domain/users.js';

const PW = 'Long-enough-pw-1';
async function start() {
  const db = openDb(':memory:'), m = seedMaster(db);
  for (const [u, role, i] of [['owner', 'owner', 0], ['manager', 'admin', 1], ['sales', 'sales', 2], ['stock', 'stock', 3], ['tech', 'tech', 4], ['tech2', 'tech', 5]])
    createUser(db, null, { username: u, role, employee_id: m.team[i], password: PW, mustChange: false });
  const server = http.createServer(createApp({ db, publicDir: fileURLToPath(new URL('../public', import.meta.url)), log: { log() {}, error() {} } }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (path, { method = 'GET', body, s } = {}) => {
    const h = {};
    if (body !== undefined) h['content-type'] = 'application/json';
    if (s) { h.cookie = s.cookie; h['x-csrf-token'] = s.csrf; }
    const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    let data = text; try { data = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, data, text };
  };
  const signIn = async username => {
    const x = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: PW }) });
    const d = await x.json();
    assert.equal(x.status, 200, username + ': ' + JSON.stringify(d));
    return { cookie: x.headers.get('set-cookie').split(';')[0], csrf: d.csrf, me: d };
  };
  const emp = (s, id, body) => req('/api/admin/employees/' + id, { method: 'PUT', s, body });
  return { db, m, req, signIn, emp, close: () => new Promise(r => server.close(r)) };
}
const E = (t, i) => t.m.team[i];
const base = (t, i, extra) => ({ name: ['ผู้ดูแลระบบ (ตัวอย่าง)', 'มานพ (ตัวอย่าง)', 'ศิริพร (ตัวอย่าง)', 'วิชัย (ตัวอย่าง)', 'ช่างต้น (ตัวอย่าง)', 'ช่างเอก (ตัวอย่าง)'][i], status: 'ใช้งาน', ...extra });

test('team structure: levels and heads are checked; a head with ลูกทีม cannot step down or leave', async () => {
  const t = await start();
  try {
    const owner = await t.signIn('owner'), tech = await t.signIn('tech');
    assert.equal((await t.emp(owner, E(t, 5), base(t, 5, { level: 'ลูกน้อง', lead_id: E(t, 4) }))).status, 400, 'the chosen head must be a หัวหน้า first');
    assert.equal((await t.emp(owner, E(t, 4), base(t, 4, { level: 'หัวหน้า', lead_id: E(t, 1) }))).status, 200);
    assert.equal(t.db.prepare('SELECT lead_id FROM employees WHERE id=?').get(E(t, 4)).lead_id, null, 'a head has no head');
    assert.equal((await t.emp(owner, E(t, 5), base(t, 5, { level: 'ลูกน้อง', lead_id: E(t, 4) }))).status, 200);
    assert.equal((await t.emp(owner, E(t, 5), base(t, 5, { level: 'ผู้บริหาร' }))).status, 400, 'unknown level');
    assert.equal((await t.emp(owner, E(t, 4), base(t, 4, { level: 'ลูกน้อง', lead_id: E(t, 4) }))).status, 400, 'not your own head');
    const down = await t.emp(owner, E(t, 4), base(t, 4, { level: 'ลูกน้อง' }));
    assert.equal(down.status, 409); assert.match(down.data.error, /ลูกทีม 1 คน/);
    assert.equal((await t.emp(owner, E(t, 4), base(t, 4, { level: 'หัวหน้า', status: 'พ้นสภาพ' }))).status, 409);
    // editing without the new fields (an older page) keeps the structure
    assert.equal((await t.emp(owner, E(t, 5), { name: 'ช่างเอก (ตัวอย่าง)', duty: 'ช่างติดตั้ง', status: 'ใช้งาน' })).status, 200);
    assert.deepEqual({ ...t.db.prepare('SELECT level, lead_id FROM employees WHERE id=?').get(E(t, 5)) }, { level: 'ลูกน้อง', lead_id: E(t, 4) });
    assert.equal((await t.emp(tech, E(t, 5), base(t, 5, { level: 'หัวหน้า' }))).status, 403, 'only settings:edit changes the structure');
    // who am I: the head gets team:lead at once, the ลูกน้อง sees their head's name
    const meHead = (await t.req('/api/auth/me', { s: await t.signIn('tech') })).data, meSub = (await t.req('/api/auth/me', { s: await t.signIn('tech2') })).data;
    assert.equal(meHead.user.is_head, true); assert.ok(meHead.perms.includes('team:lead'));
    assert.equal(meSub.user.is_head, false); assert.equal(meSub.user.lead_name, 'ช่างต้น (ตัวอย่าง)'); assert.ok(!meSub.perms.includes('team:lead'));
    const list = (await t.req('/api/admin/employees', { s: await t.signIn('sales') })).data;
    assert.equal(list.find(e => e.id === E(t, 5)).lead_name, 'ช่างต้น (ตัวอย่าง)');
  } finally { await t.close(); }
});

test('a หัวหน้า sees and approves only their ลูกทีม\'s requisitions; the stock keeper then issues', async () => {
  const t = await start();
  try {
    const owner = await t.signIn('owner');
    await t.emp(owner, E(t, 4), base(t, 4, { level: 'หัวหน้า' }));
    await t.emp(owner, E(t, 5), base(t, 5, { level: 'ลูกน้อง', lead_id: E(t, 4) }));
    const head = await t.signIn('tech'), sub = await t.signIn('tech2'), stock = await t.signIn('stock');
    const ask = s => t.req('/api/admin/requisitions', { method: 'POST', s, body: { project_id: t.m.p1, location_id: t.m.w1, lines: [{ product_id: t.m.ids[0], qty: 5 }] } });
    const r1 = (await ask(sub)).data.id, r2 = (await ask(head)).data.id;
    assert.deepEqual((await t.req('/api/admin/requisitions', { s: head })).data.map(r => r.id).sort(), [r1, r2].sort(), 'own + ลูกทีม');
    assert.deepEqual((await t.req('/api/admin/requisitions', { s: sub })).data.map(r => r.id), [r1], 'a ลูกน้อง sees only their own');
    assert.equal((await t.req('/api/admin/requisitions/' + r2, { s: sub })).status, 404);
    const d1 = (await t.req('/api/admin/requisitions/' + r1, { s: head })).data;
    assert.equal(d1.can_approve, true);
    assert.equal((await t.req('/api/admin/requisitions/' + r2, { s: head })).data.can_approve, false, 'not their own');
    assert.equal((await t.req(`/api/admin/requisitions/${r2}/approve`, { method: 'POST', s: head, body: {} })).status, 403);
    assert.equal((await t.req(`/api/admin/requisitions/${r1}/approve`, { method: 'POST', s: sub, body: {} })).status, 403, 'a ลูกน้อง cannot approve');
    const home = (await t.req('/api/admin/dashboard', { s: head })).data;
    assert.equal(home.cards.team_pending, 1); assert.equal(home.team_pending[0].id, r1);
    assert.equal((await t.req(`/api/admin/requisitions/${r1}/approve`, { method: 'POST', s: head, body: {} })).data.status, 'อนุมัติ');
    assert.equal((await t.req(`/api/admin/requisitions/${r1}/issue`, { method: 'POST', s: stock, body: {} })).data.status, 'จ่ายแล้ว');
    // once the ลูกน้อง leaves the team, the head no longer approves for them
    const r3 = (await ask(sub)).data.id;
    await t.emp(owner, E(t, 5), base(t, 5, { level: 'ลูกน้อง', lead_id: '' }));
    assert.equal((await t.req(`/api/admin/requisitions/${r3}/reject`, { method: 'POST', s: head, body: { reason: 'ทดสอบ' } })).status, 403);
    assert.equal((await t.req('/api/admin/requisitions/' + r3, { s: head })).status, 404);
  } finally { await t.close(); }
});

test('people pages: ทีมของฉัน for heads, งานของฉัน for everyone, ภาพรวมผู้บริหาร for owner/manager — no money without price:view', async () => {
  const t = await start();
  try {
    const owner = await t.signIn('owner');
    await t.emp(owner, E(t, 4), base(t, 4, { level: 'หัวหน้า' }));
    await t.emp(owner, E(t, 5), base(t, 5, { level: 'ลูกน้อง', lead_id: E(t, 4) }));
    // a late job for the ลูกน้อง and a job for the head
    t.db.prepare("UPDATE projects SET owner_id=?, due_date='2020-01-31', status='กำลังติดตั้ง' WHERE id=?").run(E(t, 5), t.m.p1);
    t.db.prepare('UPDATE projects SET owner_id=? WHERE id=?').run(E(t, 4), t.m.p2);
    const head = await t.signIn('tech'), sub = await t.signIn('tech2'), sales = await t.signIn('sales'), manager = await t.signIn('manager');
    await t.req('/api/admin/requisitions', { method: 'POST', s: sub, body: { project_id: t.m.p1, location_id: t.m.w1, lines: [{ product_id: t.m.ids[1], qty: 2 }] } });
    // sales closes a quotation this month
    const q = (await t.req('/api/admin/quotes', { method: 'POST', s: sales, body: { customer_id: t.m.c2, project_id: t.m.p2 } })).data.id;
    await t.req('/api/admin/quotes/' + q, { method: 'PUT', s: sales, body: { lines: [{ description: 'ค่าแรงติดตั้ง', unit: 'จุด', qty: 4, unit_price: 1000, kind: 'ค่าแรง' }] } });
    await t.req(`/api/admin/quotes/${q}/status`, { method: 'POST', s: sales, body: { status: 'ส่งแล้ว' } });
    await t.req(`/api/admin/quotes/${q}/status`, { method: 'POST', s: sales, body: { status: 'อนุมัติ' } });

    for (const p of ['/api/admin/team', '/api/admin/exec']) assert.equal((await t.req(p, { s: sub })).status, 403, p);
    assert.equal((await t.req('/api/admin/exec', { s: head })).status, 403);
    assert.equal((await t.req('/api/admin/exec', { s: sales })).status, 403);

    const tv = await t.req('/api/admin/team', { s: head });
    assert.equal(tv.status, 200);
    assert.equal(tv.data.mine, true); assert.equal(tv.data.cards.members, 1); assert.equal(tv.data.cards.people, 2);
    assert.deepEqual(tv.data.members.map(x => [x.name, x.head]), [['ช่างต้น (ตัวอย่าง)', true], ['ช่างเอก (ตัวอย่าง)', false]]);
    assert.equal(tv.data.cards.jobs_open, 2); assert.equal(tv.data.cards.jobs_overdue, 1);
    assert.equal(tv.data.pending.length, 1); assert.equal(tv.data.pending[0].can_approve, true);
    assert.equal(tv.data.jobs[0].overdue, true); assert.ok(tv.data.jobs[0].days_late > 300);
    assert.doesNotMatch(tv.text, /sales_month|"net"|price|cost/, 'a technician head sees no money');
    assert.equal((await t.req('/api/admin/team?lead=' + E(t, 4), { s: head })).status, 200);
    assert.equal((await t.req('/api/admin/team?lead=' + E(t, 2), { s: head })).status, 403, 'only executives open another team');

    const my = (await t.req('/api/admin/my', { s: sub })).data;
    assert.equal(my.employee.lead.name, 'ช่างต้น (ตัวอย่าง)');
    assert.equal(my.cards.jobs_open, 1); assert.equal(my.cards.jobs_overdue, 1); assert.equal(my.cards.reqs_pending, 1);
    assert.equal(my.jobs[0].id, t.m.p1); assert.equal(my.reqs.length, 1);
    assert.ok(!('quotes' in my) && !('leads' in my) && !('sales_month' in my.cards));
    const mySales = (await t.req('/api/admin/my', { s: sales })).data;
    assert.equal(mySales.cards.sales_month, 4280); assert.deepEqual(mySales.quotes, []); assert.deepEqual(mySales.leads, []);

    const ex = await t.req('/api/admin/exec', { s: manager });
    assert.equal(ex.status, 200);
    const c = ex.data.cards;
    assert.equal(c.sales_month, 4280); assert.equal(c.won_month, 1); assert.equal(c.win_rate, 100); assert.equal(c.answered_90, 1);
    assert.equal(c.jobs_open, 2); assert.equal(c.jobs_overdue, 1); assert.equal(c.req_pending, 1);
    assert.ok(c.stock_value > 0); assert.equal(ex.data.sales_6m.length, 6); assert.equal(ex.data.sales_6m[5].won, 4280);
    assert.deepEqual(ex.data.pipeline.map(p => p.count), [0, 0, 1, 1, 0], 'the accepted quotation moved P2 to รอติดตั้ง');
    const [team, loose] = ex.data.teams;
    assert.equal(team.head.id, E(t, 4)); assert.equal(team.size, 2); assert.equal(team.jobs_overdue, 1); assert.equal(team.reqs_pending, 1);
    assert.equal(loose.head, null); assert.deepEqual(loose.names, ['ศิริพร (ตัวอย่าง)', 'วิชัย (ตัวอย่าง)'], 'owners / managers are not "without a team"');
    assert.equal(loose.sales_month, 4280);
    assert.equal(ex.data.top_customers[0].value, 4280); assert.equal(ex.data.overdue[0].id, t.m.p1);
    assert.equal((await t.req('/api/admin/team?lead=' + E(t, 4), { s: manager })).data.pending[0].can_approve, true);
    assert.equal((await t.req('/api/admin/team?lead=' + E(t, 2), { s: manager })).status, 404, 'not a head');
  } finally { await t.close(); }
});
