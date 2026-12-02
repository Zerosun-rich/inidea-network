// node:crypto for the browser: only what the fake sheet uses (SHA-256, HMAC-SHA256, randomUUID).
const { sha256 } = require('@noble/hashes/sha256');
const { hmac } = require('@noble/hashes/hmac');
const u8 = b => b instanceof Uint8Array ? b : new Uint8Array(b);
function createHash() { let parts = []; const o = { update: b => { parts.push(u8(b)); return o; }, digest: () => Buffer.from(sha256(concat(parts))) }; return o; }
function createHmac(alg, key) { let parts = []; const o = { update: b => { parts.push(u8(b)); return o; }, digest: () => Buffer.from(hmac(sha256, u8(key), concat(parts))) }; return o; }
function concat(a) { const n = a.reduce((s, x) => s + x.length, 0), out = new Uint8Array(n); let i = 0; a.forEach(x => { out.set(x, i); i += x.length; }); return out; }
function randomUUID() { return globalThis.crypto.randomUUID(); }
module.exports = { createHash, createHmac, randomUUID };
