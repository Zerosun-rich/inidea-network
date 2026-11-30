// Quotation as an A4 page (preview before PDF): the browser's "Save as PDF" makes the file. Every value goes through esc().
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 3 });
const thDate = ymd => ymd ? new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }) : '-';

export function quoteHtml(q, s) {
  const c = q.customer || {}, p = q.project || {};
  const draft = q.status === 'ร่าง' ? '<div class="stamp">ร่าง — ยังไม่ได้ส่งลูกค้า</div>' : q.status === 'ยกเลิก' ? '<div class="stamp bad">ยกเลิกแล้ว</div>' : '';
  const rows = q.lines.map(l => `<tr><td class="c">${l.seq}</td><td>${esc(l.description)}${l.kind !== 'อุปกรณ์' ? ` <span class="kind">${esc(l.kind)}</span>` : ''}</td>
    <td class="c">${esc(l.unit)}</td><td class="r">${qty(l.qty)}</td><td class="r">${money(l.unit_price)}</td><td class="r">${money(l.amount)}</td></tr>`).join('');
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(q.id)} · ใบเสนอราคา · ${esc(s.company_name)}</title><meta name="robots" content="noindex">
<link rel="stylesheet" href="/assets/fonts.css"><link rel="stylesheet" href="/assets/print.css"><script src="/assets/print.js" defer></script></head><body>
<div class="bar"><a href="/admin#/quotes/${esc(q.id)}">← กลับ</a><span>ตรวจหน้าตาก่อน แล้วกด "พิมพ์ / บันทึก PDF" (เลือกปลายทาง "บันทึกเป็น PDF")</span><button type="button" id="print">พิมพ์ / บันทึก PDF</button></div>
<main class="page">${draft}
<header class="head"><div class="co"><img src="/assets/img/mark.svg" alt="" width="44" height="44"><div><b>${esc(s.company_legal || s.company_name)}</b>
<p>${esc(s.company_address)}</p><p>${s.company_tax_id ? 'เลขผู้เสียภาษี ' + esc(s.company_tax_id) + ' · ' : ''}${esc(s.company_phone)}${s.company_email ? ' · ' + esc(s.company_email) : ''}</p></div></div>
<div class="doc"><h1>ใบเสนอราคา</h1><p class="sub">QUOTATION</p><dl><dt>เลขที่</dt><dd>${esc(q.id)}</dd><dt>วันที่</dt><dd>${thDate(q.date)}</dd><dt>ยืนราคาถึง</dt><dd>${thDate(q.valid_until)}</dd></dl></div></header>
<section class="to"><div><h2>เสนอราคาให้</h2><p><b>${esc(q.customer_name)}</b>${c.branch ? ' (' + esc(c.branch) + ')' : ''}</p><p>${esc(c.address)}</p>
<p>${c.tax_id ? 'เลขผู้เสียภาษี ' + esc(c.tax_id) : ''}</p><p>${esc(c.contact)}${c.phone ? ' · ' + esc(c.phone) : ''}</p></div>
<div><h2>โครงการ</h2><p><b>${esc(q.project_name || '-')}</b></p><p>${esc(p.address)}</p></div></section>
<table><thead><tr><th class="c">#</th><th>รายละเอียด</th><th class="c">หน่วย</th><th class="r">จำนวน</th><th class="r">ราคาต่อหน่วย</th><th class="r">จำนวนเงิน (บาท)</th></tr></thead>
<tbody>${rows || '<tr><td colspan="6" class="c">ยังไม่มีรายการ</td></tr>'}</tbody></table>
<section class="sum"><div class="words">(${esc(q.baht_text)})</div><dl><dt>รวมเป็นเงิน</dt><dd>${money(q.subtotal)}</dd><dt>ภาษีมูลค่าเพิ่ม ${+(q.vat_rate * 100).toFixed(2)}%</dt><dd>${money(q.vat_amount)}</dd>
<dt class="net">ยอดสุทธิ</dt><dd class="net">${money(q.net)}</dd></dl></section>
<section class="terms"><h2>เงื่อนไข</h2><p>${esc(q.payment_terms)}</p>${q.note ? `<p>${esc(q.note)}</p>` : ''}<p class="fine">${esc(s.quote_footer)}</p></section>
<footer class="sign"><div><span></span><p>ผู้เสนอราคา${q.author_name ? ' · ' + esc(q.author_name) : ''}</p></div><div><span></span><p>ผู้อนุมัติสั่งซื้อ (ลูกค้า) · วันที่ ....../....../......</p></div></footer>
</main></body></html>`;
}
