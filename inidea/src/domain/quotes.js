// Quotations (ทะเบียนราคา + รายการราคา). amount = ROUND(qty×price,2); net = ROUND(subtotal×(1+VAT),2) — the sheet's formulas.
// Lines can change only in ร่าง; at ส่งแล้ว the customer/project names on the document are frozen (as of the day it was sent).
import { tx, nextId, once, audit, getSettings, LINE_KIND, QUOTE_STATUS } from '../db.js';
import { text, num, round2, round3, bkkDate, addDays, nowIso, fail, ymd, oneOf, link, token, bahtText } from '../util.js';

export const QUOTE_MOVES = { 'ร่าง': ['ส่งแล้ว', 'ยกเลิก'], 'ส่งแล้ว': ['อนุมัติ', 'ยกเลิก', 'ร่าง'], 'อนุมัติ': [], 'ยกเลิก': [] };

export function listQuotes(db, { status = '', q = '', customer = '', project = '' } = {}) {
  const where = [], a = {};
  if (status) { where.push('q.status=:status'); a.status = status; }
  if (customer) { where.push('q.customer_id=:customer'); a.customer = customer; }
  if (project) { where.push('q.project_id=:project'); a.project = project; }
  if (q) { where.push('(q.id LIKE :q OR q.customer_name LIKE :q OR q.project_name LIKE :q)'); a.q = '%' + String(q).slice(0, 60).replace(/[%_]/g, '') + '%'; }
  return db.prepare(`SELECT q.*, e.name AS author_name, (SELECT COUNT(*) FROM quote_lines WHERE quote_id=q.id) AS line_count FROM quotes q
    LEFT JOIN employees e ON e.id=q.author_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY q.created_at DESC LIMIT 500`).all(a);
}
export function getQuote(db, id) {
  const qt = db.prepare('SELECT q.*, e.name AS author_name, e.phone AS author_phone FROM quotes q LEFT JOIN employees e ON e.id=q.author_id WHERE q.id=?').get(String(id))
    || fail('ไม่พบใบเสนอราคา ' + id, 404);
  qt.lines = db.prepare('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY seq').all(qt.id);
  qt.vat_amount = round2(qt.net - qt.subtotal);
  qt.baht_text = bahtText(qt.net);
  qt.customer = qt.customer_id ? db.prepare('SELECT * FROM customers WHERE id=?').get(qt.customer_id) : null;
  qt.project = qt.project_id ? db.prepare('SELECT * FROM projects WHERE id=?').get(qt.project_id) : null;
  qt.moves = QUOTE_MOVES[qt.status];
  return qt;
}

function cleanLines(db, lines) {
  if (!Array.isArray(lines)) fail('รายการไม่ถูกต้อง');
  if (lines.length > 200) fail('รายการเกิน 200 บรรทัด');
  return lines.filter(l => l && (String(l.description || '').trim() || l.product_id)).map((l, i) => {
    const product_id = text(l.product_id, { max: 24 }) || null;
    const p = product_id ? db.prepare('SELECT * FROM products WHERE id=?').get(product_id) || fail('ไม่พบสินค้า ' + product_id) : null;
    const qty = round3(num(l.qty, { gt: true, max: 1e7, label: `จำนวน (บรรทัด ${i + 1}) ` }));
    const unit_price = round2(num(l.unit_price, { max: 1e9, label: `ราคาต่อหน่วย (บรรทัด ${i + 1}) ` }));
    return { seq: i + 1, description: text(l.description || p?.name, { required: true, max: 300, label: `รายละเอียด (บรรทัด ${i + 1})` }),
      unit: text(l.unit || p?.unit, { max: 20, label: 'หน่วย' }), qty, unit_price, amount: round2(qty * unit_price),
      kind: oneOf(l.kind || (p ? 'อุปกรณ์' : 'บริการ'), LINE_KIND, 'ประเภทรายการ'), product_id };
  });
}
const totals = (lines, vat) => { const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0)); return { subtotal, net: round2(subtotal * (1 + vat)) }; };

/** New draft (customer required; project optional) or edit of a draft. */
export function saveQuote(db, actor, input) {
  const s = getSettings(db);
  const id = text(input.id, { max: 20 });
  const customer = db.prepare('SELECT * FROM customers WHERE id=?').get(text(input.customer_id, { required: true, max: 12, label: 'ลูกค้า' })) || fail('ไม่พบลูกค้า');
  const project = input.project_id ? db.prepare('SELECT * FROM projects WHERE id=?').get(String(input.project_id)) || fail('ไม่พบโครงการ') : null;
  if (project && project.customer_id !== customer.id) fail('โครงการนี้เป็นของลูกค้ารายอื่น');
  const vat = input.vat_rate == null || input.vat_rate === '' ? Number(s.vat_rate) : num(input.vat_rate, { max: 0.2, label: 'อัตรา VAT' });
  const date = ymd(input.date) || bkkDate();
  const row = { date, vat_rate: vat, valid_until: ymd(input.valid_until, { label: 'ยืนราคาถึง' }) || addDays(date, Number(s.quote_valid_days) || 30),
    payment_terms: text(input.payment_terms ?? s.payment_terms, { max: 300, label: 'เงื่อนไขชำระ' }), note: text(input.note, { max: 1000, label: 'หมายเหตุ' }),
    pdf_link: link(input.pdf_link, { label: 'ลิงก์ PDF' }) };
  if (row.valid_until < date) fail('วันยืนราคาต้องไม่ก่อนวันที่เอกสาร');
  const lines = cleanLines(db, input.lines || []);
  const t = totals(lines, vat);
  return tx(db, () => {
    const write = qid => {
      db.prepare('DELETE FROM quote_lines WHERE quote_id=?').run(qid);
      const ins = db.prepare('INSERT INTO quote_lines(quote_id,seq,description,unit,qty,unit_price,amount,kind,product_id) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const l of lines) ins.run(qid, l.seq, l.description, l.unit, l.qty, l.unit_price, l.amount, l.kind, l.product_id);
    };
    if (id) {
      const was = db.prepare('SELECT * FROM quotes WHERE id=?').get(id) || fail('ไม่พบใบเสนอราคา', 404);
      if (was.status !== 'ร่าง') fail('แก้ไขได้เฉพาะใบเสนอราคาสถานะ "ร่าง" (กด "กลับเป็นร่าง" ก่อน)', 409);
      db.prepare(`UPDATE quotes SET date=?,customer_name=?,project_name=?,customer_id=?,project_id=?,vat_rate=?,valid_until=?,payment_terms=?,note=?,pdf_link=?,
        subtotal=?,net=?,updated_at=? WHERE id=?`).run(row.date, customer.name, project?.name || '', customer.id, project?.id || null, vat, row.valid_until,
        row.payment_terms, row.note, row.pdf_link, t.subtotal, t.net, nowIso(), id);
      write(id);
      audit(db, actor, 'แก้ไขใบเสนอราคา', 'quote', id, `${lines.length} บรรทัด · สุทธิ ${t.net}`);
      return id;
    }
    return once(db, 'quote', token(input.token), () => {
      const qid = nextId(db, 'QT', { monthly: true });
      db.prepare(`INSERT INTO quotes(id,date,customer_name,project_name,status,subtotal,vat_rate,net,customer_id,project_id,valid_until,payment_terms,author_id,pdf_link,note,
        updated_at,created_by,created_at) VALUES (?,?,?,?,'ร่าง',?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(qid, row.date, customer.name, project?.name || '', t.subtotal, vat, t.net,
        customer.id, project?.id || null, row.valid_until, row.payment_terms, actor.employeeId, row.pdf_link, row.note, nowIso(), actor.userId, nowIso());
      write(qid);
      if (project && project.status === 'สำรวจ') db.prepare("UPDATE projects SET status='เสนอราคา' WHERE id=?").run(project.id);
      audit(db, actor, 'สร้างใบเสนอราคา', 'quote', qid, `${customer.id} ${project?.id || ''} · สุทธิ ${t.net}`);
      return qid;
    });
  });
}

/** ร่าง → ส่งแล้ว (names frozen, needs lines) → อนุมัติ / ยกเลิก; ส่งแล้ว → ร่าง to fix something. */
export function setQuoteStatus(db, actor, id, next, note = '') {
  return tx(db, () => {
    const qt = db.prepare('SELECT * FROM quotes WHERE id=?').get(String(id)) || fail('ไม่พบใบเสนอราคา', 404);
    oneOf(next, QUOTE_STATUS, 'สถานะ');
    if (!QUOTE_MOVES[qt.status].includes(next)) fail(`เปลี่ยนจาก "${qt.status}" เป็น "${next}" ไม่ได้`, 409);
    if (next === 'ส่งแล้ว' && !db.prepare('SELECT 1 FROM quote_lines WHERE quote_id=?').get(qt.id)) fail('ใบเสนอราคายังไม่มีรายการ');
    if (next === 'ส่งแล้ว' && qt.valid_until < bkkDate()) fail('วันยืนราคาเลยมาแล้ว แก้วันยืนราคาก่อนส่ง', 409);
    const now = nowIso();
    if (next === 'ส่งแล้ว') {
      const c = db.prepare('SELECT name FROM customers WHERE id=?').get(qt.customer_id), p = qt.project_id ? db.prepare('SELECT name FROM projects WHERE id=?').get(qt.project_id) : null;
      db.prepare("UPDATE quotes SET status='ส่งแล้ว', customer_name=?, project_name=?, sent_at=?, updated_at=? WHERE id=?").run(c?.name || qt.customer_name, p?.name || qt.project_name, now, now, qt.id);
    } else if (next === 'ร่าง') db.prepare("UPDATE quotes SET status='ร่าง', sent_at='', updated_at=? WHERE id=?").run(now, qt.id);
    else db.prepare('UPDATE quotes SET status=?, decided_at=?, updated_at=? WHERE id=?').run(next, now, now, qt.id);
    if (next === 'อนุมัติ' && qt.project_id) db.prepare("UPDATE projects SET status='รอติดตั้ง' WHERE id=? AND status IN ('สำรวจ','เสนอราคา')").run(qt.project_id);
    audit(db, actor, next === 'ส่งแล้ว' ? 'ส่งใบเสนอราคาให้ลูกค้า' : next === 'อนุมัติ' ? 'ลูกค้าอนุมัติใบเสนอราคา' : next === 'ร่าง' ? 'กลับเป็นร่าง' : 'ยกเลิกใบเสนอราคา',
      'quote', qt.id, `${qt.status} → ${next}${note ? ' · ' + text(note, { max: 200 }) : ''}`);
    return getQuote(db, qt.id);
  });
}

/** A copy as a new draft (e.g. revised offer). */
export function copyQuote(db, actor, id) {
  const qt = getQuote(db, id);
  return saveQuote(db, actor, { customer_id: qt.customer_id, project_id: qt.project_id, vat_rate: qt.vat_rate, payment_terms: qt.payment_terms, note: qt.note,
    lines: qt.lines.map(({ description, unit, qty, unit_price, kind, product_id }) => ({ description, unit, qty, unit_price, kind, product_id })) });
}
