// The quotation as an A4 page (preview → print / save as PDF in the browser). Every value is HTML-escaped.
import { esc, fmtMoney, fmtQty, bahtText } from './util.js';

const thDate = ymd => {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  return d + ' ' + ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][m - 1] + ' ' + (y + 543);
};

export function quoteHtml(q, customer, settings) {
  const s = settings, c = customer || {};
  const vatPct = Math.round(q.vat_rate * 10000) / 100;
  const rows = q.lines.map(l => `<tr><td class="n">${l.seq}</td><td>${esc(l.description)}<small>${esc(l.kind)}${l.product_id ? ' · ' + esc(l.product_id) : ''}</small></td>
    <td class="r">${fmtQty(l.qty)}</td><td>${esc(l.unit)}</td><td class="r">${fmtMoney(l.unit_price)}</td><td class="r">${fmtMoney(l.amount)}</td></tr>`).join('');
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(q.id)} · ใบเสนอราคา</title><link rel="stylesheet" href="/assets/fonts.css"><link rel="stylesheet" href="/assets/print.css"></head>
<body class="${q.status === 'ร่าง' ? 'draft' : ''}">
<div class="bar"><span>ตัวอย่างก่อนพิมพ์ · ${esc(q.id)} · สถานะ ${esc(q.status)}</span><button type="button" id="printBtn">พิมพ์ / บันทึก PDF</button></div>
<main class="page">
  ${q.status === 'ร่าง' ? '<div class="mark" aria-hidden="true">ร่าง</div>' : ''}
  <header class="head">
    <div><div class="brand">${esc(s.company_name)}</div>${s.company_legal ? `<div>${esc(s.company_legal)}</div>` : ''}
      <div class="muted">${esc(s.company_address)}</div>
      <div class="muted">${[s.company_tax_id && 'เลขประจำตัวผู้เสียภาษี ' + esc(s.company_tax_id), s.company_phone && 'โทร ' + esc(s.company_phone), s.company_email && esc(s.company_email), s.company_line && 'LINE ' + esc(s.company_line)].filter(Boolean).join(' · ')}</div></div>
    <div class="doc"><h1>ใบเสนอราคา</h1><div class="en">QUOTATION</div>
      <dl><dt>เลขที่</dt><dd>${esc(q.id)}</dd><dt>วันที่</dt><dd>${thDate(q.date)}</dd><dt>ยืนราคาถึง</dt><dd>${thDate(q.valid_until)}</dd>${q.author_name ? `<dt>ผู้เสนอ</dt><dd>${esc(q.author_name)}</dd>` : ''}</dl></div>
  </header>
  <section class="to"><div><h2>ลูกค้า</h2><b>${esc(q.customer_name)}</b>${c.branch ? ` (${esc(c.branch)})` : ''}
      <div>${esc(c.address)}</div>${c.tax_id ? `<div>เลขประจำตัวผู้เสียภาษี ${esc(c.tax_id)}</div>` : ''}${c.contact || c.phone ? `<div>${esc(c.contact)} ${c.phone ? 'โทร ' + esc(c.phone) : ''}</div>` : ''}</div>
    ${q.project_name ? `<div><h2>โครงการ / หน้างาน</h2><b>${esc(q.project_name)}</b></div>` : ''}</section>
  <table class="lines"><thead><tr><th class="n">#</th><th>รายละเอียด</th><th class="r">จำนวน</th><th>หน่วย</th><th class="r">ราคาต่อหน่วย</th><th class="r">จำนวนเงิน</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6" class="empty">ยังไม่มีรายการ</td></tr>'}</tbody></table>
  <section class="sum">
    <div class="words">${esc(bahtText(q.net))}</div>
    <dl><dt>รวมเป็นเงิน</dt><dd>${fmtMoney(q.subtotal)}</dd><dt>ภาษีมูลค่าเพิ่ม ${vatPct}%</dt><dd>${fmtMoney(q.vat)}</dd><dt class="net">ยอดสุทธิ (บาท)</dt><dd class="net">${fmtMoney(q.net)}</dd></dl>
  </section>
  <section class="terms">${q.payment_terms ? `<p><b>เงื่อนไขการชำระเงิน</b> ${esc(q.payment_terms)}</p>` : ''}${q.note ? `<p><b>หมายเหตุ</b> ${esc(q.note)}</p>` : ''}${s.quote_footer ? `<p class="muted">${esc(s.quote_footer)}</p>` : ''}</section>
  <section class="sign"><div><span></span>ผู้เสนอราคา<small>${esc(s.company_name)}</small></div><div><span></span>ผู้อนุมัติสั่งซื้อ<small>วันที่ ........./........./.........</small></div></section>
</main><script src="/assets/print.js"></script></body></html>`;
}
