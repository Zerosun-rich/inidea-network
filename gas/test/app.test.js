// The new web app's two routes (App.gs): /api/app/home and /api/app/projects/:id/progress, on the demo company sheet.
// Run: node --test test/app.test.js
'use strict';
const test = require('node:test');
const assert = require('assert/strict');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');

function boot() {
  const g = createFakeGas({ quiet: true });
  const ids = JSON.parse(seedDemo(g) || '{}');
  const api = (token, method, p, body) => g.call('api', method, p, body === undefined ? null : body, token || '');
  const login = u => { const r = api('', 'POST', '/api/auth/login', { username: u, password: DEMO_PASSWORD }); assert.equal(r.status, 200, u + ': ' + JSON.stringify(r.data)); return r.data.token; };
  return { g, ids, api, login };
}

test('home: one call per screen, shaped by the account (executive, head, ลูกน้อง, sales)', () => {
  const { api, login } = boot();
  const owner = api(login('owner'), 'GET', '/api/app/home');
  assert.equal(owner.status, 200);
  const O = owner.data;
  assert.ok(O.exec && O.exec.cards && O.exec.sales_6m.length === 6, 'executive overview');
  assert.ok(O.dash.cards && O.my.cards, 'dashboard + my work');
  assert.ok(Array.isArray(O.approvals) && O.approvals.length >= 2, 'owner sees every requisition waiting');
  assert.ok(O.exec.cards.stock_value > 0, 'owner sees stock value at cost');
  assert.equal(O.me.user.username, 'owner');

  const tech2 = api(login('tech2'), 'GET', '/api/app/home').data;
  assert.equal(tech2.exec, undefined, 'a technician gets no executive overview');
  assert.equal(tech2.approvals, undefined, 'and no approval inbox');
  assert.ok(tech2.my.jobs.some(j => j.id === 'P-0001' && j.overdue), 'their overdue job');
  assert.equal(tech2.my.employee.lead.name, 'ช่างต้น (ตัวอย่าง)', 'their หัวหน้า');
  assert.doesNotMatch(JSON.stringify(tech2), /cost_ref|price_ref|unit_cost|stock_value|"net"/, 'no money for a technician');

  const head = api(login('tech'), 'GET', '/api/app/home').data;
  assert.ok(head.team && head.team.members.length === 2, 'a หัวหน้า gets their team');
  assert.deepEqual(head.approvals.map(r => r.requester_name), ['ช่างเอก (ตัวอย่าง)'], 'and only their ลูกทีม\'s requisitions to approve');

  const sales = api(login('sales'), 'GET', '/api/app/home').data;
  assert.equal(sales.exec, undefined);
  assert.ok(sales.my.quotes.length >= 1 && sales.my.quotes[0].net > 0, 'sales sees their quotations with prices');
  assert.doesNotMatch(JSON.stringify(sales), /cost_ref|unit_cost|stock_value/, 'never cost');

  assert.equal(api('', 'GET', '/api/app/home').status, 401, 'signed in only');
});

test('field progress: one step at a time, only by the person on the job, their หัวหน้า or crm:edit', () => {
  const { g, api, login } = boot();
  const status = () => g.call('getProject_', 'P-0001').status;
  const move = (t, st) => api(t, 'POST', '/api/app/projects/P-0001/progress', { status: st });
  assert.equal(status(), 'รอติดตั้ง');
  const tech2 = login('tech2'), head = login('tech'), stock = login('stock');
  assert.equal(move(stock, 'กำลังติดตั้ง').status, 403, 'not their job, no crm:edit');
  assert.equal(move(tech2, 'ส่งมอบ').status, 409, 'no skipping a step');
  assert.equal(move(tech2, 'ยกเลิก').status, 409, 'no cancelling from the app');
  assert.equal(move(tech2, 'xx').status, 400);
  assert.equal(move(tech2, 'กำลังติดตั้ง').status, 200, 'the person on the job');
  assert.equal(status(), 'กำลังติดตั้ง');
  assert.ok(g.call('getProject_', 'P-0001').start_date, 'start date filled in when work starts');
  assert.equal(move(head, 'ส่งมอบ').status, 200, 'their หัวหน้า');
  assert.equal(status(), 'ส่งมอบ');
  assert.equal(move(head, 'กำลังติดตั้ง').status, 409, 'no going back from the app');
  assert.ok(g.call('rows_', 'audit').some(a => a.action === 'อัปเดตงาน (แอป)' && a.detail === 'กำลังติดตั้ง → ส่งมอบ'), 'audited');
});
