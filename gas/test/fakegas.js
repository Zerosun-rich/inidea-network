// A small stand-in for the Apps Script services the IN IDEA NETWORK code uses, so the .gs files run in Node.
// The sheet keeps formulas as text (like the real one) and evaluates the few shapes the company template uses,
// enforces "reject input" validation lists, and turns typed text into numbers/dates the way Sheets does.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

const toBytes = v => Array.isArray(v) ? Buffer.from(v.map(x => (x + 256) % 256)) : Buffer.from(String(v), 'utf8');
const signed = buf => Array.from(buf, b => (b > 127 ? b - 256 : b));

function makeSheet(ss, name, rows) {
  const data = rows.map(r => r.slice());           // [row][col] user-entered values ('=…' = formula)
  const fmt = {}, valid = {};                        // "r,c" → '@' ; "r,c" → { list|range, strict }
  let max = Math.max(1000, data.length), hidden = false;
  const cell = (r, c) => (data[r - 1] || [])[c - 1];
  const sheet = {
    name,
    getName: () => name,
    getMaxRows: () => max,
    getLastRow: () => { for (let r = data.length; r >= 1; r--) if ((data[r - 1] || []).some(v => v !== '' && v != null)) return r; return 0; },
    getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
    hideSheet: () => { hidden = true; }, isHidden: () => hidden,
    setFrozenRows: () => {},
    insertRowsAfter: (after, n) => { max += n; },
    deleteRows: (r, n) => { if (r + n - 1 > max) throw new Error('deleteRows out of range'); data.splice(r - 1, n); max -= n; ss.deletes.push([name, r, n]); },
    deleteRow: r => sheet.deleteRows(r, 1),
    getRange(a, b, c, d) {
      let r0, c0, nr, nc;
      if (typeof a === 'string') {
        const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d*))?$/.exec(a); if (!m) throw new Error('A1 ' + a);
        const col = s => s.split('').reduce((x, ch) => x * 26 + ch.charCodeAt(0) - 64, 0);
        r0 = +m[2]; c0 = col(m[1]); nc = m[3] ? col(m[3]) - c0 + 1 : 1; nr = m[3] ? (m[4] ? +m[4] : max) - r0 + 1 : 1;
      } else { r0 = a; c0 = b; nr = c || 1; nc = d || 1; }
      if (r0 < 1 || r0 + nr - 1 > max) throw new Error(`The coordinates of the range are outside the dimensions of the sheet (${name} row ${r0 + nr - 1} > ${max})`);
      const each = fn => { const out = []; for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) row.push(fn(r0 + i, c0 + j)); out.push(row); } return out; };
      const range = {
        getSheet: () => sheet,
        getA1Notation: () => { const L = n => { let s = ''; while (n) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; }; return L(c0) + r0 + ':' + L(c0 + nc - 1) + (r0 + nr - 1); },
        getValues: () => each((r, c) => ss.value(sheet, r, c)),
        getFormulas: () => each((r, c) => { const v = cell(r, c); return typeof v === 'string' && v[0] === '=' ? v : ''; }),
        setValues(vals) {
          if (vals.length !== nr || vals.some(r => r.length !== nc)) throw new Error('setValues: size does not match the range');
          vals.forEach((row, i) => row.forEach((v, j) => {
            const r = r0 + i, c = c0 + j, key = r + ',' + c, rule = valid[key];
            let stored = v;
            if (typeof v === 'string' && v[0] === "'") stored = { text: v.slice(1) };
            else if (typeof v === 'string' && v[0] === '=' && fmt[key] !== '@') stored = v;
            else if (typeof v === 'string' && fmt[key] !== '@') stored = ss.parse(v);
            const plain = stored && typeof stored === 'object' && 'text' in stored ? stored.text : stored;
            if (rule && rule.strict && plain !== '' && plain != null && !(typeof plain === 'string' && plain[0] === '=')) {
              const ok = rule.list ? rule.list.indexOf(String(plain)) >= 0 : rule.gt != null ? Number(plain) > rule.gt : ss.inRange(rule.range, plain);
              if (!ok) throw new Error(`The data you entered in cell ${name}!R${r}C${c} violates the data validation rules set on this cell.`);
            }
            while (data.length < r) data.push([]);
            data[r - 1][c - 1] = stored;
          }));
          ss.writes++;
          return range;
        },
        setFormula(f) { data[r0 - 1][c0 - 1] = f; return range; },
        setNumberFormat(f) { each((r, c) => { fmt[r + ',' + c] = f; }); return range; },
        setFontWeight: () => range,
        getDataValidations: () => each((r, c) => valid[r + ',' + c] ? ss.ruleObj(valid[r + ',' + c]) : null),
        setDataValidations(rules) { rules.forEach((row, i) => row.forEach((x, j) => { const k = (r0 + i) + ',' + (c0 + j); if (x) valid[k] = x._spec; else delete valid[k]; })); return range; }
      };
      return range;
    },
    _data: data, _fmt: fmt, _valid: valid,
    // save / load the whole sheet (the try-it demo keeps one company across its pages)
    _state: () => ({ name, data, fmt, valid, max, hidden }),
    _load: st => { data.length = 0; st.data.forEach(r => data.push(r || [])); Object.assign(fmt, st.fmt); Object.assign(valid, st.valid); max = st.max; hidden = !!st.hidden; },
    raw: (r, c) => cell(r, c)
  };
  return sheet;
}

function createFakeGas(opts = {}) {
  const sheets = [];
  const props = new Map(), cache = new Map(), files = new Map(), folders = new Map();
  let now = opts.now || Date.parse('2026-11-29T03:00:00Z'), uuid = 0;
  const counts = { cacheOps: 0 };
  const ss = {
    writes: 0, deletes: [],
    tz: opts.tz || 'Asia/Bangkok',
    getSheetByName: n => sheets.find(s => s.name === n) || null,
    getSheets: () => sheets.slice(),
    insertSheet(n) { const s = makeSheet(ss, n, []); sheets.push(s); return s; },
    getUrl: () => 'https://docs.google.com/spreadsheets/d/FAKE/edit',
    getName: () => 'IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา',
    getSpreadsheetTimeZone: () => ss.tz,
    // what Sheets does with typed text: numbers, yyyy-mm-dd dates, TRUE/FALSE
    parse(v) {
      if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return { date: v };
      if (/^\d{1,2}-\d{1,2}$/.test(v) || /^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(v)) return { date: 'parsed:' + v };
      if (/^(true|false)$/i.test(v)) return /^t/i.test(v);
      return v;
    },
    inRange(spec, v) { const sh = ss.getSheetByName(spec.sheet); for (let r = spec.r0; r <= Math.min(spec.r1 || sh.getMaxRows(), sh.getMaxRows()); r++) if (String(ss.value(sh, r, spec.c)) === String(v) && v !== '') return true; return false; },
    ruleObj(spec) {
      const srcSh = spec.range ? ss.getSheetByName(spec.range.sheet) : null, src = srcSh ? srcSh.getRange(spec.range.r0, spec.range.c, (spec.range.r1 || srcSh.getMaxRows()) - spec.range.r0 + 1, 1) : null;
      return {
        _spec: spec,
        getCriteriaType: () => spec.range ? 'VALUE_IN_RANGE' : 'OTHER',
        getCriteriaValues: () => [src, true],
        copy: () => ({ requireValueInRange: (rng, dd) => ({ build: () => { const a = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(rng.getA1Notation());
          const col = s => s.split('').reduce((x, ch) => x * 26 + ch.charCodeAt(0) - 64, 0);
          return ss.ruleObj({ ...spec, range: { sheet: rng.getSheet().getName(), c: col(a[1]), r0: +a[2], r1: +a[4] } }); } }) })
      };
    },
    // value of a cell as getValues() returns it (formulas evaluated for the template's shapes)
    value(sh, r, c) {
      const v = sh.raw(r, c);
      if (v == null) return '';
      if (typeof v === 'object' && 'text' in v) return v.text;
      if (typeof v === 'object' && 'date' in v) { const d = new ctx.Date(Date.parse((/^\d{4}/.test(v.date) ? v.date : '2026-01-01') + 'T00:00:00+07:00')); return d; }
      if (typeof v === 'string' && v[0] === '=') return ss.evalFormula(sh, r, v);
      return v;
    },
    evalFormula(sh, r, f) {
      const get = (name, col, row) => { const s = name ? ss.getSheetByName(name) : sh; return ss.value(s, row, col.charCodeAt(0) - 64); };
      const colVals = (name, col) => { const s = ss.getSheetByName(name), out = []; for (let i = 2; i <= s.getLastRow(); i++) out.push(ss.value(s, i, col.charCodeAt(0) - 64)); return out; };
      let m;
      if ((m = /^=IF\(A(\d+)="","",SUMIFS\('(.+?)'!G:G,'.+?'!E:E,A\d+,'.+?'!F:F,"(.+?)"\)\)$/.exec(f))) {
        const id = get(null, 'A', +m[1]); if (id === '') return '';
        const g = colVals(m[2], 'G'), e = colVals(m[2], 'E'), t = colVals(m[2], 'F');
        return g.reduce((a, x, i) => a + (String(e[i]) === String(id) && t[i] === m[3] ? Number(x) || 0 : 0), 0);
      }
      if ((m = /^=IF\(A(\d+)="","",E\d+-F\d+\)$/.exec(f))) { const R = +m[1]; return get(null, 'A', R) === '' ? '' : get(null, 'E', R) - get(null, 'F', R); }
      if ((m = /^=IF\(A(\d+)="","",IF\(G\d+<0,"ติดลบ",IF\(D\d+="","",IF\(G\d+<=D\d+,"ถึงจุดสั่งซื้อ","ปกติ"\)\)\)\)$/.exec(f))) {
        const R = +m[1]; if (get(null, 'A', R) === '') return ''; const G = get(null, 'G', R), D = get(null, 'D', R);
        return G < 0 ? 'ติดลบ' : D === '' ? '' : G <= D ? 'ถึงจุดสั่งซื้อ' : 'ปกติ';
      }
      if ((m = /^=IF\(A(\d+)="","",SUMIF\('(.+?)'!A:A,A\d+,'.+?'!F:F\)\)$/.exec(f))) {
        const id = get(null, 'A', +m[1]); if (id === '') return '';
        const a = colVals(m[2], 'A'), F = colVals(m[2], 'F'); return a.reduce((s, x, i) => s + (String(x) === String(id) ? Number(F[i]) || 0 : 0), 0);
      }
      if ((m = /^=IF\(A(\d+)="","",ROUND\(F\d+\*\(1\+G\d+\),2\)\)$/.exec(f))) { const R = +m[1]; if (get(null, 'A', R) === '') return ''; return Math.round(get(null, 'F', R) * (1 + Number(get(null, 'G', R))) * 100) / 100; }
      if ((m = /^=IF\(OR\(A(\d+)="",D\d+="",E\d+=""\),"",ROUND\(D\d+\*E\d+,2\)\)$/.exec(f))) {
        const R = +m[1]; if (get(null, 'A', R) === '' || get(null, 'D', R) === '' || get(null, 'E', R) === '') return ''; return Math.round(get(null, 'D', R) * get(null, 'E', R) * 100) / 100;
      }
      return '#UNKNOWN ' + f;
    }
  };
  // company tabs as in the real sheet: headers, template formulas in rows 2–301 (lines to 1501), strict lists
  const company = opts.company || require('./company.js');
  for (const t of company) {
    const s = ss.insertSheet(t.name); s._data.push(t.headers.slice());
    if (t.maxRows) s.insertRowsAfter(1000, t.maxRows - 1000);
    (t.prefill || []).forEach(p => { for (let r = 2; r <= p.to; r++) { while (s._data.length < r) s._data.push([]); s._data[r - 1][p.col - 1] = p.f(r); } });
    (t.rows || []).forEach((row, i) => { s._data[i + 1] = row.slice(); });
    (t.valid || []).forEach(v => { for (let r = 2; r <= (v.to || s.getMaxRows()); r++) s._valid[r + ',' + v.col] = v.spec; });
  }

  const blob = (bytes, mime, name) => {
    const b = { bytes: Buffer.from(bytes), mime: mime || 'application/octet-stream', name: name || '' };
    return Object.assign(b, {
      getBytes: () => signed(b.bytes), getDataAsString: () => b.bytes.toString('utf8'), getContentType: () => b.mime, getName: () => b.name,
      setName: n => { b.name = n; return b; }, getAs: m => { if (m !== 'application/pdf') throw new Error('getAs ' + m); return blob(Buffer.concat([Buffer.from('%PDF-1.4\n'), b.bytes]), m, b.name.replace(/\.\w+$/, '.pdf')); }
    });
  };
  const mkFile = (b, parent, fixedId) => {
    const id = fixedId || 'F' + (++uuid).toString().padStart(6, '0') + 'xxxxxxxxxxxxxxxxxxxxxxxx';
    const f = { id, blob: b, parent, sharing: 'PRIVATE', trashed: false,
      getId: () => id, getUrl: () => 'https://drive.google.com/file/d/' + id + '/view?usp=drivesdk', getName: () => b.name, getMimeType: () => b.mime,
      getBlob: () => b, getAs: m => b.getAs(m), setTrashed: x => { f.trashed = !!x; }, isTrashed: () => f.trashed,
      setSharing: (access) => { if (opts.noLinkSharing && access === 'ANYONE_WITH_LINK') throw new Error('Sharing is restricted'); f.sharing = access; },
      getParents: () => { let done = false; return { hasNext: () => !done && !!parent, next: () => { done = true; return parent; } }; } };
    files.set(id, f); return f;
  };
  const mkFolder = (name, parent, fixedId) => {
    const id = fixedId || 'D' + (++uuid).toString().padStart(6, '0') + 'yyyyyyyyyyyyyyyyyyyyyyyy';
    const d = { id, name, parent, getId: () => id, isTrashed: () => false, getName: () => name,
      getFoldersByName: n => { const hit = [...folders.values()].filter(x => x.parent === d && x.name === n); let i = 0; return { hasNext: () => i < hit.length, next: () => hit[i++] }; },
      createFolder: n => mkFolder(n, d), createFile: b => mkFile(b, d) };
    folders.set(id, d); return d;
  };
  let root = mkFolder('My Drive', null);

  const ui = { alerts: [], dialogs: [], answer: 'YES', ButtonSet: { OK: 'OK', YES_NO: 'YES_NO' }, Button: { YES: 'YES', NO: 'NO', OK: 'OK' },
    alert(...a) { ui.alerts.push(a); return a[2] === 'YES_NO' ? ui.answer : 'OK'; }, showModalDialog(html, title) { ui.dialogs.push({ title, html: html.getContent() }); },
    createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => {} }; return m; } };
  let uiAvailable = false, activeEmail = '';
  const ctx = vm.createContext({
    console: opts.quiet ? { log() {}, warn() {}, error() {} } : console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss, flush: () => {},
      getUi: () => { if (!uiAvailable) throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); return ui; },
      DataValidationCriteria: { VALUE_IN_RANGE: 'VALUE_IN_RANGE' }
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    // like Apps Script's: values up to 100 KB, at most 6 hours; getAll / putAll / remove for batches; ops counted (cacheOps)
    CacheService: { getScriptCache: () => {
      const get = k => { const e = cache.get(k); return e && e.until > now ? e.v : null; };
      const put = (k, v, s) => { v = String(v); if (Buffer.byteLength(v, 'utf8') > 100 * 1024) throw new Error('Argument too large: value'); cache.set(k, { v, until: now + Math.min(s || 600, 21600) * 1000 }); };
      return { get: k => { counts.cacheOps++; return get(k); }, put: (k, v, s) => { counts.cacheOps++; put(k, v, s); },
        getAll: keys => { counts.cacheOps++; const o = {}; keys.forEach(k => { const v = get(k); if (v != null) o[k] = v; }); return o; },
        putAll: (obj, s) => { counts.cacheOps++; Object.keys(obj).forEach(k => put(k, obj[k], s)); },
        remove: k => { counts.cacheOps++; cache.delete(k); }, removeAll: keys => { counts.cacheOps++; keys.forEach(k => cache.delete(k)); } };
    } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.has(k) ? props.get(k) : null, setProperty: (k, v) => { props.set(k, String(v)); },
      setProperties: o => { Object.keys(o).forEach(k => props.set(k, String(o[k]))); }, deleteProperty: k => { props.delete(k); } }) },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: t => { const o = { text: t, mime: 'text/plain', setMimeType: m => { o.mime = m; return o; }, getContent: () => o.text }; return o; } },
    Session: { getActiveUser: () => ({ getEmail: () => activeEmail }), getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    MailApp: { sent: [], quota: 100, getRemainingDailyQuota() { return this.quota - this.sent.length; }, sendEmail(o) { if (opts.mailFails) throw new Error('mail failed'); this.sent.push(o); } },
    ScriptApp: { getService: () => ({ getUrl: () => opts.execUrl || 'https://script.google.com/macros/s/FAKE/exec' }) },
    // Advanced Drive service (v3): import HTML as a Google Doc, remove it again
    Drive: opts.noDriveService ? undefined : { Files: {
      create: (meta, b) => { const parent = folders.get((meta.parents || [])[0]) || root; const f = mkFile(blob(b.bytes, meta.mimeType, meta.name), parent); f.imported = true; return { id: f.id, name: meta.name }; },
      remove: id => { if (!files.delete(id)) throw new Error('File not found: ' + id); }
    } },
    HtmlService: { createHtmlOutput: html => { const o = { html, title: '', meta: {}, setTitle: t => { o.title = t; return o; }, addMetaTag: (k, v) => { o.meta[k] = v; return o; }, setWidth: () => o, setHeight: () => o, getContent: () => o.html }; return o; },
      createHtmlOutputFromFile: n => { const o = { file: n, title: '', meta: {}, setTitle: t => { o.title = t; return o; }, addMetaTag: (k, v) => { o.meta[k] = v; return o; } }; return o; } },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' }, Permission: { VIEW: 'VIEW', NONE: 'NONE' },
      getRootFolder: () => root,
      getFolderById: id => { const f = folders.get(id); if (!f) throw new Error('no folder'); return f; },
      getFileById: id => { const f = files.get(id); if (!f) throw new Error('No item with the given ID could be found'); return f; }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'UTF-8' },
      computeDigest: (alg, v) => signed(crypto.createHash('sha256').update(toBytes(v)).digest()),
      computeHmacSha256Signature: (v, k) => signed(crypto.createHmac('sha256', toBytes(k)).update(toBytes(v)).digest()),
      base64EncodeWebSafe: v => toBytes(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: s => signed(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
      base64Encode: v => toBytes(v).toString('base64'),
      base64Decode: s => signed(Buffer.from(String(s), 'base64')),
      getUuid: () => crypto.randomUUID(),
      newBlob: (data, mime, name) => blob(typeof data === 'string' ? Buffer.from(data, 'utf8') : toBytes(data), mime, name),
      formatDate: (d, tz, f) => { if (f !== 'yyyy-MM-dd') throw new Error('fmt ' + f); return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
    }
  });
  // Date.now() inside the scripts follows the fake clock
  vm.runInContext(`(() => { const RealDate = Date; globalThis.__clock = { now: ${now} };
    class FakeDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(globalThis.__clock.now); } static now() { return globalThis.__clock.now; } }
    globalThis.Date = FakeDate; })();`, ctx);
  const dir = opts.dir || path.join(__dirname, '..', 'src');
  const src = fs.readdirSync(dir).filter(f => f.endsWith('.gs')).sort().map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n;\n');
  vm.runInContext(src, ctx, { filename: 'gas.js' });

  // every google.script.run call is a fresh execution in Apps Script: per-request caches start empty
  const fresh = () => vm.runInContext('memoReset_(); INI_LOCKED = 0; INI_TZ = "";', ctx);
  const call = (fn, ...args) => { fresh(); const out = vm.runInContext(fn, ctx)(...JSON.parse(JSON.stringify(args))); return out === undefined ? undefined : JSON.parse(JSON.stringify(out)); };
  return {
    ctx, ss, ui, files, folders, props, cache, counts,
    /** Everything the scripts can see (sheets, script properties, Drive), as plain JSON. */
    snapshot: () => ({ v: 1, now, uuid, sheets: sheets.map(x => x._state()), props: [...props], cache: [...cache],
      folders: [...folders.values()].map(d => ({ id: d.id, name: d.name, parent: d.parent ? d.parent.id : null })),
      files: [...files.values()].map(f => ({ id: f.id, name: f.blob.name, mime: f.blob.mime, b64: f.blob.bytes.toString('base64'), parent: f.parent ? f.parent.id : null, sharing: f.sharing, trashed: f.trashed })) }),
    restore(snap) {
      if (!snap || snap.v !== 1) throw new Error('unknown snapshot');
      sheets.length = 0; snap.sheets.forEach(st => { const x = makeSheet(ss, st.name, []); x._load(st); sheets.push(x); });
      props.clear(); snap.props.forEach(([k, v]) => props.set(k, v));
      cache.clear(); (snap.cache || []).forEach(([k, v]) => cache.set(k, v));
      folders.clear(); files.clear();
      snap.folders.forEach(d => { const f = mkFolder(d.name, d.parent ? folders.get(d.parent) : null, d.id); if (!d.parent) root = f; });
      snap.files.forEach(f => { const x = mkFile(blob(Buffer.from(f.b64, 'base64'), f.mime, f.name), folders.get(f.parent) || null, f.id); x.sharing = f.sharing; x.trashed = f.trashed; });
      uuid = snap.uuid; now = snap.now; vm.runInContext('globalThis.__clock.now = ' + now, ctx);
    },
    call,
    run: (name, ...args) => { fresh(); return vm.runInContext(name, ctx)(...args); },
    eval: code => vm.runInContext(code, ctx),
    setNow: ms => { now = ms; vm.runInContext('globalThis.__clock.now = ' + ms, ctx); },
    advance: ms => { now += ms; vm.runInContext('globalThis.__clock.now = ' + now, ctx); },
    asEditor: (email = 'owner@example.com') => { uiAvailable = true; activeEmail = email; },
    asVisitor: () => { uiAvailable = false; activeEmail = ''; },
    tab: n => ss.getSheetByName(n)
  };
}
module.exports = { createFakeGas };
