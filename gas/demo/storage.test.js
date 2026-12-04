// Run after build-demo.mjs, with fake-indexeddb available alongside the demo build dependencies.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { IDBFactory } = require('fake-indexeddb');
const { createFakeGas } = require('../test/fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('../test/seed.js');

const out = path.join(__dirname, 'out');
const bundle = new vm.Script(fs.readFileSync(path.join(out, 'gas-demo.js'), 'utf8'));
const boot = new vm.Script(fs.readFileSync(path.join(out, 'demo-boot.js'), 'utf8'));

function page(database, name, shared = true) {
  const html = fs.readFileSync(path.join(out, shared ? 'system' : '', name + '.html'), 'utf8');
  const config = JSON.parse(/window\.__INI_DEMO = ([^\n]+);<\/script>/.exec(html)[1]);
  if (config.who.length) {
    const tokenKey = /const TOKEN_KEY = ['"]([^'"]+)['"];/.exec(html)[1];
    assert.equal(tokenKey, shared ? 'ini-token' : 'ini-demo-token-' + name);
  }
  const context = vm.createContext({
    __INI_DEMO: config, indexedDB: database, crypto: webcrypto, console, setTimeout, TextEncoder, TextDecoder,
    document: {
      addEventListener() {},
      createElement() {
        // The seed only needs a canvas for its two sample photos.
        return { getContext: () => ({ fillRect() {}, fillText() {} }), toDataURL: () => 'data:image/jpeg;base64,/9j/4AAQSkZJRgAB' };
      }
    }
  });
  context.window = context;
  bundle.runInContext(context);
  boot.runInContext(context);
  const call = (name, ...args) => new Promise((resolve, reject) =>
    context.google.script.run.withSuccessHandler(resolve).withFailureHandler(reject)[name](...args));
  return {
    call, reset: () => context.__iniDemoReset(),
    async login() {
      const login = await call('api', 'POST', '/api/auth/login', { username: 'owner', password: DEMO_PASSWORD }, '');
      assert.equal(login.status, 200);
      return login.data.token;
    },
    survey(phone) {
      return call('publicSurvey', { name: 'ลูกค้าตัวอย่าง', phone, area: 'พื้นที่ตัวอย่าง', services: ['wifi'], consent: true, elapsed: 5000 });
    },
    async leads(token) {
      const list = await call('api', 'GET', '/api/admin/leads', {}, token);
      assert.equal(list.status, 200);
      return list.data.map(lead => lead.id);
    }
  };
}

test('already-open pages share new surveys and preserve simultaneous writes', async () => {
  const db = new IDBFactory();
  const office = page(db, 'backoffice');
  const token = await office.login();
  const first = page(db, 'site'), second = page(db, 'site');
  await Promise.all([first.call('publicSite'), second.call('publicSite')]);
  const [a, b] = await Promise.all([first.survey('0811112201'), second.survey('0811112202')]);
  assert.ok(a.ok && b.ok);
  assert.notEqual(a.id, b.id);
  for (const officePage of [office, page(db, 'backoffice')]) {
    const leads = await officePage.leads(token);
    assert.ok(leads.includes(a.id) && leads.includes(b.id));
  }
});

test('the standalone apps and the launcher keep separate companies on the same origin', async () => {
  const db = new IDBFactory();
  const site = page(db, 'site', false);
  const submitted = await site.survey('0811112210');
  assert.ok(submitted.ok);
  const office = page(db, 'backoffice', false), hub = page(db, 'backoffice');
  assert.ok(!(await office.leads(await office.login())).includes(submitted.id));
  assert.ok(!(await hub.leads(await hub.login())).includes(submitted.id));
  await hub.reset();
  const reopened = page(db, 'site', false);
  assert.ok((await reopened.leads(await reopened.login())).includes(submitted.id));
});

test('a page can use its sample company when IndexedDB is unavailable', async () => {
  const site = page(undefined, 'site');
  const submitted = await site.survey('0811112211');
  assert.ok(submitted.ok);
  assert.ok((await site.leads(await site.login())).includes(submitted.id));
});

test('existing sample data survives the upgrade on shared and standalone origins', async () => {
  const old = createFakeGas({ quiet: true, now: Date.now() });
  seedDemo(old);
  const lead = old.call('publicSurvey', { name: 'ลูกค้าตัวอย่าง', phone: '0811112203', area: 'พื้นที่ตัวอย่าง', services: ['wifi'], consent: true, elapsed: 5000 });
  assert.ok(lead.ok);
  for (const shared of [true, false]) {
    const db = new IDBFactory();
    await new Promise((resolve, reject) => {
      const request = db.open('ini-demo', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('kv').put(old.snapshot(), 'company-v1');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    const office = page(db, 'backoffice', shared);
    assert.ok((await office.leads(await office.login())).includes(lead.id));
  }
});
