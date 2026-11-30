#!/usr/bin/env node
// Push src/ to the Apps Script project bound to the IN IDEA NETWORK sheet (Apps Script API, clasp's sign-in in ~/.clasprc.json).
// Safety: downloads the live project first (kept in .live/), and refuses when the project holds code this tool did not
// put there (someone edited it in the editor) — merge that by hand first. Usage: node push.js [--check]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
// the script's ID stays out of git: put it in gas/.script-id (Apps Script editor → Project Settings → IDs) or INI_SCRIPT_ID
const SID = process.env.INI_SCRIPT_ID || (fs.existsSync(path.join(__dirname, '.script-id')) ? fs.readFileSync(path.join(__dirname, '.script-id'), 'utf8').trim() : '');
if (!/^[A-Za-z0-9_-]{20,}$/.test(SID)) { console.error('ใส่ ID ของโปรเจกต์ Apps Script ในไฟล์ gas/.script-id ก่อน'); process.exit(2); }
const API = 'https://script.googleapis.com/v1/projects/' + SID;
const SRC = path.join(__dirname, 'src'), LIVE = path.join(__dirname, '.live'), LEDGER = path.join(__dirname, '.pushed.json');
// sign-in: clasp's ~/.clasprc.json; without it (a cloud session whose proxy signs requests to script.googleapis.com) a placeholder token
const rc = path.join(os.homedir(), '.clasprc.json'), cfg = fs.existsSync(rc) ? JSON.parse(fs.readFileSync(rc, 'utf8')) : null;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
async function token() {
  if (!cfg) return 'proxy-signs-this';
  if (cfg.token.expiry_date > Date.now() + 60000) return cfg.token.access_token;
  const r = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: cfg.oauth2ClientSettings.clientId, client_secret: cfg.oauth2ClientSettings.clientSecret, refresh_token: cfg.token.refresh_token, grant_type: 'refresh_token' }) })).json();
  if (!r.access_token) throw new Error('sign-in refresh failed: ' + (r.error || 'unknown'));
  cfg.token.access_token = r.access_token; cfg.token.expiry_date = Date.now() + r.expires_in * 1000;
  fs.writeFileSync(rc, JSON.stringify(cfg), { mode: 0o600 });
  return r.access_token;
}
async function call(p, method = 'GET', body) {
  const r = await fetch(API + p, { method, headers: { authorization: 'Bearer ' + await token(), 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(r.status + ' ' + JSON.stringify(j.error || j));
  return j;
}
const EXT = { SERVER_JS: '.gs', HTML: '.html', JSON: '.json' };
const isDefault = f => f.type === 'SERVER_JS' && /^\s*function myFunction\(\)\s*\{\s*\}\s*$/.test(f.source);
(async () => {
  const live = await call('/content');
  const snap = path.join(LIVE, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(snap, { recursive: true });
  live.files.forEach(f => fs.writeFileSync(path.join(snap, f.name + EXT[f.type]), f.source));
  console.log('live project:', live.files.map(f => f.name + EXT[f.type]).join(', '), '→ saved in', path.relative(__dirname, snap));
  const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : {};
  const foreign = live.files.filter(f => !isDefault(f) && !(f.name === 'appsscript' && !Object.keys(ledger).length) && ledger[f.name + EXT[f.type]] !== sha(f.source));
  if (foreign.length) { console.error('STOP: the live project has code this tool did not push: ' + foreign.map(f => f.name + EXT[f.type]).join(', ') + ' — merge it into src/ first.'); process.exit(2); }
  const files = fs.readdirSync(SRC).filter(f => /\.(gs|html|json)$/.test(f)).sort().map(f => {
    const source = fs.readFileSync(path.join(SRC, f), 'utf8'), name = f.replace(/\.(gs|html|json)$/, '');
    return { name, type: f.endsWith('.gs') ? 'SERVER_JS' : f.endsWith('.html') ? 'HTML' : 'JSON', source };
  });
  if (process.argv.includes('--check')) { console.log('check only: would push', files.map(f => f.name + EXT[f.type]).join(', ')); return; }
  await call('/content', 'PUT', { files });
  const back = await call('/content');
  const bad = files.filter(f => { const b = back.files.find(x => x.name === f.name && x.type === f.type); return !b || b.source !== f.source; });
  if (bad.length || back.files.length !== files.length) throw new Error('verify failed: ' + bad.map(f => f.name).join(', '));
  const next = {}; files.forEach(f => { next[f.name + EXT[f.type]] = sha(f.source); });
  fs.writeFileSync(LEDGER, JSON.stringify(next, null, 1));
  console.log('pushed and verified', files.length, 'files:', files.map(f => f.name + EXT[f.type]).join(', '));
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
