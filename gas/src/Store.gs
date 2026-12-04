/** The sheet as a database: read a tab as objects, append / update / delete rows, document numbers, settings, audit. */
let INI_MEMO = {};
function memoReset_() { INI_MEMO = {}; INI_CV = null; }

/* ---------- a short-lived copy of each tab in CacheService (reads only) ----------
 * Reading a tab costs one call to the sheet (0.1–0.5 s); the same data from the script cache costs ~20 ms. So screens
 * read tabs from the cache, under one version number that every write through this script changes (and onEdit, when
 * someone types in the sheet). Everything that writes runs inside withLock_, where tabs are ALWAYS read from the
 * sheet itself (fresh rows, row numbers and headers), so a write never relies on a cached copy. A change the script
 * cannot see (a column moved by hand) reaches the cache within CACHE_TTL_ seconds. */
const CACHE_TTL_ = 300, CACHE_CHUNK_ = 30000, CACHE_MAX_CHUNKS_ = 40;
let INI_CV = null, INI_DIRTY = false;
const cache_ = () => CacheService.getScriptCache();
/** The current version (created when missing), after any write of this request has bumped it. */
function cacheVersion_() {
  if (INI_DIRTY) { INI_DIRTY = false; INI_CV = null; try { cache_().put('ini:v', Utilities.getUuid().slice(0, 8), 21600); } catch (e) { /* cache down: reads go to the sheet */ } }
  if (INI_CV) return INI_CV;
  try { INI_CV = cache_().get('ini:v'); if (!INI_CV) { INI_CV = Utilities.getUuid().slice(0, 8); cache_().put('ini:v', INI_CV, 21600); } } catch (e) { INI_CV = ''; }
  return INI_CV;
}
/** Something was written: every cached tab is out of date from now on, for this request and all others (one cache put). */
function cacheDirty_() { INI_DIRTY = true; INI_CV = null; cacheVersion_(); }
const cacheBump_ = cacheDirty_;
function cacheGet_(key) {
  const v = cacheVersion_();
  if (!v) return null;
  try {
    const base = 'ini:t:' + v + ':' + key + ':', first = cache_().getAll([0, 1, 2, 3, 4, 5, 6, 7].map(i => base + i));
    const head = first[base + 0];
    if (!head) return null;
    const n = Number(head.slice(0, head.indexOf('|')));
    let parts = [head.slice(head.indexOf('|') + 1)];
    const more = n > 8 ? cache_().getAll(Array.from({ length: n - 8 }, (_, i) => base + (i + 8))) : {};
    for (let i = 1; i < n; i++) { const p = i < 8 ? first[base + i] : more[base + i]; if (p == null) return null; parts.push(p); }
    return JSON.parse(parts.join(''));
  } catch (e) { return null; }
}
function cachePut_(key, rows) {
  const v = cacheVersion_();
  if (!v) return;
  try {
    const text = JSON.stringify(rows), n = Math.ceil(text.length / CACHE_CHUNK_) || 1;
    if (n > CACHE_MAX_CHUNKS_) return; // a very long tab is read from the sheet
    const base = 'ini:t:' + v + ':' + key + ':', o = {};
    for (let i = 0; i < n; i++) o[base + i] = (i === 0 ? n + '|' : '') + text.slice(i * CACHE_CHUNK_, (i + 1) * CACHE_CHUNK_);
    cache_().putAll(o, CACHE_TTL_);
  } catch (e) { /* too big or cache down: fine, next time from the sheet */ }
}
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(key) {
  const t = TABS[key], sh = ss_().getSheetByName(t.name);
  if (!sh) { ensureTabs_(); return ss_().getSheetByName(t.name) || fail_('ไม่พบแท็บ ' + t.name, 500); }
  return sh;
}
/** Create the app's hidden tabs and the extra "(ระบบ)" headers once; keep the company's tabs as they are. */
function ensureTabs_() {
  cacheDirty_();
  const s = ss_();
  for (const key of Object.keys(TABS)) {
    const t = TABS[key];
    let sh = s.getSheetByName(t.name);
    if (!sh) {
      sh = s.insertSheet(t.name);
      sh.getRange(1, 1, 1, t.cols.length).setValues([headRow_(t)]).setFontWeight('bold');
      sh.setFrozenRows(1);
      if (t.app) sh.hideSheet();
    }
    if (t.extra) {
      const first = t.cols.length - t.extra.length + 1;
      const cur = sh.getRange(1, first, 1, t.extra.length).getValues()[0];
      t.extra.forEach((h, i) => { const v = String(cur[i]).trim(); if (v && v !== h) fail_('แท็บ "' + t.name + '" คอลัมน์ ' + colName_(first + i) + ' มีหัว "' + v + '" อยู่แล้ว — ระบบต้องใช้คอลัมน์นี้เป็น "' + h + '" ย้ายข้อมูลนั้นไปคอลัมน์อื่นก่อน', 500); });
      if (cur.some((v, i) => String(v).trim() !== t.extra[i])) sh.getRange(1, first, 1, t.extra.length).setValues([t.extra]).setFontWeight('bold');
    }
  }
}
const colName_ = n => { let s = ''; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; };
const headRow_ = t => t.headers ? t.headers.concat(t.extra || []) : t.cols;
/**
 * Row 1 must still say what the system expects before it reads or writes a tab: the company's columns in place, and
 * the "(ระบบ)" columns either still empty or ours. Checked once per request (the header row comes with the data read).
 */
function checkHead_(key, row1) {
  const t = TABS[key];
  if (INI_MEMO['h:' + key]) return;
  const want = headRow_(t), got = row1 || sheet_(key).getRange(1, 1, 1, t.cols.length).getValues()[0];
  for (let i = 0; i < want.length; i++) {
    const v = String(got[i] == null ? '' : got[i]).trim(), extra = t.extra && i >= want.length - t.extra.length;
    if (extra && v === '') { INI_MEMO['x:' + key] = true; continue; } // ours, not written yet: the next write adds it
    if (v === want[i]) continue;
    fail_('แท็บ "' + t.name + '" คอลัมน์ ' + colName_(i + 1) + ' เป็น "' + v + '" แต่ระบบต้องการ "' + want[i] + '" — อย่าย้าย ลบ หรือแทรกคอลัมน์ในชีต (เพิ่มคอลัมน์ใหม่ได้ทางขวาสุด) แล้วลองใหม่', 500);
  }
  INI_MEMO['h:' + key] = true;
}
let INI_TZ = '';
const ssTz_ = () => INI_TZ || (INI_TZ = ss_().getSpreadsheetTimeZone() || 'Asia/Bangkok');
const isDate_ = v => Object.prototype.toString.call(v) === '[object Date]';
/** A date cell comes back as yyyy-MM-dd in the sheet's own time zone (the day people see); other times as ISO text. */
function cellOut_(v, dateCol) {
  if (isDate_(v)) return isNaN(v.getTime()) ? '' : dateCol ? Utilities.formatDate(v, ssTz_(), 'yyyy-MM-dd') : v.toISOString();
  return v;
}
/** All rows of a tab as objects (with _row = sheet row). Memoised for this request. */
function rows_(key) {
  if (INI_MEMO[key]) return INI_MEMO[key];
  if (!INI_LOCKED) { const hit = cacheGet_(key); if (hit) return (INI_MEMO[key] = hit); } // writers always read the sheet
  const t = TABS[key], sh = sheet_(key), last = Math.max(1, sh.getLastRow());
  const vals = sh.getRange(1, 1, last, t.cols.length).getValues();     // header row + data in one read
  checkHead_(key, vals[0]);
  const dates = t.dates || [];
  const out = [];
  vals.forEach((r, i) => {
    if (i === 0 || r[0] === '' || r[0] == null) return;
    const o = { _row: i + 1 };
    t.cols.forEach((c, j) => { o[c] = cellOut_(r[j], dates.indexOf(c) >= 0); });
    out.push(o);
  });
  INI_MEMO[key] = out;
  if (!INI_LOCKED) cachePut_(key, out);
  return out;
}
/**
 * What people type stays text in the company sheet: never a formula (= + - @), and text that looks like a number,
 * date or TRUE/FALSE ("0812…", "1-2", "2026-11-29T…") is not converted. kind 'text' = the cell is formatted as
 * plain text already; kind 'date' = yyyy-MM-dd that the sheet should read as a real date.
 */
function cellIn_(v, kind) {
  if (v == null) return '';
  if (typeof v !== 'string' || v === '' || kind) return v;
  if (/^[=+\-@]/.test(v) || /^[\d\s.,:/()%$\u0E3F+-]+$/.test(v) || /^\d{4}-\d{2}-\d{2}T/.test(v) || /^(true|false)$/i.test(v)) return "'" + v;
  return v;
}
function rowValues_(t, o, row) {
  return t.cols.map(c => t.formulas && t.formulas[c] ? t.formulas[c](row)
    : cellIn_(o[c], (t.text || []).indexOf(c) >= 0 ? 'text' : (t.dates || []).indexOf(c) >= 0 ? 'date' : ''));
}
function firstFreeRow_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return 2;
  const a = sh.getRange(2, 1, last - 1, 1).getValues();
  let i = a.length - 1;
  while (i >= 0 && (a[i][0] === '' || a[i][0] == null)) i--;
  return i + 3;
}
/** getRange() past the sheet's last row fails: add rows (with the formats of the row above) first. */
function ensureRows_(sh, last) { const max = sh.getMaxRows(); if (last > max) sh.insertRowsAfter(max, last - max + 20); }
/** A "(ระบบ)" column added in a later version gets its header with the first write (no setup run needed). */
function writeExtraHead_(key) {
  if (!INI_MEMO['x:' + key]) return;
  const t = TABS[key];
  sheet_(key).getRange(1, t.cols.length - t.extra.length + 1, 1, t.extra.length).setValues([t.extra]).setFontWeight('bold');
  delete INI_MEMO['x:' + key];
}
function writeRows_(key, start, objs) {
  const t = TABS[key], sh = sheet_(key);
  checkHead_(key); writeExtraHead_(key);
  ensureRows_(sh, start + objs.length - 1);
  for (const c of t.text || []) sh.getRange(start, t.cols.indexOf(c) + 1, objs.length, 1).setNumberFormat('@');
  sh.getRange(start, 1, objs.length, t.cols.length).setValues(objs.map((o, i) => rowValues_(t, o, start + i)));
  delete INI_MEMO[key]; cacheDirty_();
}
function append_(key, objs) {
  if (!objs.length) return;
  if (!INI_LOCKED) return withLock_(() => append_(key, objs)); // e.g. the audit trail written after a read
  writeRows_(key, firstFreeRow_(sheet_(key)), objs);
}
/** An empty row keeps its formulas (e.g. รายการราคา!F), everything else blank. */
function blankRows_(key, rowNums) {
  const t = TABS[key], sh = sheet_(key);
  checkHead_(key);
  rowNums.forEach(r => sh.getRange(r, 1, 1, t.cols.length).setValues([t.cols.map(c => t.formulas && t.formulas[c] ? t.formulas[c](r) : '')]));
  delete INI_MEMO[key]; cacheDirty_();
}
/** First run of n rows whose column A is empty (rows freed earlier are reused), else after the last row in use. */
function freeBlock_(key, n) {
  const sh = sheet_(key), max = sh.getMaxRows();
  const a = max >= 2 ? sh.getRange(2, 1, max - 1, 1).getValues() : [];
  let run = 0;
  for (let i = 0; i < a.length; i++) {
    run = a[i][0] === '' || a[i][0] == null ? run + 1 : 0;
    if (run === n) return i + 2 - n + 1;
  }
  return firstFreeRow_(sh);
}
/**
 * Replace a group of rows (one quotation's lines) without deleting sheet rows, so the company's print tab
 * (FILTER over รายการราคา!B2:F1501) and its validation ranges keep their size. The group stays together and in
 * order: the old rows are reused when they are one block that is big enough; otherwise they are blanked and the
 * group moves to the first free block that fits.
 */
function replaceBlock_(key, oldRows, objs) {
  const rows = oldRows.slice().sort((a, b) => a - b);
  const together = rows.every((r, i) => i === 0 || r === rows[i - 1] + 1);
  if (rows.length && together && objs.length <= rows.length) {
    if (objs.length) writeRows_(key, rows[0], objs);
    if (rows.length > objs.length) blankRows_(key, rows.slice(objs.length));
    return;
  }
  if (rows.length) blankRows_(key, rows);
  if (objs.length) writeRows_(key, freeBlock_(key, objs.length), objs);
}
function update_(key, o) {
  const t = TABS[key], sh = sheet_(key);
  if (!o._row) fail_('แก้ไขไม่ได้: ไม่พบแถว', 500);
  checkHead_(key); writeExtraHead_(key);
  for (const c of t.text || []) sh.getRange(o._row, t.cols.indexOf(c) + 1).setNumberFormat('@');
  sh.getRange(o._row, 1, 1, t.cols.length).setValues([rowValues_(t, o, o._row)]);
  delete INI_MEMO[key]; cacheDirty_();
}
/**
 * Linked mode: the tab becomes exactly these rows (row 2 on). Formula columns are written as the template's formulas;
 * rows below the data are emptied but keep their formulas. Two writes per tab, no rows deleted.
 */
function replaceAll_(key, objs) {
  const t = TABS[key], sh = sheet_(key);
  checkHead_(key);
  const lastBefore = sh.getLastRow();
  if (objs.length) writeRows_(key, 2, objs.map(o => o && typeof o === 'object' ? o : {}));
  const from = objs.length + 2, to = Math.max(lastBefore, from - 1);
  if (to >= from) sh.getRange(from, 1, to - from + 1, t.cols.length).setValues(
    Array.from({ length: to - from + 1 }, (_, i) => t.cols.map(c => t.formulas && t.formulas[c] ? t.formulas[c](from + i) : '')));
  delete INI_MEMO[key]; cacheDirty_();
  return objs.length;
}
/** Delete matching rows, bottom first, one call per run of neighbouring rows (a quotation's lines sit together). */
function removeRows_(key, pred) {
  const sh = sheet_(key), hit = rows_(key).filter(pred).map(o => o._row).sort((a, b) => b - a);
  for (let i = 0; i < hit.length;) {
    let j = i;
    while (j + 1 < hit.length && hit[j + 1] === hit[j] - 1) j++;
    sh.deleteRows(hit[j], i === j ? 1 : hit[i] - hit[j] + 1);
    i = j + 1;
  }
  delete INI_MEMO[key]; cacheDirty_();
  return hit.length;
}
/** Change one field on many rows with ONE write: the column from the first to the last of them, the rows between keep their
 *  current value (read from the sheet inside the lock). For "mark all read" and similar. */
function updateColumn_(key, field, objs) {
  if (!objs.length) return;
  if (!INI_LOCKED) fail_('updateColumn_ outside withLock_', 500);
  const t = TABS[key], sh = sheet_(key), col = t.cols.indexOf(field);
  if (col < 0) fail_('no field ' + field, 500);
  checkHead_(key); writeExtraHead_(key);
  const want = {}; objs.forEach(o => { if (!o._row) fail_('แก้ไขไม่ได้: ไม่พบแถว', 500); want[o._row] = o[field]; });
  const byRow = {}; rows_(key).forEach(o => { byRow[o._row] = o; });
  const rowsN = Object.keys(want).map(Number), from = Math.min.apply(null, rowsN), to = Math.max.apply(null, rowsN);
  const kind = (t.text || []).indexOf(field) >= 0 ? 'text' : (t.dates || []).indexOf(field) >= 0 ? 'date' : '';
  const cur = sh.getRange(from, col + 1, to - from + 1, 1).getValues();
  sh.getRange(from, col + 1, to - from + 1, 1).setValues(cur.map((v, i) => {
    const r = from + i;
    if (r in want) return [cellIn_(want[r], kind)];
    return [byRow[r] ? cellIn_(byRow[r][field], kind) : v[0]]; // what is there now, kept as it is
  }));
  delete INI_MEMO[key]; cacheDirty_();
}
function find_(key, field, value) { return rows_(key).find(o => String(o[field]) === String(value)) || null; }

/** One writer at a time (stock and numbering must not interleave). */
let INI_LOCKED = 0;
function withLock_(fn) {
  if (INI_LOCKED) return fn(); // already inside a locked change (e.g. lead → customer + project)
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) fail_('ระบบกำลังบันทึกงานอื่น กรุณาลองใหม่', 503);
  INI_LOCKED++;
  try { memoReset_(); return fn(); } finally { INI_LOCKED--; SpreadsheetApp.flush(); lock.releaseLock(); }
}
/** Next number from what is already in the sheet: C-0001, QT-2611-0001, MV-000001 … (call inside withLock_). */
function nextId_(prefix, key, field, o) {
  o = o || {};
  const head = o.monthly ? prefix + '-' + bkkYYMM_() : prefix, width = o.width || 4;
  const re = new RegExp('^' + head.replace(/[-]/g, '\\-') + '-(\\d+)$');
  let max = 0;
  for (const r of rows_(key)) { const m = re.exec(String(r[field])); if (m) max = Math.max(max, Number(m[1])); }
  return head + '-' + String(max + 1).padStart(width, '0');
}
/** A form sent twice returns the first result (6 hours). */
function once_(kind, token, make) {
  const cache = CacheService.getScriptCache(), k = 'idem:' + kind + ':' + token;
  if (token) { const hit = cache.get(k); if (hit) return { id: hit, replay: true }; }
  const id = make();
  if (token) cache.put(k, id, 21600);
  return { id: id, replay: false };
}

/* ---------- settings + audit ---------- */
function settings_() {
  const out = Object.assign({}, DEFAULT_SETTINGS);
  for (const r of rows_('settings')) out[r.key] = String(r.value);
  return out;
}
function setSetting_(k, v) {
  const r = find_('settings', 'key', k);
  if (r) { r.value = String(v); update_('settings', r); } else append_('settings', [{ key: k, value: String(v) }]);
}
function audit_(actor, action, entity, id, detail) {
  try {
    append_('audit', [{ at: nowIso_(), username: actor && actor.username || (actor && actor.public ? 'หน้าเว็บ' : 'ระบบ'), action: action, entity: entity || '', entity_id: String(id || ''),
      detail: typeof detail === 'string' ? detail.slice(0, 1000) : JSON.stringify(detail || '').slice(0, 1000) }]);
  } catch (e) { console.error('audit', e); }
}
