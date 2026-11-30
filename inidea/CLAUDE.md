# Brief for developers (Claude Code / Codex)

IN IDEA NETWORK v2 (rebuilt): customer site `/` (UniFi look, 4 services after OzoneNet, one CTA "ขอสำรวจหน้างาน") + team back office `/admin`
(shadcn layout, Odoo-style flows, mobile first). Database = the company sheet "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา": one table per tab,
statuses = the sheet's dropdowns, CSV headers = row 1 of each tab (`src/sheets.js`). Node ≥ 22.13, zero npm dependencies, `node:sqlite`.
Separate from `../app` (old system, still deployed by `../render.yaml`) and from `../kiddee` (another project — do not touch).
Run `npm test` (21) and `npm run test:ui` (10) before and after every change.

## Rules that must stay true
- Customers never see stock, prices or costs: public API = `/api/public/site`, `/api/public/survey`, `/media/:id` (published photos only).
- Roles (`src/auth.js` PERMS): sales never cost; stock never selling price; tech neither. Every team route names a permission; every response goes
  through `strip()`. Technicians see only their own requisitions and a short project list.
- Stock = Σ รับเข้า − Σ เบิกออก. Opening balance once per product per store. A requisition moves stock only at "จ่ายของ" (issue), inside `tx()`,
  never below zero at the chosen store; the movement's doc_no is the requisition number. Nobody approves their own requisition.
- Quotations: amount = ROUND(qty×price,2); net = ROUND(subtotal×(1+VAT),2); lines editable only in ร่าง; names frozen at ส่งแล้ว;
  moves in `QUOTE_MOVES`. Approved quote → project รอติดตั้ง; first issue → กำลังติดตั้ง.
- Ids: C-0001 P-0001 V-0001 E-0001 W-01 LAN-0001 I-0001 WK-0001; documents RQ-/RC-/QT-/SR-YYMM-0001 (Asia/Bangkok); MV-000001.
- Security: CSP without `unsafe-inline` (no inline scripts/styles; CSS classes or `el.style` via CSSOM); DOM only via `h()` (textContent);
  print page escapes everything; changes need session + same origin + `x-csrf-token`; scrypt; hashed session tokens; lockout; parameterised SQL;
  forms send an idempotency `token`; uploads checked by magic bytes; CSV cells starting with = + - @ are neutralised.
- Sample data says "ตัวอย่าง". Never commit `data/*.sqlite`, `.env`, keys. `staticFiles` reads `public/` at start: restart after front-end changes.

## Open next steps
- Automatic server-side push to the company sheet (reuse the bridge idea from `../app/src/sheets/bridge.js` with `src/sheets.js`).
- Transfers between stores; LINE/e-mail notifications for new survey requests and requisitions waiting; server-side PDF files.
