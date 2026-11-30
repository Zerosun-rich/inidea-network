# Brief for developers (Claude Code / Codex)

KIDDEE Samui Journey: customer booking site `/` (TH/EN) + team back office `/admin`. Node ≥ 22.13, zero npm dependencies,
SQLite via `node:sqlite`. Read README.md, run `npm test` (25) and `npm run test:ui` (6) before and after every change.
Brief from the KIDDEE sheet (START tab): keep the flow places → package → date/time → driver → details → booking number; TH/EN and
Asia/Bangkok; price, seats, car and driver queues checked on the server; booking and payment statuses separate; test clashes and double taps;
sheet data is DEV sample; auth, payments and the database get connected per environment before going live.

## Rules that must stay true
- Every booking rule lives in `src/booking.js` and runs inside `tx()` (BEGIN IMMEDIATE): validation that needs other bookings, the clash
  check and the INSERT happen in one transaction. A trip blocks car + driver from `start_ms` to `block_end_ms` (= end + buffer).
- `BLOCKING` (booking.js) decides which bookings hold a slot; `sweepExpired` turns unpaid web holds into `expired`. Keep them in step.
- Status moves only through `BOOKING_MOVES` / `PAYMENT_MOVES`; every move writes `audit` with `booking: a → b` / `payment: a → b`.
- Public API (`/api/public/*`) never returns phone numbers of drivers, staff data, payment refs in full, or other customers' bookings.
  A customer reaches a booking only with booking_id + phone (`findForCustomer`, same error for either wrong).
- Drivers (`jobs:own`) see only their trips, never `price_thb` / `payment_ref` (`forDriver` in app.js).
- Security: CSP without `unsafe-inline` (no inline scripts/styles; use CSS classes or `el.style` via CSSOM); DOM only via `h()` in
  `public/assets/dom.js` (textContent, no innerHTML with data); changes need session + same origin + `x-csrf-token`; scrypt passwords;
  session tokens stored hashed; lockout after 5 failures; parameterised SQL only.
- Table/column names follow the KIDDEE sheet; `bookingsCsv` must keep the sheet's Bookings columns in order.
- Sample data must say "ตัวอย่าง" / "sample" / DEV. Never commit `data/*.sqlite` or `.env`.
- `staticFiles` reads `public/` once at start: restart the server after changing front-end files.
