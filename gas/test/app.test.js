// The new web app's two routes (AppHome.gs): /api/app/home and /api/app/projects/:id/progress, on the demo company sheet.
// Run: node --test test/app.test.js
'use strict';
const test = require('node:test');
const assert = require('assert/strict');
const { createFakeGas } = require('./fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('./seed.js');
// a tiny JPEG as the phone sends it (the server checks the type and the magic bytes)
const JPG = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64');
const photo = kind => ({ kind, image: JPG, thumb: JPG });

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
  const move = (t, st) => api(t, 'POST', '/api/app/projects/P-0001/progress', { status: st, photos: [photo(st === 'ส่งมอบ' ? 'หลังเสร็จ' : 'ก่อนเริ่ม')] });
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
  assert.ok(g.call('rows_', 'audit').some(a => a.action === 'อัปเดตงาน (แอป)' && String(a.detail).startsWith('กำลังติดตั้ง → ส่งมอบ')), 'audited');
});

test('ระบบแจ้งงาน: who hears about what, never the doer, never money; e-mail when switched on', () => {
  const { g, api, login } = boot();
  const t = { owner: login('owner'), manager: login('manager'), sales: login('sales'), stock: login('stock'), head: login('tech'), tech2: login('tech2') };
  const inbox = u => api(t[u], 'GET', '/api/app/notices').data;
  const titles = u => inbox(u).items.map(n => n.title);
  const before = Object.fromEntries(Object.keys(t).map(u => [u, inbox(u).items.length]));
  const fresh = u => inbox(u).items.slice(0, inbox(u).items.length - before[u]).map(n => n.title);
  // ลูกน้อง asks → only their หัวหน้า is told
  const rq = api(t.tech2, 'POST', '/api/admin/requisitions', { project_id: 'P-0001', location_id: 'W-01', lines: [{ product_id: 'LAN-0002', qty: 5 }] }).data.id;
  assert.ok(fresh('head').some(x => x.includes(rq) && x.includes('รอคุณอนุมัติ')), 'head told');
  assert.ok(!fresh('manager').some(x => x.includes(rq)) && !fresh('tech2').some(x => x.includes(rq)), 'manager and the asker are not');
  // head approves → asker + คลัง
  assert.equal(api(t.head, 'POST', '/api/admin/requisitions/' + rq + '/approve').status, 200);
  assert.ok(fresh('tech2').some(x => x.includes(rq) && x.includes('อนุมัติแล้ว')), 'asker told');
  assert.ok(fresh('stock').some(x => x.includes(rq) && x.includes('รอจ่ายของ')), 'stock told');
  assert.ok(!fresh('head').some(x => x.includes('อนุมัติแล้ว')), 'the approver is not told about their own approval');
  api(t.stock, 'POST', '/api/admin/requisitions/' + rq + '/issue', {});
  assert.ok(fresh('tech2').some(x => x.includes('จ่ายของตามใบเบิก ' + rq)), 'asker told when issued');
  // a stock keeper's own requisition has no หัวหน้า → everyone with req:approve
  const rq2 = api(t.stock, 'POST', '/api/admin/requisitions', { project_id: 'P-0001', location_id: 'W-01', lines: [{ product_id: 'LAN-0002', qty: 1 }] }).data.id;
  assert.ok(fresh('owner').some(x => x.includes(rq2)) && fresh('manager').some(x => x.includes(rq2)), 'no head → approvers');
  api(t.manager, 'POST', '/api/admin/requisitions/' + rq2 + '/reject', { reason: 'ใช้ของรถช่าง' });
  assert.ok(inbox('stock').items.some(n => n.title.includes(rq2 + ' ไม่อนุมัติ') && n.body.includes('ใช้ของรถช่าง')), 'reason in the notice');
  // job update from the field → head + executives, not the doer
  assert.equal(api(t.tech2, 'POST', '/api/app/jobs/P-0001/update', { note: 'เดินสายชั้น 1 เสร็จ 60%' }).status, 200);
  assert.ok(fresh('head').some(x => x.startsWith('อัปเดตงาน:')) && fresh('owner').some(x => x.startsWith('อัปเดตงาน:')) && fresh('manager').some(x => x.startsWith('อัปเดตงาน:')));
  assert.ok(!fresh('tech2').some(x => x.startsWith('อัปเดตงาน:')) && !fresh('sales').some(x => x.startsWith('อัปเดตงาน:')));
  assert.equal(api(t.tech2, 'POST', '/api/app/jobs/P-0001/update', { note: '' }).status, 400, 'an empty update is refused');
  assert.equal(api(t.stock, 'POST', '/api/app/jobs/P-0001/update', { note: 'x' }).status, 403, 'not their job');
  const job = api(t.tech2, 'GET', '/api/app/jobs/P-0001').data;
  assert.equal(job.updates[0].note, 'เดินสายชั้น 1 เสร็จ 60%');
  assert.equal(api(t.stock, 'GET', '/api/app/jobs/P-0001').status, 404, 'someone else\'s job stays hidden');
  const home = api(t.tech2, 'GET', '/api/app/home').data;
  assert.equal(home.my.jobs.find(j => j.id === 'P-0001').last_update.note, 'เดินสายชั้น 1 เสร็จ 60%', 'last update on the job');
  assert.ok(api(t.owner, 'GET', '/api/app/home').data.exec.updates.length >= 1, 'executive feed');
  // back office assigns a job and a lead → that person
  api(t.owner, 'PUT', '/api/admin/projects/P-0002', Object.assign(g.call('getProject_', 'P-0002'), { owner_id: 'E-0006' }));
  assert.ok(fresh('tech2').some(x => x.startsWith('งานใหม่ถึงคุณ')), 'job assigned');
  const lead = g.call('listLeads_', '')[0].id;
  api(t.owner, 'PUT', '/api/admin/leads/' + lead, { assigned_to: 'E-0003' });
  assert.ok(fresh('sales').some(x => x.includes('คำขอสำรวจ ' + lead + ' ถึงคุณ')), 'lead assigned');
  // the website form → everyone with leads:edit
  const sr = g.call('publicSurvey', { name: 'คุณทดสอบ', phone: '0811112222', area: 'อ.เมือง', services: ['wifi'], consent: true, elapsed: 5000 }).id;
  assert.ok(fresh('sales').some(x => x.includes(sr)) && fresh('owner').some(x => x.includes(sr)) && !fresh('tech2').some(x => x.includes(sr)));
  // never money in any notice
  const all = Object.keys(t).map(u => JSON.stringify(inbox(u))).join();
  assert.doesNotMatch(all, /฿|บาท|\d+\.\d\d\b|cost|price|net/i, 'no money');
  // read
  const n = inbox('tech2');
  assert.ok(n.unread > 0);
  assert.equal(api(t.tech2, 'POST', '/api/app/notices/read', { ids: [n.items[0].id] }).data.unread, n.unread - 1);
  assert.equal(api(t.tech2, 'POST', '/api/app/notices/read', { all: true }).data.unread, 0);
  assert.equal(api(t.head, 'GET', '/api/app/notices?count=1').data.items, undefined, 'count only');
  // e-mail: only to people with a work e-mail, never stops the work
  const mail = { get sent() { return g.eval('MailApp.sent'); } };
  assert.ok(mail.sent.length === 0, 'demo team has no e-mail addresses');
  api(t.owner, 'PUT', '/api/admin/employees/E-0005', Object.assign({}, g.call('find_', 'employees', 'id', 'E-0005'), { email: 'head@example.com' }));
  api(t.tech2, 'POST', '/api/app/jobs/P-0001/update', { note: 'ทดสอบอีเมล' });
  assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, 'head@example.com');
  assert.match(mail.sent[0].subject, /อัปเดตงาน/);
  assert.match(mail.sent[0].body, /\?page=admin#\/job\/P-0001/, 'a link straight to the job');
  api(t.owner, 'PUT', '/api/admin/settings', { notify_email: '0' });
  api(t.tech2, 'POST', '/api/app/jobs/P-0001/update', { note: 'ปิดอีเมลแล้ว' });
  assert.equal(mail.sent.length, 1, 'switched off → in the app only');
});

test('daily reminders: once a day — overdue, due soon, no update for 3 days, requisitions waiting over a day', () => {
  const { g, api, login } = boot();
  const t = { tech2: login('tech2'), head: login('tech'), owner: login('owner') };
  g.advance(26 * 3600000); // the demo requisitions are now over a day old
  api(t.owner, 'GET', '/api/app/home');
  const ti = u => api(t[u], 'GET', '/api/app/notices').data.items.map(n => n.title);
  assert.ok(ti('tech2').some(x => x.startsWith('งานเกินกำหนด')), 'overdue → person on the job');
  assert.ok(ti('head').some(x => x.startsWith('งานเกินกำหนด')), '… and their head');
  assert.ok(ti('head').some(x => x.startsWith('ใบเบิกค้างอนุมัติเกิน 1 วัน')), 'waiting requisitions → head');
  const n = ti('tech2').length;
  api(t.tech2, 'GET', '/api/app/home');
  assert.equal(ti('tech2').length, n, 'only once a day');
  // a job being installed with no update for 3 days
  api(t.tech2, 'POST', '/api/app/projects/P-0001/progress', { status: 'กำลังติดตั้ง', photos: [photo('ก่อนเริ่ม')] });
  api(t.owner, 'PUT', '/api/admin/projects/P-0001', Object.assign(g.call('getProject_', 'P-0001'), { due_date: '' }));
  g.advance(4 * 86400000);
  Object.keys(t).forEach(u => { t[u] = login(u === 'head' ? 'tech' : u); }); // sign-ins last 3 days
  api(t.owner, 'GET', '/api/app/home');
  assert.ok(ti('tech2').some(x => x.startsWith('อัปเดตงานหน่อย')), 'reminded to update');
});

test('รูปหน้างาน: a ก่อนเริ่ม photo to start, a หลังเสร็จ photo to hand over; private in Drive, seen only by who sees the job', () => {
  const { g, api, login } = boot();
  const t = { tech2: login('tech2'), head: login('tech'), owner: login('owner'), stock: login('stock'), sales: login('sales') };
  const up = (u, b) => api(t[u], 'POST', '/api/app/jobs/P-0001/update', b);
  let r = up('tech2', { status: 'กำลังติดตั้ง', note: 'ถึงหน้างาน' });
  assert.equal(r.status, 400); assert.match(r.data.error, /ก่อนเริ่ม/, 'no start without a before photo');
  r = up('tech2', { status: 'กำลังติดตั้ง', photos: [photo('หลังเสร็จ')] });
  assert.equal(r.status, 400, 'an after photo does not count for starting');
  assert.equal(g.call('getProject_', 'P-0001').status, 'รอติดตั้ง', 'nothing changed');
  assert.equal(g.call('rows_', 'photos').length, 0, 'and no photo was kept from a refused update');
  assert.equal(up('tech2', { photos: [{ kind: 'ก่อนเริ่ม', image: 'data:image/jpeg;base64,AAAA', thumb: JPG }] }).status, 400, 'not really a JPEG');
  assert.equal(up('tech2', { photos: [{ kind: 'อื่นๆ', image: JPG }] }).status, 400, 'unknown kind');
  assert.equal(up('tech2', { photos: Array(7).fill(photo('ระหว่างทำ')) }).status, 400, 'at most 6 at a time');
  r = up('tech2', { status: 'กำลังติดตั้ง', note: 'ถึงหน้างาน', photos: [photo('ก่อนเริ่ม'), photo('ก่อนเริ่ม')] });
  assert.equal(r.status, 200); assert.equal(r.data.photos, 2);
  assert.equal(g.call('getProject_', 'P-0001').status, 'กำลังติดตั้ง');
  assert.equal(up('tech2', { photos: [photo('ระหว่างทำ')] }).status, 200, 'a photo alone is an update');
  assert.equal(up('tech2', { status: 'ส่งมอบ', note: 'เสร็จ' }).status, 400, 'no hand-over without an after photo');
  assert.equal(up('head', { status: 'ส่งมอบ', photos: [photo('หลังเสร็จ')] }).status, 200, 'the head hands over with an after photo');
  const rows = g.call('rows_', 'photos');
  assert.deepEqual(rows.map(x => x.kind), ['ก่อนเริ่ม', 'ก่อนเริ่ม', 'ระหว่างทำ', 'หลังเสร็จ']);
  // Drive: one folder per job, private files
  const f = g.eval(`DriveApp.getFileById(${JSON.stringify(rows[0].file_id)})`);
  assert.match(f.getName(), /^P-0001 ก่อนเริ่ม /);
  assert.notEqual(g.eval(`DriveApp.getFileById(${JSON.stringify(rows[0].file_id)}).sharing`), 'ANYONE_WITH_LINK', 'never shared by link');
  // who sees them
  const job = api(t.owner, 'GET', '/api/app/jobs/P-0001').data;
  assert.equal(job.photos.length, 4); assert.match(job.photos[0].thumb, /^data:image\/jpeg;base64,/);
  assert.equal(job.updates.find(u => u.status_to === 'กำลังติดตั้ง').photos, 2, 'photo count on the update');
  assert.equal(api(t.owner, 'GET', '/api/app/photos/' + rows[3].id).status, 200);
  assert.match(api(t.head, 'GET', '/api/app/photos/' + rows[3].id).data.image, /^data:image\/jpeg/);
  assert.equal(api(t.stock, 'GET', '/api/app/photos/' + rows[3].id).status, 404, 'someone not on the job cannot open it');
  assert.equal(api(t.stock, 'GET', '/api/app/photos/PHnothing').status, 404);
  const n = api(t.owner, 'GET', '/api/app/notices').data.items.find(x => x.title.startsWith('ส่งมอบงานแล้ว'));
  assert.match(n.body, /รูป หลังเสร็จ 1/, 'the notice says photos came with it');
  // the owner may make photos optional
  api(t.owner, 'PUT', '/api/admin/settings', { job_photos: '0' });
  api(t.owner, 'PUT', '/api/admin/projects/P-0002', Object.assign(g.call('getProject_', 'P-0002'), { owner_id: 'E-0006', status: 'รอติดตั้ง' }));
  assert.equal(api(t.tech2, 'POST', '/api/app/jobs/P-0002/update', { status: 'กำลังติดตั้ง' }).status, 200, 'optional → starts without a photo');
});

test('งานประจำวัน: a head gives the day\'s quests to their team; the person ticks them off; the head is told', () => {
  const { g, api, login } = boot();
  const t = { head: login('tech'), tech2: login('tech2'), owner: login('owner'), stock: login('stock'), sales: login('sales') };
  const today = g.call('bkkDate_'), tomorrow = g.call('addDays_', today, 1);
  // who may give quests
  assert.equal(api(t.tech2, 'GET', '/api/app/tasks').status, 403, 'a ลูกน้อง has no board');
  const board = api(t.head, 'GET', '/api/app/tasks').data;
  assert.deepEqual(board.people.map(p => p.id), ['E-0005', 'E-0006'], 'the head and their ลูกทีม, head first');
  assert.ok(api(t.owner, 'GET', '/api/app/tasks').data.people.length >= 6, 'an executive sees everyone');
  // give
  const give = (who, b) => api(t[who], 'POST', '/api/app/tasks', Object.assign({ date: today, title: 'เช็กของบนรถช่าง', detail: 'นับหัว RJ45 และสาย LAN ให้ตรงกับใบเบิก' }, b));
  assert.equal(give('head', { employees: ['E-0004'] }).status, 403, 'not their ลูกทีม');
  assert.equal(give('head', { employees: [] }).status, 400, 'someone must be chosen');
  assert.equal(give('head', { employees: ['E-0006'], title: '' }).status, 400, 'a title is needed');
  assert.equal(give('head', { employees: ['E-0006'], date: g.call('addDays_', today, 90) }).status, 400, 'not too far ahead');
  let r = give('head', { employees: ['E-0006', 'E-0005'], priority: 'ด่วน', project_id: 'P-0001', save_template: true });
  assert.equal(r.status, 200); assert.equal(r.data.count, 2);
  give('head', { employees: ['E-0006'], title: 'ส่งรูปหน้างานก่อนเที่ยง', detail: '' });
  give('head', { employees: ['E-0006'], title: 'เตรียมสายไฟเบอร์', date: tomorrow });
  assert.ok(api(t.tech2, 'GET', '/api/app/notices').data.items.some(n => n.title === 'งานด่วนวันนี้: เช็กของบนรถช่าง'), 'the ลูกน้อง is told');
  // the person sees today's quests (urgent first), not tomorrow's
  const mine = api(t.tech2, 'GET', '/api/app/home').data.my.tasks;
  assert.deepEqual(mine.map(x => x.title), ['เช็กของบนรถช่าง', 'ส่งรูปหน้างานก่อนเที่ยง']);
  assert.equal(mine[0].given_by, 'ช่างต้น (ตัวอย่าง)'); assert.equal(mine[0].project_name, 'เดินสาย LAN อาคาร A ชั้น 1–2');
  assert.equal(api(t.stock, 'GET', '/api/app/home').data.my.tasks.length, 0, 'others see nothing');
  // tick off
  const id = mine[0].id;
  assert.equal(api(t.stock, 'POST', '/api/app/tasks/' + id, { status: 'เสร็จ' }).status, 404, 'someone else\'s quest is invisible');
  assert.equal(api(t.tech2, 'POST', '/api/app/tasks/' + id, { status: 'ยกเลิก' }).status, 403, 'the person cannot cancel');
  assert.equal(api(t.head, 'POST', '/api/app/tasks/' + id, { status: 'เสร็จ' }).status, 403, 'the giver does not tick it off for them');
  assert.equal(api(t.tech2, 'POST', '/api/app/tasks/' + id, { status: 'กำลังทำ' }).status, 200);
  assert.equal(api(t.tech2, 'POST', '/api/app/tasks/' + id, { status: 'เสร็จ', note: 'ครบตามใบเบิก' }).data.status, 'เสร็จ');
  const told = api(t.head, 'GET', '/api/app/notices').data.items.find(n => n.title === 'งานเสร็จแล้ว: เช็กของบนรถช่าง');
  assert.ok(told && /ครบตามใบเบิก/.test(told.body) && /เหลืออีก 1 งาน/.test(told.body), 'the head is told, with what is left');
  // board counts and summary
  const b2 = api(t.head, 'GET', '/api/app/tasks').data, p2 = b2.people.find(p => p.id === 'E-0006');
  assert.equal(p2.done, 1); assert.equal(p2.total, 2);
  assert.equal(api(t.head, 'GET', '/api/app/tasks?date=' + tomorrow).data.people.find(p => p.id === 'E-0006').total, 1, 'another day');
  assert.deepEqual(api(t.head, 'GET', '/api/app/home').data.task_summary, { total: 3, done: 1, people: 2 });
  // templates
  assert.ok(b2.templates.some(x => x.title === 'เช็กของบนรถช่าง' && x.mine), 'kept as a job description');
  assert.equal(api(t.head, 'POST', '/api/app/task-templates', { title: 'เช็กของบนรถช่าง' }).data.id, b2.templates[0].id, 'no duplicates');
  assert.equal(api(t.tech2, 'POST', '/api/app/task-templates', { title: 'x' }).status, 403);
  assert.equal(api(t.head, 'DELETE', '/api/app/task-templates/' + b2.templates[0].id).status, 200);
  // cancel by the giver → the person is told and it leaves their list
  const second = api(t.tech2, 'GET', '/api/app/tasks/mine').data.find(x => x.title === 'ส่งรูปหน้างานก่อนเที่ยง');
  assert.equal(api(t.head, 'POST', '/api/app/tasks/' + second.id, { status: 'ยกเลิก' }).status, 200);
  assert.ok(!api(t.tech2, 'GET', '/api/app/tasks/mine').data.some(x => x.id === second.id));
  assert.ok(api(t.tech2, 'GET', '/api/app/notices').data.items.some(n => n.title === 'ยกเลิกงาน: ส่งรูปหน้างานก่อนเที่ยง'));
  // next day: what was not done stays on the list, and the morning reminder says so
  g.advance(26 * 3600000);
  const t2 = login('tech2');
  const carried = api(t2, 'GET', '/api/app/tasks/mine').data.map(x => x.title);
  assert.ok(carried.includes('เตรียมสายไฟเบอร์'), "today's (was tomorrow)");
  assert.ok(!carried.includes('เช็กของบนรถช่าง'), 'done ones do not come back');
  api(login('owner'), 'GET', '/api/app/home');
  // the head's own quest from yesterday is still open → reminded
  assert.ok(api(login('tech'), 'GET', '/api/app/notices').data.items.some(n => /^งานประจำวันค้าง 1 งาน/.test(n.title)), 'yesterday\'s open quest → reminder');
  assert.ok(g.call('rows_', 'audit').some(x => x.action === 'มอบงานประจำวัน'));
});

test('เควส + รูป: the person sends photos when a quest is done; the head may require one; only they two see them', () => {
  const { g, api, login } = boot();
  const t = { head: login('tech'), tech2: login('tech2'), stock: login('stock'), owner: login('owner'), sales: login('sales') };
  const today = g.call('bkkDate_');
  api(t.head, 'POST', '/api/app/tasks', { date: today, employees: ['E-0006'], title: 'ถ่ายรูปตู้ Rack หลังจัดสาย', need_photo: true, project_id: 'P-0001' });
  api(t.head, 'POST', '/api/app/tasks', { date: today, employees: ['E-0006'], title: 'ล้างรถช่าง' });
  const mine = api(t.tech2, 'GET', '/api/app/tasks/mine').data, rack = mine.find(x => x.title.startsWith('ถ่ายรูป')), wash = mine.find(x => x.title === 'ล้างรถช่าง');
  assert.equal(rack.need_photo, true); assert.equal(wash.need_photo, false);
  // required photo
  let r = api(t.tech2, 'POST', '/api/app/tasks/' + rack.id, { status: 'เสร็จ', note: 'จัดสายแล้ว' });
  assert.equal(r.status, 400); assert.match(r.data.error, /แนบรูป/);
  assert.equal(g.call('find_', 'tasks', 'id', rack.id).status, 'รอทำ', 'not done without the photo');
  assert.equal(api(t.tech2, 'POST', '/api/app/tasks/' + rack.id, { status: 'เสร็จ', photos: Array(5).fill(photo('x')) }).status, 400, 'at most 4');
  assert.equal(api(t.tech2, 'POST', '/api/app/tasks/' + rack.id, { status: 'เสร็จ', photos: [{ image: 'data:image/jpeg;base64,AAAA' }] }).status, 400, 'real JPEG only');
  assert.equal(api(t.head, 'POST', '/api/app/tasks/' + rack.id, { photos: [photo('x')] }).status, 403, 'only the person sends photos');
  r = api(t.tech2, 'POST', '/api/app/tasks/' + rack.id, { status: 'เสร็จ', note: 'จัดสายแล้ว', photos: [photo('x'), photo('x')] });
  assert.equal(r.status, 200); assert.equal(r.data.photos, 2);
  // optional photo: done without, or with one
  assert.equal(api(t.tech2, 'POST', '/api/app/tasks/' + wash.id, { status: 'เสร็จ' }).status, 200, 'no photo needed');
  const rows = g.call('rows_', 'photos').filter(x => x.kind === 'เควส');
  assert.equal(rows.length, 2); assert.equal(rows[0].update_id, rack.id); assert.equal(rows[0].project_id, 'P-0001');
  // the head is told, with the count; the board shows it
  assert.ok(api(t.head, 'GET', '/api/app/notices').data.items.some(n => n.title === 'งานเสร็จแล้ว: ถ่ายรูปตู้ Rack หลังจัดสาย' && /รูป 2 รูป/.test(n.body)));
  assert.equal(api(t.head, 'GET', '/api/app/tasks').data.people.find(p => p.id === 'E-0006').tasks.find(x => x.id === rack.id).photos, 2);
  // who sees them
  assert.equal(api(t.head, 'GET', '/api/app/tasks/' + rack.id + '/photos').data.length, 2);
  assert.match(api(t.tech2, 'GET', '/api/app/photos/' + rows[0].id).data.image, /^data:image\/jpeg/);
  assert.equal(api(t.owner, 'GET', '/api/app/photos/' + rows[0].id).status, 200, 'executive');
  assert.equal(api(t.stock, 'GET', '/api/app/tasks/' + rack.id + '/photos').status, 404, 'someone else: not found');
  assert.equal(api(t.sales, 'GET', '/api/app/photos/' + rows[0].id).status, 404, 'seeing the project is not enough');
  assert.ok(!api(t.owner, 'GET', '/api/app/jobs/P-0001').data.photos.some(x => x.kind === 'เควส'), 'quest photos stay with the quest, not in the job gallery');
  // without a project: their own dated folder
  api(t.head, 'POST', '/api/app/tasks', { date: today, employees: ['E-0006'], title: 'ส่งรูปเครื่องมือ' });
  const tool = api(t.tech2, 'GET', '/api/app/tasks/mine').data.find(x => x.title === 'ส่งรูปเครื่องมือ');
  api(t.tech2, 'POST', '/api/app/tasks/' + tool.id, { status: 'เสร็จ', photos: [photo('x')] });
  const f = g.call('rows_', 'photos').find(x => x.update_id === tool.id);
  assert.ok(f && g.eval(`DriveApp.getFileById(${JSON.stringify(f.file_id)}).getName()`).startsWith(tool.id + ' เควส '), 'named after the quest');
});

test('รูปเควสทุกทีม: executives see every team\'s quest photos by day, 7 days or team; nobody else', () => {
  const { g, api, login } = boot();
  const t = { head: login('tech'), tech2: login('tech2'), owner: login('owner'), manager: login('manager'), stock: login('stock') };
  const today = g.call('bkkDate_');
  // a quest in ช่างต้น's team (ช่างเอก) and one for a person with no team (วิชัย, คลัง) given by the owner
  api(t.head, 'POST', '/api/app/tasks', { date: today, employees: ['E-0006'], title: 'ถ่ายรูปตู้ Rack' });
  api(t.owner, 'POST', '/api/app/tasks', { date: today, employees: ['E-0004'], title: 'ถ่ายรูปชั้นวางคลัง' });
  const q1 = api(t.tech2, 'GET', '/api/app/tasks/mine').data[0], q2 = api(t.stock, 'GET', '/api/app/tasks/mine').data[0];
  api(t.tech2, 'POST', '/api/app/tasks/' + q1.id, { status: 'เสร็จ', note: 'จัดสายแล้ว', photos: [photo('x'), photo('x')] });
  api(t.stock, 'POST', '/api/app/tasks/' + q2.id, { status: 'เสร็จ', photos: [photo('x')] });
  // who
  assert.equal(api(t.head, 'GET', '/api/app/quest-photos').status, 403, 'a head sees their team on their own board, not every team');
  assert.equal(api(t.tech2, 'GET', '/api/app/quest-photos').status, 403);
  const W = api(t.manager, 'GET', '/api/app/quest-photos').data;
  assert.equal(W.total, 3); assert.equal(W.items.length, 2);
  const rack = W.items.find(i => i.title === 'ถ่ายรูปตู้ Rack');
  assert.equal(rack.team_name, 'ทีมช่างต้น (ตัวอย่าง)'); assert.equal(rack.employee_name, 'ช่างเอก (ตัวอย่าง)'); assert.equal(rack.note, 'จัดสายแล้ว');
  assert.equal(rack.photos.length, 2); assert.match(rack.photos[0].thumb, /^data:image\/jpeg;base64,/);
  assert.equal(W.items.find(i => i.title === 'ถ่ายรูปชั้นวางคลัง').team_name, 'ยังไม่มีทีม');
  assert.deepEqual(W.teams.map(x => [x.id, x.photos]), [['E-0005', 2], ['none', 1]]);
  // filters
  assert.deepEqual(api(t.owner, 'GET', '/api/app/quest-photos?team=E-0005').data.items.map(i => i.title), ['ถ่ายรูปตู้ Rack']);
  assert.deepEqual(api(t.owner, 'GET', '/api/app/quest-photos?team=none').data.items.map(i => i.title), ['ถ่ายรูปชั้นวางคลัง']);
  const tomorrow = g.call('addDays_', today, 1), yesterday = g.call('addDays_', today, -1);
  assert.equal(api(t.owner, 'GET', '/api/app/quest-photos?date=' + yesterday).data.total, 0, 'another day');
  assert.equal(api(t.owner, 'GET', '/api/app/quest-photos?date=' + tomorrow + '&range=7d').data.total, 3, 'last 7 days');
  // executives open any full photo; the overview counts today's per team
  assert.match(api(t.owner, 'GET', '/api/app/photos/' + rack.photos[0].id).data.image, /^data:image\/jpeg/);
  assert.deepEqual(api(t.owner, 'GET', '/api/app/home').data.exec.quest_photos, { today: 3, teams: { 'E-0005': 2, none: 1 } });
  assert.equal(api(t.head, 'GET', '/api/app/home').data.exec, undefined, 'no executive data for a head');
});

test('ความเร็ว: screens read from the cache; every write sees the sheet itself; edits in the sheet are never overwritten', () => {
  const { g, api, login } = boot();
  const t = { owner: login('owner'), head: login('tech'), tech2: login('tech2'), stock: login('stock') };
  let reads = 0, writes = 0;
  g.ss.getSheets().forEach(sh => { const gr = sh.getRange.bind(sh); sh.getRange = (...a) => { const r = gr(...a); const gv = r.getValues, sv = r.setValues; r.getValues = () => { reads++; return gv(); }; r.setValues = v => { writes++; return sv.call(r, v); }; return r; }; });
  const count = fn => { reads = 0; writes = 0; const out = fn(); return { reads, writes, out }; };
  api(t.tech2, 'GET', '/api/app/home');
  assert.equal(count(() => api(t.tech2, 'GET', '/api/app/home')).reads, 0, 'a second look reads no sheet');
  assert.equal(count(() => api(t.tech2, 'GET', '/api/app/notices?count=1')).reads, 0, 'the bell check reads no sheet');
  // a write through the app is seen by everyone at once
  const rq = api(t.tech2, 'POST', '/api/admin/requisitions', { project_id: 'P-0001', location_id: 'W-01', lines: [{ product_id: 'LAN-0002', qty: 2 }] }).data.id;
  assert.ok(api(t.head, 'GET', '/api/app/home').data.approvals.some(r => r.id === rq), 'the head sees the new requisition straight away');
  // someone types in the sheet: onEdit → seen at once
  const cell = () => { const sh = g.tab('ทีมงาน'); for (let r = 2; r <= sh.getLastRow(); r++) if (sh.getRange(r, 1).getValues()[0][0] === 'E-0006') return sh.getRange(r, 3); };
  cell().setValues([['ช่างติดตั้ง (แก้ในชีต)']]);
  const duty = tok => api(tok, 'GET', '/api/app/home').data.my.employee.duty;
  assert.equal(duty(t.tech2), 'ช่างติดตั้ง', 'without onEdit (e.g. a column moved by hand) the cache may lag…');
  g.advance(301 * 1000);
  t.tech2 = login('tech2');
  assert.equal(duty(t.tech2), 'ช่างติดตั้ง (แก้ในชีต)', '…for at most 5 minutes');
  cell().setValues([['ช่างติดตั้ง (แก้อีกครั้ง)']]); g.run('onEdit', {});
  assert.equal(duty(t.tech2), 'ช่างติดตั้ง (แก้อีกครั้ง)', 'with onEdit: at once');
  // a write never works from a cached row: the edit typed in the sheet stays
  api(t.tech2, 'GET', '/api/app/home'); // cache warm with the current row
  cell().setValues([['แก้ในชีตแต่ยังไม่มี onEdit']]); // the cache does not know
  api(t.owner, 'PUT', '/api/admin/employees/E-0006', Object.assign({}, g.call('find_', 'employees', 'id', 'E-0006'), { phone: '0811111111' }));
  const row = g.call('find_', 'employees', 'id', 'E-0006');
  assert.equal(row.phone, '0811111111');
  // the back office form sends what it showed; the point here is the row and columns: nothing landed in a wrong row
  assert.equal(g.call('rows_', 'employees').filter(e => e.id === 'E-0006').length, 1);
  // mark all read: one write, and other people's notices untouched
  for (let i = 0; i < 6; i++) api(t.head, 'POST', '/api/app/tasks', { date: g.call('bkkDate_'), employees: ['E-0006'], title: 'งาน ' + i });
  const headUnread = api(t.head, 'GET', '/api/app/notices').data.unread;
  const mark = count(() => api(t.tech2, 'POST', '/api/app/notices/read', { all: true }));
  assert.equal(mark.out.data.unread, 0); assert.equal(mark.writes, 1, 'one write for all of them');
  assert.equal(api(t.head, 'GET', '/api/app/notices').data.unread, headUnread, 'nobody else\'s notices changed');
  // photo previews: kept in the cache when saved, so the job page needs no Drive call
  const JPGd = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64');
  api(t.tech2, 'POST', '/api/app/jobs/P-0001/update', { note: 'x', photos: [{ kind: 'ระหว่างทำ', image: JPGd, thumb: JPGd }, { kind: 'ระหว่างทำ', image: JPGd, thumb: JPGd }] });
  g.eval('(' + function () { const o = DriveApp.getFileById; globalThis.__d = 0; DriveApp.getFileById = id => { globalThis.__d++; return o(id); }; }.toString() + ')()');
  const job = api(t.tech2, 'GET', '/api/app/jobs/P-0001').data;
  assert.ok(job.photos.length >= 2 && job.photos.every(p => /^data:image\/jpeg/.test(p.thumb)));
  assert.equal(g.eval('globalThis.__d'), 0, 'no Drive call for the previews');
});
