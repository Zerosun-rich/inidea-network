/**
 * The "IN IDEA NETWORK" menu in the sheet. Only someone who has the sheet open (an editor) can use it:
 * menuGuard_ refuses calls from the web app, where there is no sheet UI and no signed-in Google user.
 */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('IN IDEA NETWORK')
    .addItem('ตั้งค่าระบบ / สร้างบัญชีเจ้าของ', 'iniMenuSetup')
    .addItem('รีเซ็ตรหัสบัญชีเจ้าของ', 'iniMenuResetOwner')
    .addItem('ขยายชีตให้รองรับข้อมูลมากขึ้น', 'iniMenuOpenLimits')
    .addItem('ลิงก์หน้าเว็บ', 'iniMenuLinks')
    .addSeparator()
    .addItem('เชื่อมกับเว็บไซต์ของบริษัท (เวอร์ชันเซิร์ฟเวอร์)', 'iniMenuLink')
    .addItem('ยกเลิกการเชื่อมกับเว็บไซต์', 'iniMenuUnlink')
    .addToUi();
}
/**
 * Someone typed in the sheet: the copies the web app keeps in its cache (Store.gs) are out of date. A simple trigger,
 * so it needs no setup; it only marks the cache old (anyone calling it can do no more than that).
 * Moving or inserting columns by hand is not an edit event: the cache catches up within 5 minutes (CACHE_TTL_).
 */
function onEdit() { try { cacheBump_(); } catch (e) { /* the cache is a speed-up only */ } }

function menuGuard_() {
  let ui;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { fail_('ใช้ได้จากเมนูในชีตเท่านั้น', 403); }
  const me = Session.getActiveUser().getEmail(), eff = Session.getEffectiveUser().getEmail();
  if (!me || me !== eff) fail_('ใช้ได้เฉพาะผู้แก้ไขชีต', 403);
  return ui;
}
function webUrl_() { try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; } }

function iniMenuSetup() {
  cacheDirty_();
  const ui = menuGuard_();
  memoReset_(); ensureTabs_(); secret_();
  if (!rows_('locations').length) withLock_(() => append_('locations', [{ id: 'W-01', name: 'คลังหลัก', address: '', keeper_id: '', note: 'สร้างโดยระบบ', inactive: '' }]));
  const opened = openSheetLimits_();
  const url = webUrl_(), where = url ? url + '?page=admin' : 'ลิงก์เว็บแอป + ?page=admin (ยังไม่ได้ Deploy — ดูเมนู "ลิงก์หน้าเว็บ")';
  const owner = rows_('users').find(u => u.role === 'owner');
  const extra = opened.length ? '\n\nขยายช่วงในชีตแล้ว: ' + opened.join(' · ') : '';
  if (owner) { ui.alert('IN IDEA NETWORK', 'ระบบพร้อมแล้ว — มีบัญชีเจ้าของ "' + owner.username + '" อยู่แล้ว\nหลังบ้าน: ' + where + extra, ui.ButtonSet.OK); return; }
  const r = createUser_({ username: Session.getActiveUser().getEmail(), role: 'owner' }, { username: 'owner', role: 'owner' });
  ui.alert('บัญชีเจ้าของ', 'ชื่อผู้ใช้: ' + r.username + '\nรหัสใช้ครั้งเดียว: ' + r.password +
    '\n\nเข้าหลังบ้านที่ ' + where + '\nครั้งแรกระบบจะให้ตั้งรหัสของคุณเอง — รหัสนี้จะไม่แสดงอีก' + extra, ui.ButtonSet.OK);
}
function iniMenuResetOwner() {
  cacheDirty_();
  const ui = menuGuard_();
  memoReset_();
  const owner = rows_('users').find(u => u.role === 'owner');
  if (!owner) { ui.alert('ยังไม่มีบัญชีเจ้าของ — ใช้เมนู "ตั้งค่าระบบ" ก่อน'); return; }
  const r = resetPassword_({ username: Session.getActiveUser().getEmail(), role: 'owner' }, owner.id);
  ui.alert('รีเซ็ตรหัสแล้ว', 'ชื่อผู้ใช้: ' + r.username + '\nรหัสใช้ครั้งเดียว: ' + r.password + '\n(ทุกเครื่องที่เข้าอยู่ถูกออกจากระบบ)', ui.ButtonSet.OK);
}
function iniMenuOpenLimits() {
  cacheDirty_();
  const ui = menuGuard_();
  const done = openSheetLimits_();
  ui.alert('ขยายชีต', done.length ? 'ขยายแล้ว: ' + done.join(' · ') : 'ไม่มีช่วงที่ต้องขยาย', ui.ButtonSet.OK);
}
function iniMenuLinks() {
  const ui = menuGuard_();
  const url = webUrl_();
  ui.alert('ลิงก์หน้าเว็บ', url ? 'หน้าลูกค้า: ' + url + '\nหลังบ้านทีมงาน: ' + url + '?page=admin'
    : 'ยังไม่ได้ Deploy\nส่วนขยาย → Apps Script → ทำให้ใช้งานได้ → การทำให้ใช้งานได้รายการใหม่ → เว็บแอป (เรียกใช้ในฐานะ: ฉัน · ผู้มีสิทธิ์เข้าถึง: ทุกคน)', ui.ButtonSet.OK);
}

/** A one-time code (15 minutes) for หลังบ้านบนเซิร์ฟเวอร์ → ชีตบริษัท; shown with a copy button. */
function iniMenuLink() {
  cacheDirty_();
  const ui = menuGuard_();
  memoReset_(); ensureTabs_(); openSheetLimits_();
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = randBytes_(8), code = b.map(x => abc[(x + 256) % abc.length]).join('').replace(/^(.{4})/, '$1-');
  props_().setProperty('INI_PAIR', JSON.stringify({ code: code, exp: Date.now() + 15 * 60000, tries: 0 }));
  const url = webUrl_(), exec = /\/exec$/.test(url) ? url : '';
  const html = '<div style="font-family:system-ui,sans-serif;font-size:14px;color:#111318">' +
    (linkedTo_() ? '<p style="color:#C42B1C">ตอนนี้เชื่อมกับ ' + esc_(linkedTo_()) + ' อยู่ — เชื่อมใหม่จะแทนที่ของเดิม</p>' : '') +
    '<p style="margin:0 0 6px">1) ลิงก์เว็บแอปของสคริปต์นี้ (ลงท้ายด้วย /exec)' + (exec ? '' : ' — <b>วางลิงก์จาก "ทำให้ใช้งานได้ → จัดการการทำให้ใช้งานได้"</b>') + '</p>' +
    '<input id="u" value="' + esc_(exec) + '" placeholder="https://script.google.com/macros/s/…/exec" style="width:100%;box-sizing:border-box;padding:8px;font-size:13px" oninput="mk()">' +
    '<p style="margin:12px 0 6px">2) คัดลอกรหัสนี้ไปวางที่ หลังบ้าน → ชีตบริษัท (ใช้ได้ 15 นาที ครั้งเดียว)</p>' +
    '<textarea id="c" readonly rows="3" style="width:100%;box-sizing:border-box;padding:8px;font-size:13px;font-family:monospace"></textarea>' +
    '<button onclick="cp()" style="margin-top:10px;background:#1663F0;color:#fff;border:0;border-radius:8px;padding:9px 18px;font-size:14px">คัดลอก</button> <span id="m" style="color:#1B7F3B"></span>' +
    '<script>var code=' + JSON.stringify(code) + ';function mk(){var u=document.getElementById("u").value.trim();document.getElementById("c").value=/\\/exec$/.test(u)?u+"#"+code:"";}' +
    'function cp(){var c=document.getElementById("c");if(!c.value){document.getElementById("m").textContent="ใส่ลิงก์ /exec ก่อน";return;}c.select();' +
    'try{navigator.clipboard.writeText(c.value).then(ok,function(){document.execCommand("copy");ok();});}catch(e){document.execCommand("copy");ok();}}' +
    'function ok(){document.getElementById("m").textContent="คัดลอกแล้ว";}mk();<\/script></div>';
  ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(520).setHeight(330), 'เชื่อมกับเว็บไซต์ของบริษัท');
}
function iniMenuUnlink() {
  cacheDirty_();
  const ui = menuGuard_();
  if (!linkedTo_()) { ui.alert('ชีตนี้ยังไม่ได้เชื่อมกับเว็บไซต์'); return; }
  if (ui.alert('ยกเลิกการเชื่อม?', 'เว็บไซต์จะส่งข้อมูลมาที่ชีตนี้ไม่ได้อีก (ข้อมูลที่อยู่ในชีตแล้วยังอยู่ครบ)', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  ['INI_LINK_SECRET', 'INI_LINK_SERVER', 'INI_LINK_AT', 'INI_LINK_TS', 'INI_LINK_LAST', 'INI_PAIR'].forEach(k => props_().deleteProperty(k));
  ui.alert('ยกเลิกการเชื่อมแล้ว');
}

/**
 * The company template stops at 300 products, 300 quotations and 1,500 quotation lines (its Dashboard says so):
 * validation lists read 'สินค้า'!A2:A301 / 'ทะเบียนราคา'!A2:A301 and Dashboard / ใบเสนอราคา formulas read fixed ranges.
 * Open them up: formulas become open-ended (A2:A), validation lists reach the last row of their source tab.
 * Only those exact capped ranges change; data and every other rule stay as they are. Safe to run again.
 */
function openSheetLimits_() {
  const s = ss_(), done = [];
  // formulas on the summary and print tabs
  const CAP = [[/('(?:สินค้า|ทะเบียนราคา)'!\$?[A-Z]+\$?2:\$?[A-Z]+)\$?301(?![0-9])/g, '$1'], [/('รายการราคา'!\$?[A-Z]+\$?2:\$?[A-Z]+)\$?1501(?![0-9])/g, '$1']];
  ['Dashboard', 'ใบเสนอราคา'].forEach(name => {
    const sh = s.getSheetByName(name);
    if (!sh || sh.getLastRow() < 1) return;
    const rng = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()), f = rng.getFormulas();
    let n = 0;
    f.forEach((row, i) => row.forEach((x, j) => {
      if (!x) return;
      let y = x; CAP.forEach(c => { y = y.replace(c[0], c[1]); });
      if (y !== x) { sh.getRange(i + 1, j + 1).setFormula(y); n++; }
    }));
    if (n) done.push('สูตร ' + name + ' ' + n + ' ช่อง');
  });
  // validation lists that point at a capped range: widen to the source tab's last row
  const V = String(SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE), isList = r => !!r && String(r.getCriteriaType()) === V; // enums compare by name
  ['รับเบิก', 'รายการราคา', 'ใบเสนอราคา', 'ทะเบียนราคา', 'สินค้า', 'โครงการ', 'อุปกรณ์ติดตั้ง', 'จุดเก็บ'].forEach(name => {
    const sh = s.getSheetByName(name);
    if (!sh || sh.getMaxRows() < 2) return;
    const lastCol = Math.max(1, sh.getLastColumn()), top = sh.getRange(2, 1, 1, lastCol).getDataValidations()[0];
    top.forEach((rule, j) => {
      if (!isList(rule)) return;
      const src = rule.getCriteriaValues()[0];
      if (!src || typeof src.getA1Notation !== 'function') return;
      const m = /^([A-Z]+)2:([A-Z]+)(\d+)$/.exec(src.getA1Notation()), from = src.getSheet();
      if (!m || Number(m[3]) >= from.getMaxRows() || ['301', '1501'].indexOf(m[3]) < 0 && Number(m[3]) < 1000) return;
      const wide = from.getRange(m[1] + '2:' + m[2] + from.getMaxRows()), key = from.getName() + '!' + src.getA1Notation();
      const col = sh.getRange(2, j + 1, sh.getMaxRows() - 1, 1), rules = col.getDataValidations();
      const next = rules.map(r => { const x = r[0];
        if (!isList(x)) return [x];
        const v = x.getCriteriaValues(); if (!v[0] || v[0].getSheet().getName() + '!' + v[0].getA1Notation() !== key) return [x];
        return [x.copy().requireValueInRange(wide, v[1] !== false).build()]; });
      col.setDataValidations(next);
      done.push('รายการเลือก ' + name + '!' + col.getA1Notation().replace(/\d+$/, '') + ' → ' + from.getName() + ' ถึงแถว ' + from.getMaxRows());
    });
  });
  if (done.length) { try { withLock_(() => setSetting_('sheet_limits_opened', nowIso_())); } catch (e) { /* noted in the alert anyway */ } }
  return done;
}
