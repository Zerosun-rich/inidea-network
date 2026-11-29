# Brief for developers (Codex / Claude Code)

IN IDEA NETWORK: customer site `/` (UniFi look, 4 services, one CTA "ขอสำรวจหน้างาน") + team back office `/admin`
(shadcn-style; Odoo-style flows). Node ≥ 22.13, zero npm dependencies, SQLite via `node:sqlite`. Read README.md first,
run `npm test` (19 tests) and `npm run test:ui` (22 browser checks) before and after every change.

## Rules that must stay true
- **Customers never see stock, prices or costs.** Public API = `/api/public/site` (services, company contact, published photos)
  and `/api/public/survey`. `test/api.test.js` checks the public JSON for cost/price/stock words — keep it passing.
- **Roles** (`src/perms.js`): tech sees stock but no price/cost; sales sees selling price, never cost; stock sees cost, not price.
  Every admin route declares its permission in `src/app.js`; responses go through `strip()` (removes nested cost/price fields too).
- **Stock** = Σ รับเข้า − Σ เบิกออก (the sheet formula). A requisition moves stock only at "จ่ายของ" (issue), never below zero at
  the chosen location, inside one `tx()`. Opening balance once per product per location. Statuses come from the sheet's dropdowns.
- **Quotations**: amount = ROUND(qty×price,2), net = ROUND(subtotal×(1+VAT),2); lines editable only in ร่าง; names frozen at ส่งแล้ว.
- **Security**: CSP without `unsafe-inline` (no inline scripts/styles/handlers — use files and CSSOM); every change needs session +
  same origin + `x-csrf-token`; passwords scrypt; session tokens stored hashed; login lockout; all SQL parameterised; HTML escaped
  (`esc()`), DOM built with `textContent` (no `innerHTML` with data); uploads validated by magic bytes and re-encoded on the client.
- **Ids** match the company sheet: C-0001 P-0001 V-0001 E-0001 W-01 LAN-0001; documents RQ-/RC-/QT-/SR-YYMM-0001 (Asia/Bangkok).
- **Sheet sync** (`src/sheets/`): preferred = `bridge.js` → the sheet's own Apps Script (`../gas/src/Link.gs`): pairing code from the sheet
  menu, HMAC-signed pushes of changed tabs, nightly full push; the URL must match `HOOK_RE` (no other host is ever fetched).
  Service-account path (`gsheets.js`) stays as an alternative: column order/headers = the sheet's row 1; writes RAW.
- **Hosting** (`../render.yaml`): first owner via `INI_SETUP_CODE` (`/api/setup`, only while no account exists); `TRUST_PROXY=1`
  takes the LAST X-Forwarded-For entry; `/healthz`; `/sw.js` is generated and never caches `/api/`.
- Never commit `data/*.sqlite`, `.env`, service-account keys or backups (see `.gitignore`). Sample data must say "ตัวอย่าง".

## Next steps that were left open
- Returns to stock from a job are supported (รับของเข้า → คืนจากหน้างาน); transfers between stores and the อุปกรณ์ติดตั้ง (S/N) screen are not built yet (table and sheet export exist).
- Server-side PDF files (now: browser "Save as PDF" from the print page; the sheet version ../gas makes PDFs in Drive).
- LINE/e-mail notification for new survey requests and requisitions waiting.
