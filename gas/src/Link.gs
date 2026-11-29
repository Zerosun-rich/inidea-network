/**
 * Link with the server version (หลังบ้านบนเซิร์ฟเวอร์ของบริษัท, ../app). Once linked, the server's database is the master and
 * this sheet is its mirror: the server pushes the tabs that changed, signed with a secret only it and this script know,
 * and this script's own web pages step aside (they would otherwise write into a sheet that the server overwrites).
 *
 * doPost is public on purpose (the server is not a Google user). Each request is checked:
 *   pair — needs the one-time code from the sheet menu (15 minutes, 5 tries) → answers with the long secret
 *   sync — needs HMAC-SHA256(secret, payload), a fresh timestamp newer than the last one (no replays)
 */
const LINK_ORDER = ['categories', 'suppliers', 'employees', 'locations', 'customers', 'projects', 'products', 'quotes', 'lines', 'movements', 'installs'];
const props_ = () => PropertiesService.getScriptProperties();
const linkedTo_ = () => props_().getProperty('INI_LINK_SECRET') ? (props_().getProperty('INI_LINK_SERVER') || '(เซิร์ฟเวอร์ของบริษัท)') : '';
const jsonOut_ = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const hex_ = bytes => bytes.map(b => ((b + 256) % 256).toString(16)).map(x => x.length < 2 ? '0' + x : x).join('');

function doPost(e) {
  memoReset_();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const raw = String(body.payload || '');
    if (!raw || raw.length > 45 * 1024 * 1024) return jsonOut_({ error: 'คำขอไม่ถูกต้อง' });
    const p = JSON.parse(raw);
    if (p.action === 'pair') return jsonOut_(pairIn_(p));
    if (p.action === 'sync') return jsonOut_(syncIn_(raw, String(body.sig || ''), p));
    return jsonOut_({ error: 'คำขอไม่ถูกต้อง' });
  } catch (err) {
    if (/data validation|การตรวจสอบข้อมูล/i.test(String(err && err.message))) return jsonOut_({ error: 'กฎตรวจสอบข้อมูลในชีตไม่รับข้อมูล — เจ้าของเปิดชีตแล้วใช้เมนู IN IDEA NETWORK → ขยายชีตให้รองรับข้อมูลมากขึ้น' });
    if (!(err && err.expose)) console.error('doPost', err && err.stack || err);
    return jsonOut_({ error: err && err.expose ? err.message : 'ชีตบันทึกไม่สำเร็จ' });
  }
}

function pairIn_(p) {
  const pr = props_();
  let cur = null; try { cur = JSON.parse(pr.getProperty('INI_PAIR') || 'null'); } catch (e) { cur = null; }
  if (!cur || !(cur.exp > Date.now())) return { error: 'รหัสหมดอายุหรือใช้ไปแล้ว — ขอรหัสใหม่จากเมนูในชีต' };
  if (!sameText_(String(p.code || '').trim().toUpperCase(), cur.code)) {
    cur.tries = (cur.tries || 0) + 1;
    if (cur.tries >= 5) pr.deleteProperty('INI_PAIR'); else pr.setProperty('INI_PAIR', JSON.stringify(cur));
    return { error: 'รหัสไม่ถูกต้อง' };
  }
  const server = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s"'<>]*)?$/.test(String(p.server || '')) ? String(p.server).slice(0, 200) : '';
  const secret = b64_(randBytes_(32));
  pr.setProperties({ INI_LINK_SECRET: secret, INI_LINK_SERVER: server, INI_LINK_AT: nowIso_(), INI_LINK_TS: '0' });
  pr.deleteProperty('INI_PAIR');
  return { ok: true, secret: secret, sheet: ss_().getName() };
}

function syncIn_(raw, sig, p) {
  const pr = props_(), secret = pr.getProperty('INI_LINK_SECRET');
  if (!secret) return { error: 'ชีตนี้ไม่ได้เชื่อมกับเว็บไซต์แล้ว — เชื่อมใหม่จากเมนูในชีต' };
  if (!sameText_(hex_(Utilities.computeHmacSha256Signature(raw, secret, Utilities.Charset.UTF_8)), sig)) return { error: 'ลายเซ็นไม่ถูกต้อง' };
  const ts = Number(p.ts);
  if (!(ts > Number(pr.getProperty('INI_LINK_TS') || 0)) || Math.abs(Date.now() - ts) > 15 * 60000) return { error: 'คำขอเก่าหรือส่งซ้ำ' };
  const tabs = p.tabs && typeof p.tabs === 'object' ? p.tabs : {};
  return withLock_(() => {
    const written = {};
    LINK_ORDER.filter(k => Array.isArray(tabs[k])).forEach(k => { written[k] = replaceAll_(k, tabs[k]); });
    pr.setProperties({ INI_LINK_TS: String(ts), INI_LINK_LAST: nowIso_() });
    return { ok: true, written: written };
  });
}

/** While linked, this script's own pages point people to the server instead of writing into the mirror. */
function linkedPage_(server) {
  const url = /^https:\/\//.test(server) ? server : '';
  return HtmlService.createHtmlOutput('<!doctype html><html lang="th"><head><meta charset="utf-8"><style>body{font-family:system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#F3F5F8;color:#111318}' +
    '.c{background:#fff;border-radius:14px;padding:28px;max-width:420px;margin:16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}a{display:inline-block;margin-top:14px;background:#1663F0;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none}</style></head>' +
    '<body><div class="c"><h1 style="font-size:20px;margin:0 0 8px">IN IDEA NETWORK</h1><p>ระบบย้ายไปอยู่ที่เว็บไซต์ของบริษัทแล้ว</p>' +
    (url ? '<a href="' + esc_(url) + '" target="_top">ไปที่เว็บไซต์</a> <a href="' + esc_(url.replace(/\/$/, '') + '/admin') + '" target="_top" style="background:#111318">หลังบ้าน</a>' : '') +
    '</div></body></html>').setTitle('IN IDEA NETWORK').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
