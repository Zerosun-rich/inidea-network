# Brief for developers (Codex / Claude Code)

IN IDEA NETWORK: customer site `/` (UniFi look, 4 services, one CTA "ขอสำรวจหน้างาน") + team back office `/admin`
(shadcn-style; Odoo-style flows). Node ≥ 22.13, zero npm dependencies, SQLite via `node:sqlite`. Read README.md first,
run `npm test` (31 tests), `npm run test:ui` (22 browser checks) and `node test/ui/people.e2e.js` (19) before and after every change.

## Rules that must stay true
- **Customers never see stock, prices or costs.** Public API = `/api/public/site` (services, company contact, published photos)
  and `/api/public/survey`. `test/api.test.js` checks the public JSON for cost/price/stock words — keep it passing.
- **Roles** (`src/perms.js`): tech sees stock but no price/cost; sales sees selling price, never cost; stock sees cost, not price.
  Every admin route declares its permission in `src/app.js`; responses go through `strip()` (removes nested cost/price fields too).
- **Team structure & people pages** (`src/domain/team.js`): `employees.level` หัวหน้า / ลูกน้อง + `lead_id` (one head, who must be an
  active หัวหน้า; a head with ลูกทีม cannot step down or leave). An account whose employee is a หัวหน้า gets `team:lead` in `sessionFor`:
  it sees and approves its ลูกทีม's requisitions (never its own). Pages: `/api/admin/exec` ภาพรวมผู้บริหาร (`exec:view` = owner/admin),
  `/api/admin/team` ทีมของฉัน (heads; executives with `?lead=E-…`), `/api/admin/my` งานของฉัน (everyone). Money only with price:view /
  cost:view. Same numbers as `../gas/src/Team.gs` — change both together.
- **Stock** = Σ รับเข้า − Σ เบิกออก (the sheet formula). A requisition moves stock only at "จ่ายของ" (issue), never below zero at
  the chosen location, inside one `tx()`. Opening balance once per product per location. Statuses come from the sheet's dropdowns.
- **Quotations**: amount = ROUND(qty×price,2), net = ROUND(subtotal×(1+VAT),2); lines editable only in ร่าง; names frozen at ส่งแล้ว.
- **Security**: CSP without `unsafe-inline` (no inline scripts/styles/handlers — use files and CSSOM); every change needs session +
  same origin + `x-csrf-token`; passwords scrypt; session tokens stored hashed; login lockout; all SQL parameterised; HTML escaped
  (`esc()`), DOM built with `textContent` (no `innerHTML` with data); uploads validated by magic bytes and re-encoded on the client.
- **อุปกรณ์ติดตั้ง** (`src/domain/installs.js`, page `#/installs`, card on the project page): one row per device (INS-00001), S/N
  unique per product unless the old row is ถอดคืน, warranty end from months (month ends clamp), ใกล้หมดประกัน = ≤ 30 days.
  Look up = `stock:view`; record = `req:create` or `products:edit`. Same rules as `../gas/src/Installs.gs` — change both together.
- **Ids** match the company sheet: C-0001 P-0001 V-0001 E-0001 W-01 LAN-0001; documents RQ-/RC-/QT-/SR-YYMM-0001 (Asia/Bangkok).
- **Sheet sync** (`src/sheets/`): preferred = `bridge.js` → the sheet's own Apps Script (`../gas/src/Link.gs`): pairing code from the sheet
  menu, HMAC-signed pushes of changed tabs, nightly full push; the URL must match `HOOK_RE` (no other host is ever fetched).
  Service-account path (`gsheets.js`) stays as an alternative: column order/headers = the sheet's row 1; writes RAW.
- **Hosting** (`../render.yaml`): first owner via `INI_SETUP_CODE` (`/api/setup`, only while no account exists); `TRUST_PROXY=1`
  takes the LAST X-Forwarded-For entry; `/healthz`; `/sw.js` is generated and never caches `/api/`.
- Never commit `data/*.sqlite`, `.env`, service-account keys or backups (see `.gitignore`). Sample data must say "ตัวอย่าง".

## Next steps that were left open
- Returns to stock from a job are supported (รับของเข้า → คืนจากหน้างาน); transfers between stores are not built yet.
- Server-side PDF files (now: browser "Save as PDF" from the print page; the sheet version ../gas makes PDFs in Drive).
- LINE/e-mail notification for new survey requests and requisitions waiting.
