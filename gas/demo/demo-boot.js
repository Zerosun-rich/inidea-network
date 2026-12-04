/* IN IDEA NETWORK — try-it demo: the page's google.script.run, backed by the real src/*.gs running on an in-memory
 * company sheet (gas-demo.js). Every page of the demo shares one company: its state is kept in this browser's IndexedDB
 * after each call, so a survey sent on the customer site shows up in the staff app and the back office.
 * Config before this file: window.__INI_DEMO = { page: 'staff' | 'exec' | 'dashboard' | '', who: [[username, label], …], home: 'index.html' | '' }.
 * Nothing leaves the browser. */
(function () {
  'use strict';
  var CFG = window.__INI_DEMO || {}, D = window.__iniDemo, PW = 'Demo-INI-2569';
  const sharedKey = 'company-v1';
  const key = CFG.home ? sharedKey : sharedKey + ':' + (CFG.page || 'site');
  let connection, memorySnapshot;

  function database() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { resolve(null); return; }
        const request = indexedDB.open('ini-demo', 2);
        request.onupgradeneeded = event => {
          if (event.oldVersion === 0) {
            request.result.createObjectStore('kv');
          } else if (key !== sharedKey) {
            // A previously published standalone page had a single company on its own origin.
            const store = request.transaction.objectStore('kv'), old = store.get(sharedKey);
            old.onsuccess = () => { if (old.result) store.put(old.result, key); };
          }
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); connection = null; };
          resolve(db);
        };
      }).catch(error => {
        // A blocked/private browser can still use a company in memory. Surface failed upgrades.
        if (['SecurityError', 'InvalidStateError', 'UnknownError', 'QuotaExceededError'].includes(error.name)) return null;
        throw error;
      });
    }
    return connection;
  }

  // A Google call can write even on a read (e.g. daily reminders). Read the latest company,
  // run the synchronous Apps Script call, and save it in the same IndexedDB write transaction.
  async function changeRecord(change) {
    const db = await database();
    if (!db) return change(memorySnapshot, value => { memorySnapshot = value; });
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite'), store = tx.objectStore('kv');
      let result, failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error);
      const read = store.get(key);
      read.onsuccess = () => {
        try {
          result = change(read.result, value => {
            if (value === undefined) store.delete(key);
            else store.put(value, key);
          });
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    });
  }
  window.__iniDemoReset = function () {
    return changeRecord((snapshot, save) => save(undefined)).then(() => {
      try { localStorage.removeItem(CFG.tokenKey || 'ini-token'); } catch (e) { /* storage blocked */ }
    });
  };
  if (CFG.hub) return;

  /* ---------- the company: saved one, or a fresh sample company ---------- */
  var picture = function (bg, fg, label) {
    var c = document.createElement('canvas'); c.width = 960; c.height = 720; var x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, 960, 720); x.fillStyle = fg; x.fillRect(120, 160, 720, 400);
    x.fillStyle = '#fff'; x.font = 'bold 54px sans-serif'; x.fillText(label, 150, 380); return c.toDataURL('image/jpeg', 0.8);
  };
  var extras = function (g) {
    // today's quests from the head (ช่างต้น) to ช่างเอก, and one the head already finished with photos
    var shots = [picture('#123a5c', '#2f6fd6', 'ตู้ Rack ชั้น 1'), picture('#0b3b2e', '#12805c', 'Patch panel 24 จุด')].map(function (u) { return { image: u, thumb: u }; });
    g.eval('(' + function (shots) {
      memoReset_();
      const u = find_('users', 'username', 'tech'), head = { userId: Number(u.id), username: 'tech', employeeId: u.employee_id, employeeName: 'ช่างต้น (ตัวอย่าง)', isHead: true, role: 'tech',
        perms: new Set(ROLE_PERMS.tech.concat(['team:lead'])) };
      const me = find_('users', 'username', 'tech2').employee_id, day = bkkDate_();
      createTasks_(head, { date: day, employees: [me], priority: 'ด่วน', project_id: 'P-0001', save_template: true, title: 'เช็กของบนรถช่างก่อนออกงาน', detail: '1. นับหัว RJ45 และสาย LAN ให้ตรงใบเบิก\n2. ถ่ายรูปชั้นวางของส่งในอัปเดตงาน' });
      createTasks_(head, { date: day, employees: [me], save_template: true, title: 'เดินสาย LAN ชั้น 2 ฝั่งทิศเหนือ', detail: 'ร้อยท่อ 12 จุด ติดป้ายหมายเลขทุกเส้น' });
      createTasks_(head, { date: day, employees: [me, head.employeeId], title: 'ส่งรูปหน้างานก่อน 16:00', detail: 'ถ่ายรูปจุดที่เดินสายเสร็จวันนี้', need_photo: true });
      memoReset_();
      const t = rows_('tasks').find(x => x.employee_id === u.employee_id && x.title === 'ส่งรูปหน้างานก่อน 16:00');
      setTask_(head, t.id, { status: 'เสร็จ', note: 'ส่งรูปจุดที่เดินสายเสร็จแล้ว', photos: shots });
    }.toString() + ')(' + JSON.stringify(shots) + ')');
  };
  /* ---------- google.script.run ---------- */
  var CALLABLE = ['api', 'publicSite', 'publicSurvey'];
  let company;
  async function call(fn, args) {
    if (CALLABLE.indexOf(fn) < 0) throw new Error('not callable: ' + fn);
    await new Promise(resolve => setTimeout(resolve, 180));
    return changeRecord((snapshot, save) => {
      if (!company || !snapshot) company = D.createFakeGas({ quiet: true, now: Date.now() });
      if (snapshot) company.restore(snapshot);
      else { D.seedDemo(company); extras(company); }
      company.setNow(Date.now());
      const result = company.call(fn, ...args);
      save(company.snapshot());
      return result;
    });
  }
  var mk = function (ok, bad) {
    return new Proxy({}, { get: function (_, k) {
      if (k === 'withSuccessHandler') return function (f) { return mk(f, bad); };
      if (k === 'withFailureHandler') return function (f) { return mk(ok, f); };
      if (k === 'withUserObject') return function () { return mk(ok, bad); };
      return function () {
        var args = JSON.parse(JSON.stringify(Array.prototype.slice.call(arguments)));
        call(k, args).then(function (r) { if (ok) ok(r); }, function (e) { console.warn(e); if (bad) bad(e); });
      };
    } });
  };
  window.google = { script: {
    run: mk(null, null),
    url: { getLocation: function (cb) { setTimeout(function () { cb({ parameter: { page: CFG.page || '' }, hash: '' }); }, 0); } },
    host: { close: function () {}, setHeight: function () {}, setWidth: function () {} }
  } };

  /* ---------- the demo bar and one-tap sample accounts on any sign-in form ---------- */
  var css = '.ini-demo-bar{background:#111318;color:#fff;font:12.5px/1.35 "IBM Plex Sans Thai",system-ui,sans-serif;padding:6px max(16px,env(safe-area-inset-left,0px));padding-top:max(7px,env(safe-area-inset-top,0px));display:flex;gap:4px 12px;align-items:center;flex-wrap:wrap;position:relative;z-index:50}' +
    '.ini-demo-bar b{color:#ffd84a}.ini-demo-bar a{color:#9cc2ff;font-weight:600}' +
    '.ini-demo-who{margin-top:18px;border-top:1px solid rgba(127,127,127,.3);padding-top:14px;font-family:"IBM Plex Sans Thai",system-ui,sans-serif}' +
    '.ini-demo-who p{margin:0 0 8px;font-size:13px;opacity:.75}.ini-demo-who div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}' +
    '.ini-demo-who button{min-height:44px;border-radius:10px;border:1px solid rgba(127,127,127,.45);background:rgba(127,127,127,.08);color:inherit;font:600 14px "IBM Plex Sans Thai",system-ui,sans-serif;cursor:pointer}';
  var addBar = function () {
    if (document.querySelector('.ini-demo-bar')) return;
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var bar = document.createElement('div'); bar.className = 'ini-demo-bar'; bar.setAttribute('role', 'note');
    var b = document.createElement('b'); b.textContent = 'ตัวอย่างทดลองใช้'; bar.appendChild(b);
    var s = document.createElement('span'); s.textContent = 'ข้อมูลสมมติในเบราว์เซอร์นี้ ไม่ส่งไปชีตจริง'; bar.appendChild(s);
    if (CFG.home) { var a = document.createElement('a'); a.href = CFG.home; a.textContent = '← หน้ารวมทั้งระบบ'; bar.appendChild(a); }
    document.body.insertBefore(bar, document.body.firstChild);
  };
  var picker = function () {
    if (!CFG.who || !CFG.who.length) return;
    var user = document.querySelector('form input[name=username]');
    if (!user) return;
    var form = user.form;
    if (!form || form.querySelector('.ini-demo-who')) return;
    var box = document.createElement('div'); box.className = 'ini-demo-who';
    var p = document.createElement('p'); p.textContent = 'ทดลองเข้าเป็น (บัญชีตัวอย่าง รหัส ' + PW + ')'; box.appendChild(p);
    var grid = document.createElement('div'); box.appendChild(grid);
    CFG.who.forEach(function (w) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = w[1]; b.setAttribute('data-demo-user', w[0]);
      b.addEventListener('click', function () { user.value = w[0]; var pw = form.querySelector('input[name=password]'); if (pw) pw.value = PW; form.requestSubmit(); });
      grid.appendChild(b);
    });
    form.appendChild(box);
  };
  var boot = function () { addBar(); picker(); new MutationObserver(picker).observe(document.body, { childList: true, subtree: true }); };
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();
