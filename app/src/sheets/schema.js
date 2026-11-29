// How each table maps onto a tab of the company sheet "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา".
// Column order and Thai headers are exactly the sheet's row 1, so an export can be pasted (or synced) straight in.
import { listProducts } from '../domain/stock.js';

const vatPct = r => r; // the sheet multiplies by (1+G): keep the rate as a fraction (0.07)
export const TABS = {
  'หมวดระบบ': { headers: ['รหัสหมวด', 'ชื่อหมวด', 'ตัวอย่างอุปกรณ์'], rows: db => db.prepare('SELECT code,name,examples FROM categories ORDER BY code').all().map(r => [r.code, r.name, r.examples]) },
  'สินค้า': {
    headers: ['รหัสสินค้า', 'ชื่ออุปกรณ์ / รุ่น', 'หน่วย', 'จุดสั่งซื้อ', 'รับเข้า', 'เบิกออก', 'คงเหลือ', 'สถานะ', 'รหัสหมวด', 'ยี่ห้อ', 'รุ่นผู้ผลิต', 'สเปกทางเทคนิค', 'รหัสผู้จำหน่ายหลัก', 'ต้นทุนอ้างอิงต่อหน่วย', 'ราคาขายอ้างอิงต่อหน่วย'],
    rows: db => listProducts(db, { inactive: true }).map(p => [p.id, p.name, p.unit, p.reorder_point, p.received, p.issued, p.balance, p.status, p.category, p.brand, p.model, p.spec, p.supplier_id || '', p.cost_ref, p.price_ref]),
    computed: [4, 5, 6, 7] // E:H are formulas in the sheet
  },
  'รับเบิก': {
    headers: ['วันที่', 'เลขที่เอกสาร', 'หน้างาน / โครงการ', 'ผู้รับผิดชอบ', 'รหัสสินค้า', 'ประเภท', 'จำนวน', 'หมายเหตุ', 'รหัสบรรทัดเคลื่อนไหว', 'รหัสโครงการ', 'รหัสจุดเก็บ', 'รหัสพนักงาน', 'รหัสผู้จำหน่าย', 'ต้นทุนจริงต่อหน่วย', 'ลิงก์หลักฐาน'],
    rows: db => db.prepare('SELECT * FROM movements ORDER BY rowid').all().map(m => [m.date, m.doc_no, m.site_label, m.responsible, m.product_id, m.type, m.qty, m.note, m.id,
      m.project_id || '', m.location_id, m.employee_id || '', m.supplier_id || '', m.unit_cost == null ? '' : m.unit_cost, m.evidence])
  },
  'ทะเบียนราคา': {
    headers: ['เลขที่ใบเสนอราคา', 'วันที่', 'ลูกค้า', 'โครงการ', 'สถานะ', 'รวมก่อนภาษี', 'อัตรา VAT', 'ยอดสุทธิ', 'รหัสลูกค้า', 'รหัสโครงการ', 'ยืนราคาถึง', 'เงื่อนไขชำระ', 'รหัสผู้จัดทำ', 'ลิงก์ PDF'],
    rows: db => db.prepare('SELECT * FROM quotes ORDER BY created_at').all().map(q => [q.id, q.date, q.customer_name, q.project_name, q.status, q.subtotal, vatPct(q.vat_rate), q.net,
      q.customer_id || '', q.project_id || '', q.valid_until, q.payment_terms, q.author_id || '', q.pdf_link]),
    computed: [5, 7]
  },
  'รายการราคา': {
    headers: ['เลขที่ใบเสนอราคา', 'รายการสินค้า / ค่าแรง', 'หน่วย', 'จำนวน', 'ราคาต่อหน่วย', 'จำนวนเงิน', 'ลำดับในเอกสาร', 'ประเภทรายการ', 'รหัสสินค้า'],
    rows: db => db.prepare('SELECT l.* FROM quote_lines l JOIN quotes q ON q.id=l.quote_id ORDER BY q.created_at, l.seq').all().map(l => [l.quote_id, l.description, l.unit, l.qty, l.unit_price, l.amount, l.seq, l.kind, l.product_id || '']),
    computed: [5]
  },
  'ลูกค้า': { headers: ['รหัสลูกค้า', 'ชื่อบุคคล / นิติบุคคล', 'เลขผู้เสียภาษี', 'สาขา', 'ผู้ติดต่อ', 'โทรศัพท์', 'อีเมล', 'ที่อยู่ออกเอกสาร', 'หมายเหตุ'],
    rows: db => db.prepare('SELECT * FROM customers ORDER BY id').all().map(c => [c.id, c.name, c.tax_id, c.branch, c.contact, c.phone, c.email, c.address, c.note]) },
  'โครงการ': { headers: ['รหัสโครงการ', 'รหัสลูกค้า', 'ชื่อโครงการ', 'ประเภทระบบหลัก', 'ที่อยู่ติดตั้ง', 'ลิงก์แผนที่', 'ผู้ประสานงาน', 'โทรศัพท์หน้างาน', 'รหัสผู้ดูแล', 'วันเริ่ม', 'กำหนดส่ง', 'สถานะ', 'ลิงก์เอกสาร'],
    rows: db => db.prepare('SELECT * FROM projects ORDER BY id').all().map(p => [p.id, p.customer_id, p.name, p.system || '', p.address, p.map_link, p.coordinator, p.site_phone, p.owner_id || '', p.start_date, p.due_date, p.status, p.doc_link]) },
  'ผู้จำหน่าย': { headers: ['รหัสผู้จำหน่าย', 'ชื่อผู้จำหน่าย', 'ผู้ติดต่อ', 'โทรศัพท์', 'อีเมล', 'เลขผู้เสียภาษี', 'ที่อยู่', 'เงื่อนไขชำระ', 'ช่องทางเคลม'],
    rows: db => db.prepare('SELECT * FROM suppliers ORDER BY id').all().map(v => [v.id, v.name, v.contact, v.phone, v.email, v.tax_id, v.address, v.payment_terms, v.claim_channel]) },
  'ทีมงาน': { headers: ['รหัสพนักงาน', 'ชื่อแสดงผล', 'หน้าที่', 'โทรศัพท์งาน', 'อีเมลงาน', 'สถานะ'],
    rows: db => db.prepare('SELECT * FROM employees ORDER BY id').all().map(e => [e.id, e.name, e.duty, e.phone, e.email, e.status]) },
  'จุดเก็บ': { headers: ['รหัสจุดเก็บ', 'ชื่อคลัง / รถช่าง', 'ที่ตั้ง', 'รหัสผู้ดูแล', 'หมายเหตุ'],
    rows: db => db.prepare('SELECT * FROM locations ORDER BY id').all().map(l => [l.id, l.name, l.address, l.keeper_id || '', l.note]) },
  'อุปกรณ์ติดตั้ง': { headers: ['รหัสติดตั้ง', 'รหัสโครงการ', 'รหัสสินค้า', 'เลขประจำเครื่อง (S/N)', 'จุดติดตั้ง', 'วันที่ติดตั้ง', 'รหัสช่าง', 'สิ้นสุดประกัน', 'เลขเอกสารเบิก', 'สถานะ', 'ลิงก์รูป / ผลทดสอบ'],
    rows: db => db.prepare('SELECT * FROM installs ORDER BY id').all().map(i => [i.id, i.project_id, i.product_id, i.serial, i.spot, i.install_date, i.tech_id || '', i.warranty_end, i.req_doc_no, i.status, i.link]) }
};

/** CSV (UTF-8 with BOM so Excel/Sheets read Thai correctly). Cells that start with = + - @ are prefixed with ' (no formula injection). */
export function toCsv(tab, db) {
  const t = TABS[tab];
  if (!t) return null;
  const cell = v => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + [t.headers, ...t.rows(db)].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
