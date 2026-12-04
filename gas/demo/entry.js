// The demo's "Apps Script": the real gas/src/*.gs on an in-memory company sheet with sample data.
const { createFakeGas } = require('../test/fakegas.js');
const { seedDemo, DEMO_PASSWORD } = require('../test/seed.js');
window.__iniDemo = { createFakeGas, seedDemo, DEMO_PASSWORD };
