// npm run export → export/<แท็บ>.csv for every tab of the company sheet (same headers, same order). Import each into its tab.
import { mkdirSync, writeFileSync } from 'node:fs';
import { openDb } from '../src/db.js';
import { TABS, toCsv } from '../src/sheets/schema.js';
const db = openDb(process.env.DB_PATH || new URL('../data/inidea.sqlite', import.meta.url).pathname);
const dir = new URL('../export/', import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
for (const tab of Object.keys(TABS)) { writeFileSync(dir + tab + '.csv', toCsv(tab, db)); console.log('export/' + tab + '.csv', TABS[tab].rows(db).length, 'แถว'); }
db.close();
