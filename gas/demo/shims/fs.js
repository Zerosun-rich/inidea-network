// node:fs for the browser: the Apps Script sources are embedded at build time (see build-demo.mjs).
const files = require('./gas-sources.json');
module.exports = { readdirSync: () => Object.keys(files), readFileSync: p => files[String(p).split('/').pop()] };
