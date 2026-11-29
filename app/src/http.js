// HTTP plumbing: security headers, JSON bodies with size limits, cookies, static files from a fixed list.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { UserError } from './util.js';

export const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; " +
  "form-action 'self'; base-uri 'none'; manifest-src 'self'; frame-src 'self'; frame-ancestors 'none'"; // frame-src: the quotation preview (same site only)

export function securityHeaders(res, { secure = false, frameSelf = false } = {}) {
  res.setHeader('Content-Security-Policy', frameSelf ? CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'") : CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', frameSelf ? 'SAMEORIGIN' : 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

export function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  if (res.headersSent) return;
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(data);
}
export const json = (res, status, obj, extra) => send(res, status, obj, 'application/json; charset=utf-8', extra);

/** Read a JSON body: only application/json, never larger than `limit` bytes. */
export async function readJson(req, limit = 64 * 1024) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const empty = !req.headers['transfer-encoding'] && !Number(req.headers['content-length'] || 0);
  if (!type && empty) return {}; // e.g. sign out: nothing to read
  if (type !== 'application/json') throw new UserError('รูปแบบคำขอไม่ถูกต้อง', 415);
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > limit) throw new UserError('ข้อมูลใหญ่เกินไป', 413);
  let size = 0; const parts = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new UserError('ข้อมูลใหญ่เกินไป', 413);
    parts.push(chunk);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0;
    return v;
  } catch { throw new UserError('ข้อมูลไม่ถูกต้อง', 400); }
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { const k = part.slice(0, i).trim(); if (!(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim()); }
  }
  return out;
}
export function cookie(name, value, { maxAge, secure }) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}${maxAge != null ? '; Max-Age=' + maxAge : ''}`;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };
/** Every file under public/ is read once at start; only those exact URLs are ever served (no path tricks possible). */
export function staticFiles(dir) {
  const map = new Map();
  const walk = d => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (name.startsWith('.')) continue;
      if (statSync(full).isDirectory()) { walk(full); continue; }
      const type = TYPES[extname(name).toLowerCase()];
      if (!type) continue;
      const body = readFileSync(full);
      map.set('/' + relative(dir, full).split(sep).join('/'), { body, type, etag: '"' + createHash('sha1').update(body).digest('base64url').slice(0, 20) + '"' });
    }
  };
  walk(dir);
  // pretty URLs for the two pages
  if (map.has('/index.html')) map.set('/', map.get('/index.html'));
  if (map.has('/admin/index.html')) { map.set('/admin', map.get('/admin/index.html')); map.set('/admin/', map.get('/admin/index.html')); }
  return map;
}
export function serveStatic(req, res, files, path) {
  const f = files.get(path);
  if (!f) return false;
  const html = f.type.startsWith('text/html');
  res.setHeader('Cache-Control', html ? 'no-cache' : 'public, max-age=3600');
  res.setHeader('ETag', f.etag);
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304); res.end(); return true; }
  res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.body.length });
  res.end(req.method === 'HEAD' ? undefined : f.body);
  return true;
}
