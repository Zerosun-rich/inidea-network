// Live mirror of the database in the company Google Sheet, through the Apps Script that lives in that sheet
// (no Google Cloud project or service account needed).
//  1. Pairing: the sheet owner opens the sheet menu "IN IDEA NETWORK → เชื่อมกับเว็บไซต์ของบริษัท", copies the connection
//     code (the script's web-app URL + "#" + a one-time code, valid 15 minutes) and pastes it in หลังบ้าน → ชีตบริษัท.
//     The script answers with a long random secret that only it and this server know.
//  2. Every change: a few seconds later the tabs whose content changed are sent, signed with HMAC-SHA256 of that secret.
//     The script rewrites those tabs (formula columns stay formulas) and refuses anything unsigned, old or replayed.
//  3. Every night (03:xx Bangkok time) and on "ซิงก์ทั้งหมด": all tabs, which also repairs hand edits in the sheet.
// Direction: database → sheet. The sheet is a read-only mirror for the owner; the team works in the app.
import { createHmac, createHash } from 'node:crypto';
import { listProducts } from '../domain/stock.js';
import { audit } from '../domain/audit.js';
import { UserError } from '../util.js';

export const HOOK_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,140}\/exec$/;
/** Tabs in write order: the sheet's validation lists point at tabs written before them. */
export const ORDER = ['categories', 'suppliers', 'employees', 'locations', 'customers', 'projects', 'products', 'quotes', 'lines', 'movements', 'installs'];
const s = v => v == null ? '' : v;

/** Rows per tab, with the field names the sheet's script uses (its TABS in Config.gs). */
export function sheetRows(db) {
  const all = sql => db.prepare(sql).all();
  return {
    categories: all('SELECT code,name,examples FROM categories ORDER BY code').map(c => ({ code: c.code, name: c.name, examples: s(c.examples) })),
    suppliers: all('SELECT * FROM suppliers ORDER BY id').map(v => ({ id: v.id, name: v.name, contact: s(v.contact), phone: s(v.phone), email: s(v.email), tax_id: s(v.tax_id),
      address: s(v.address), payment_terms: s(v.payment_terms), claim_channel: s(v.claim_channel) })),
    employees: all('SELECT * FROM employees ORDER BY id').map(e => ({ id: e.id, name: e.name, duty: s(e.duty), phone: s(e.phone), email: s(e.email), status: s(e.status), level: s(e.level), lead_id: s(e.lead_id) })),
    locations: all('SELECT * FROM locations ORDER BY id').map(l => ({ id: l.id, name: l.name, address: s(l.address), keeper_id: s(l.keeper_id), note: s(l.note), inactive: l.active ? '' : 'ปิดใช้' })),
    customers: all('SELECT * FROM customers ORDER BY id').map(c => ({ id: c.id, name: c.name, tax_id: s(c.tax_id), branch: s(c.branch), contact: s(c.contact), phone: s(c.phone),
      email: s(c.email), address: s(c.address), note: s(c.note) })),
    projects: all('SELECT * FROM projects ORDER BY id').map(p => ({ id: p.id, customer_id: p.customer_id, name: p.name, system: s(p.system), address: s(p.address), map_link: s(p.map_link),
      coordinator: s(p.coordinator), site_phone: s(p.site_phone), owner_id: s(p.owner_id), start_date: s(p.start_date), due_date: s(p.due_date), status: p.status, doc_link: s(p.doc_link), lead_id: s(p.lead_id) })),
    products: listProducts(db, { inactive: true }).sort((a, b) => a.id < b.id ? -1 : 1).map(p => ({ id: p.id, name: p.name, unit: p.unit, reorder_point: p.reorder_point, category: p.category,
      brand: s(p.brand), model: s(p.model), spec: s(p.spec), supplier_id: s(p.supplier_id), cost_ref: p.cost_ref, price_ref: p.price_ref, inactive: p.active ? '' : 'เลิกใช้' })),
    quotes: all('SELECT * FROM quotes ORDER BY created_at, id').map(q => ({ id: q.id, date: q.date, customer_name: q.customer_name, project_name: s(q.project_name), status: q.status,
      vat_rate: q.vat_rate, customer_id: s(q.customer_id), project_id: s(q.project_id), valid_until: s(q.valid_until), payment_terms: s(q.payment_terms), author_id: s(q.author_id),
      pdf_link: s(q.pdf_link), note: s(q.note), sent_at: s(q.sent_at), decided_at: s(q.decided_at), updated_at: s(q.updated_at) })),
    lines: all('SELECT l.* FROM quote_lines l JOIN quotes q ON q.id=l.quote_id ORDER BY q.created_at, q.id, l.seq').map(l => ({ quote_id: l.quote_id, description: l.description,
      unit: s(l.unit), qty: l.qty, unit_price: l.unit_price, seq: l.seq, kind: l.kind, product_id: s(l.product_id) })),
    movements: all('SELECT * FROM movements ORDER BY created_at, id').map(m => ({ date: m.date, doc_no: m.doc_no, site_label: s(m.site_label), responsible: s(m.responsible),
      product_id: m.product_id, type: m.type, qty: m.qty, note: s(m.note), id: m.id, project_id: s(m.project_id), location_id: m.location_id, employee_id: s(m.employee_id),
      supplier_id: s(m.supplier_id), unit_cost: m.unit_cost == null ? '' : m.unit_cost, evidence: s(m.evidence) })),
    installs: all('SELECT * FROM installs ORDER BY id').map(i => ({ id: i.id, project_id: i.project_id, product_id: i.product_id, serial: s(i.serial), spot: s(i.spot),
      install_date: s(i.install_date), tech_id: s(i.tech_id), warranty_end: s(i.warranty_end), req_doc_no: s(i.req_doc_no), status: i.status, link: s(i.link) }))
  };
}

const KEYS = ['sheet_hook_url', 'sheet_hook_secret', 'sheet_linked_at', 'sheet_sheet_name', 'sheet_last_sync', 'sheet_last_error', 'sheet_hashes'];
const getKV = (db, k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value || '';
const setKV = (db, k, v) => db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v ?? ''));
const bkkHour = ms => new Date(ms + 7 * 3600_000).getUTCHours();
const bkkDay = ms => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

export function createBridge({ db, fetchImpl = globalThis.fetch, log = console, now = () => Date.now(), delayMs = 4000, publicUrl = '' }) {
  let timer = null, running = null, again = false, failures = 0, nightlyDone = '';
  const post = async (url, body) => {
    const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'follow', signal: AbortSignal.timeout(90_000) });
    const text = await r.text();
    let d; try { d = JSON.parse(text); } catch { throw new Error(r.status === 200 ? 'ชีตตอบกลับไม่ถูกต้อง (ตรวจว่า Deploy สคริปต์ในชีตเป็น "ทุกคน")' : 'เชื่อมต่อชีตไม่ได้ (' + r.status + ')'); }
    if (d && d.error) throw new UserError('ชีตตอบว่า: ' + d.error, 400);
    return d;
  };
  const sign = (secret, payload) => createHmac('sha256', secret).update(payload).digest('hex');

  const bridge = {
    linked: () => !!(getKV(db, 'sheet_hook_url') && getKV(db, 'sheet_hook_secret')),
    status() {
      return { configured: bridge.linked(), mode: bridge.linked() ? 'bridge' : null, sheet: getKV(db, 'sheet_sheet_name'), linked_at: getKV(db, 'sheet_linked_at'),
        last_sync: getKV(db, 'sheet_last_sync'), last_error: getKV(db, 'sheet_last_error'), pending: !!timer || !!running };
    },
    /** Paste of "https://script.google.com/macros/s/…/exec#CODE" from the sheet menu. */
    async link(actor, code) {
      const raw = String(code || '').trim(), i = raw.lastIndexOf('#');
      const url = i > 0 ? raw.slice(0, i) : '', pair = i > 0 ? raw.slice(i + 1).trim() : '';
      if (!HOOK_RE.test(url) || !/^[A-Za-z0-9-]{6,40}$/.test(pair)) throw new UserError('รหัสเชื่อมต่อไม่ถูกต้อง — คัดลอกทั้งบรรทัดจากเมนูในชีต (ขึ้นต้นด้วย https://script.google.com/)');
      const d = await post(url, { payload: JSON.stringify({ action: 'pair', code: pair, server: publicUrl, ts: now() }) });
      if (!d || !d.ok || typeof d.secret !== 'string' || d.secret.length < 32) throw new UserError('ชีตไม่ยอมรับรหัสนี้ — ขอรหัสใหม่จากเมนูในชีต (ใช้ได้ 15 นาทีและครั้งเดียว)');
      setKV(db, 'sheet_hook_url', url); setKV(db, 'sheet_hook_secret', d.secret); setKV(db, 'sheet_linked_at', new Date(now()).toISOString());
      setKV(db, 'sheet_sheet_name', String(d.sheet || '').slice(0, 200)); setKV(db, 'sheet_hashes', '{}'); setKV(db, 'sheet_last_error', '');
      audit(db, actor, 'เชื่อมชีตบริษัท', 'sheet', '', String(d.sheet || ''));
      await bridge.run({ full: true }).catch(() => { /* status shows the error */ });
      return bridge.status();
    },
    unlink(actor) {
      KEYS.forEach(k => db.prepare('DELETE FROM settings WHERE key=?').run(k));
      audit(db, actor, 'ยกเลิกการเชื่อมชีตบริษัท', 'sheet', '');
      return bridge.status();
    },
    /** Call after every change; the push happens a few seconds later, once for a burst of changes. */
    schedule(ms = delayMs) {
      if (!bridge.linked()) return;
      if (running) { again = true; return; }
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; bridge.run().catch(() => {}); }, ms);
      if (timer.unref) timer.unref();
    },
    /** Push the tabs that changed since the last good push (all tabs with full=true). */
    async run({ full = false } = {}) {
      if (!bridge.linked()) return { skipped: true };
      if (running) { again = true; return running; }
      running = (async () => {
        const url = getKV(db, 'sheet_hook_url'), secret = getKV(db, 'sheet_hook_secret');
        let hashes = {}; try { hashes = JSON.parse(getKV(db, 'sheet_hashes') || '{}'); } catch { hashes = {}; }
        const rows = sheetRows(db), tabs = {}, next = { ...hashes };
        for (const k of ORDER) {
          const h = createHash('sha256').update(JSON.stringify(rows[k])).digest('hex');
          if (full || hashes[k] !== h) tabs[k] = rows[k];
          next[k] = h;
        }
        if (!Object.keys(tabs).length) return { ok: true, written: {} };
        const payload = JSON.stringify({ action: 'sync', ts: now(), full, order: ORDER.filter(k => k in tabs), tabs });
        try {
          const d = await post(url, { payload, sig: sign(secret, payload) });
          if (!d || !d.ok) throw new Error('ชีตไม่ตอบรับการบันทึก');
          setKV(db, 'sheet_hashes', JSON.stringify(next)); setKV(db, 'sheet_last_sync', new Date(now()).toISOString()); setKV(db, 'sheet_last_error', '');
          failures = 0;
          return d;
        } catch (e) {
          failures++;
          setKV(db, 'sheet_last_error', (e.message || String(e)).slice(0, 300) + ' · ' + new Date(now()).toISOString());
          log.error('[sheet]', e.message || e);
          const wait = Math.min(15 * 60_000, 30_000 * 2 ** Math.min(failures - 1, 5)); // 30 s, 1, 2, 4, 8, 15 min
          clearTimeout(timer); timer = setTimeout(() => { timer = null; bridge.run({ full }).catch(() => {}); }, wait);
          if (timer.unref) timer.unref();
          throw e;
        }
      })();
      try { return await running; }
      finally { running = null; if (again) { again = false; bridge.schedule(); } }
    },
    /** Called every few minutes: one full push per night between 03:00 and 04:00 Bangkok time. */
    tick() {
      const t = now();
      if (bridge.linked() && bkkHour(t) === 3 && nightlyDone !== bkkDay(t)) { nightlyDone = bkkDay(t); bridge.run({ full: true }).catch(() => {}); }
    }
  };
  return bridge;
}
