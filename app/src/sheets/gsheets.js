// Server-side sync to the company Google Sheet with a service account (no npm packages: JWT signed with node:crypto).
// Direction: the app is the system of record → the sheet is a mirror for reports. The sheet is never shared with customers.
// Safety: a tab is written only if its row 1 still has exactly our headers; values go in RAW (text never becomes a formula).
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TABS } from './schema.js';

const b64url = s => Buffer.from(s).toString('base64url');
const colName = n => { let s = ''; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
const q = tab => "'" + tab.replace(/'/g, "''") + "'";

export class SheetsClient {
  constructor({ keyFile, key, fetchImpl = globalThis.fetch, tokenUrl = 'https://oauth2.googleapis.com/token', api = 'https://sheets.googleapis.com/v4/spreadsheets' }) {
    this.key = key || JSON.parse(readFileSync(keyFile, 'utf8'));
    if (!this.key.client_email || !this.key.private_key) throw new Error('ไฟล์ service account ไม่ถูกต้อง');
    Object.assign(this, { fetch: fetchImpl, tokenUrl, api, tok: null, exp: 0 });
  }
  get email() { return this.key.client_email; }
  async token() {
    if (this.tok && this.exp > Date.now() + 60_000) return this.tok;
    const now = Math.floor(Date.now() / 1000);
    const unsigned = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' +
      b64url(JSON.stringify({ iss: this.key.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: this.tokenUrl, iat: now, exp: now + 3600 }));
    const jwt = unsigned + '.' + createSign('RSA-SHA256').update(unsigned).sign(this.key.private_key, 'base64url');
    const r = await this.fetch(this.tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString() });
    const d = await r.json();
    if (!r.ok || !d.access_token) throw new Error('Google ไม่ให้สิทธิ์ service account: ' + (d.error_description || d.error || r.status));
    this.tok = d.access_token; this.exp = Date.now() + (d.expires_in || 3600) * 1000;
    return this.tok;
  }
  async call(method, path, body) {
    const r = await this.fetch(this.api + path, { method, headers: { authorization: 'Bearer ' + await this.token(), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('Google Sheets ' + r.status + ': ' + (d.error && d.error.message || '') + (r.status === 403 ? ' — แชร์ชีตให้ ' + this.email + ' เป็นผู้แก้ไขก่อน' : ''));
    return d;
  }
  get(id, range) { return this.call('GET', `/${id}/values/${encodeURIComponent(range)}`); }
  clear(id, range) { return this.call('POST', `/${id}/values/${encodeURIComponent(range)}:clear`, {}); }
  update(id, range, values) { return this.call('PUT', `/${id}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, { range, majorDimension: 'ROWS', values }); }
}

/** Write every tab (rows 2…) from the database. Stops before writing anything if a tab's headers were changed in the sheet. */
export async function pushAll(db, client, sheetId, { tabs = Object.keys(TABS) } = {}) {
  const plan = [];
  for (const tab of tabs) {
    const t = TABS[tab];
    if (!t) throw new Error('ไม่รู้จักแท็บ ' + tab);
    const head = ((await client.get(sheetId, q(tab) + '!1:1')).values || [[]])[0] || [];
    if (t.headers.some((h, i) => String(head[i] || '').trim() !== h)) throw new Error(`หัวคอลัมน์แท็บ "${tab}" ในชีตไม่ตรงกับระบบ — ไม่ได้เขียนอะไรเลย (คาดว่า: ${t.headers.join(' | ')})`);
    plan.push({ tab, t, rows: t.rows(db).map(r => r.map(v => v == null ? '' : v)) });
  }
  const out = [];
  for (const { tab, t, rows } of plan) {
    const last = colName(t.headers.length - 1);
    await client.clear(sheetId, `${q(tab)}!A2:${last}`);
    if (rows.length) await client.update(sheetId, `${q(tab)}!A2:${last}${rows.length + 1}`, rows);
    out.push({ tab, rows: rows.length });
  }
  return out;
}

/** From the environment: INI_SHEET_ID + INI_SA_FILE (path to the service-account JSON, kept outside the project and out of git). */
export function sheetsFromEnv(env = process.env) {
  if (!env.INI_SHEET_ID || !env.INI_SA_FILE) return null;
  return { sheetId: env.INI_SHEET_ID, client: new SheetsClient({ keyFile: env.INI_SA_FILE }) };
}
