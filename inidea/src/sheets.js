// The company sheet's tabs, column for column (row 1 headers copied from the sheet). Used for CSV export and, later, server-side sync.
import { listProducts } from './domain/stock.js';

const yes = v => v ? 'TRUE' : 'FALSE';
export const TABS = {
  'สินค้า': { headers: ['รหัสสินค้า', 'ชื่ออุปกรณ์ / รุ่น', 'หน่วย', 'จุดสั่งซื้อ', 'รับเข้า', 'เบิกออก', 'คงเหลือ', 'สถานะ', 'รหัสหมวด', 'ยี่ห้อ', 'รุ่นผู้ผลิต', 'สเปกทางเทคนิค', 'รหัสผู้จำหน่ายหลัก', 'ต้นทุนอ้างอิงต่อหน่วย', 'ราคาขายอ้างอิงต่อหน่วย', 'เลิกใช้ (ระบบ)'],
    rows: db => listProducts(db, { inactive: true }).map(p => [p.id, p.name, p.unit, p.reorder_point, p.received, p.issued, p.balance, p.status, p.category, p.brand, p.model, p.spec, p.supplier_id || '', p.cost_ref, p.price_ref, yes(!p.active)]) },
  'รับเบิก': { headers: ['วันที่', 'เลขที่เอกสาร', 'หน้างาน / โครงการ', 'ผู้รับผิดชอบ', 'รหัสสินค้า', 'ประเภท', 'จำนวน', 'หมายเหตุ', 'รหัสบรรทัดเคลื่อนไหว', 'รหัสโครงการ', 'รหัสจุดเก็บ', 'รหัสพนักงาน', 'รหัสผู้จำหน่าย', 'ต้นทุนจริงต่อหน่วย', 'ลิงก์หลักฐาน'],
    rows: db => db.prepare('SELECT * FROM movements ORDER BY rowid').all().map(m => [m.date, m.doc_no, m.site_label, m.responsible, m.product_id, m.type, m.qty, m.note, m.id, m.project_id || '', m.location_id, m.employee_id || '', m.supplier_id || '', m.unit_cost ?? '', m.evidence]) },
  'ทะเบียนราคา': { headers: ['เลขที่ใบเสนอราคา', 'วันที่', 'ลูกค้า', 'โครงการ', 'สถานะ', 'รวมก่อนภาษี', 'อัตรา VAT', 'ยอดสุทธิ', 'รหัสลูกค้า', 'รหัสโครงการ', 'ยืนราคาถึง', 'เงื่อนไขชำระ', 'รหัสผู้จัดทำ', 'ลิงก์ PDF', 'หมายเหตุบนเอกสาร (ระบบ)', 'ส่งให้ลูกค้าเมื่อ (ระบบ)', 'ลูกค้าตอบเมื่อ (ระบบ)', 'แก้ไขล่าสุด (ระบบ)'],
    rows: db => db.prepare('SELECT * FROM quotes ORDER BY created_at').all().map(q => [q.id, q.date, q.customer_name, q.project_name, q.status, q.subtotal, q.vat_rate, q.net, q.customer_id || '', q.project_id || '', q.valid_until, q.payment_terms, q.author_id || '', q.pdf_link, q.note, q.sent_at, q.decided_at, q.updated_at]) },
  'รายการราคา': { headers: ['เลขที่ใบเสนอราคา', 'รายการสินค้า / ค่าแรง', 'หน่วย', 'จำนวน', 'ราคาต่อหน่วย', 'จำนวนเงิน', 'ลำดับในเอกสาร', 'ประเภทรายการ', 'รหัสสินค้า'],
    rows: db => db.prepare('SELECT * FROM quote_lines ORDER BY quote_id, seq').all().map(l => [l.quote_id, l.description, l.unit, l.qty, l.unit_price, l.amount, l.seq, l.kind, l.product_id || '']) },
  'ลูกค้า': { headers: ['รหัสลูกค้า', 'ชื่อบุคคล / นิติบุคคล', 'เลขผู้เสียภาษี', 'สาขา', 'ผู้ติดต่อ', 'โทรศัพท์', 'อีเมล', 'ที่อยู่ออกเอกสาร', 'หมายเหตุ'],
    rows: db => db.prepare('SELECT * FROM customers ORDER BY id').all().map(c => [c.id, c.name, c.tax_id, c.branch, c.contact, c.phone, c.email, c.address, c.note]) },
  'โครงการ': { headers: ['รหัสโครงการ', 'รหัสลูกค้า', 'ชื่อโครงการ', 'ประเภทระบบหลัก', 'ที่อยู่ติดตั้ง', 'ลิงก์แผนที่', 'ผู้ประสานงาน', 'โทรศัพท์หน้างาน', 'รหัสผู้ดูแล', 'วันเริ่ม', 'กำหนดส่ง', 'สถานะ', 'ลิงก์เอกสาร', 'มาจากคำขอสำรวจ (ระบบ)'],
    rows: db => db.prepare('SELECT * FROM projects ORDER BY id').all().map(p => [p.id, p.customer_id, p.name, p.system || '', p.address, p.map_link, p.coordinator, p.site_phone, p.owner_id || '', p.start_date, p.due_date, p.status, p.doc_link, p.lead_id]) },
  'ผู้จำหน่าย': { headers: ['รหัสผู้จำหน่าย', 'ชื่อผู้จำหน่าย', 'ผู้ติดต่อ', 'โทรศัพท์', 'อีเมล', 'เลขผู้เสียภาษี', 'ที่อยู่', 'เงื่อนไขชำระ', 'ช่องทางเคลม'],
    rows: db => db.prepare('SELECT * FROM suppliers ORDER BY id').all().map(s => [s.id, s.name, s.contact, s.phone, s.email, s.tax_id, s.address, s.payment_terms, s.claim_channel]) },
  'ทีมงาน': { headers: ['รหัสพนักงาน', 'ชื่อแสดงผล', 'หน้าที่', 'โทรศัพท์งาน', 'อีเมลงาน', 'สถานะ'],
    rows: db => db.prepare('SELECT * FROM employees ORDER BY id').all().map(e => [e.id, e.name, e.duty, e.phone, e.email, e.status]) },
  'จุดเก็บ': { headers: ['รหัสจุดเก็บ', 'ชื่อคลัง / รถช่าง', 'ที่ตั้ง', 'รหัสผู้ดูแล', 'หมายเหตุ', 'ปิดใช้ (ระบบ)'],
    rows: db => db.prepare('SELECT * FROM locations ORDER BY id').all().map(l => [l.id, l.name, l.address, l.keeper_id || '', l.note, yes(!l.active)]) },
  'อุปกรณ์ติดตั้ง': { headers: ['รหัสติดตั้ง', 'รหัสโครงการ', 'รหัสสินค้า', 'เลขประจำเครื่อง (S/N)', 'จุดติดตั้ง', 'วันที่ติดตั้ง', 'รหัสช่าง', 'สิ้นสุดประกัน', 'เลขเอกสารเบิก', 'สถานะ', 'ลิงก์รูป / ผลทดสอบ'],
    rows: db => db.prepare('SELECT * FROM installs ORDER BY id').all().map(i => [i.id, i.project_id, i.product_id, i.serial, i.spot, i.install_date, i.tech_id || '', i.warranty_end, i.req_doc_no, i.status, i.link]) },
  'หมวดระบบ': { headers: ['รหัสหมวด', 'ชื่อหมวด', 'ตัวอย่างอุปกรณ์'], rows: db => db.prepare('SELECT * FROM categories ORDER BY rowid').all().map(c => [c.code, c.name, c.examples]) },
  '_ใบเบิก': { headers: ['เลขที่ใบเบิก', 'รหัสโครงการ', 'รหัสจุดเก็บ', 'รหัสพนักงานผู้ขอ', 'บัญชีผู้ขอ', 'สถานะ', 'วันที่ต้องใช้', 'หมายเหตุ', 'ขอเมื่อ', 'อนุมัติโดย', 'อนุมัติเมื่อ', 'จ่ายโดย', 'จ่ายเมื่อ', 'เหตุผล'],
    rows: db => db.prepare(`SELECT q.*, ur.username AS ru, ua.username AS au, ui.username AS iu FROM requisitions q LEFT JOIN users ur ON ur.id=q.requester_user
      LEFT JOIN users ua ON ua.id=q.approved_by LEFT JOIN users ui ON ui.id=q.issued_by ORDER BY q.created_at`).all()
      .map(q => [q.id, q.project_id, q.location_id, q.requester_id || '', q.ru || '', q.status, q.need_date, q.note, q.created_at, q.au || '', q.approved_at, q.iu || '', q.issued_at, q.reason]) },
  '_รายการเบิก': { headers: ['เลขที่ใบเบิก', 'ลำดับ', 'รหัสสินค้า', 'จำนวนที่ขอ', 'จำนวนที่จ่าย'],
    rows: db => db.prepare('SELECT * FROM requisition_lines ORDER BY req_id, seq').all().map(l => [l.req_id, l.seq, l.product_id, l.qty, l.issued]) },
  '_คำขอสำรวจ': { headers: ['เลขที่คำขอ', 'ส่งเมื่อ', 'ชื่อผู้ติดต่อ', 'โทรศัพท์', 'LINE', 'อีเมล', 'พื้นที่', 'ที่อยู่หน้างาน', 'บริการ', 'รายละเอียด', 'วันที่สะดวก', 'ยินยอมเมื่อ', 'สถานะ', 'ผู้รับผิดชอบ', 'รหัสลูกค้า', 'รหัสโครงการ', 'บันทึก'],
    rows: db => db.prepare('SELECT * FROM leads ORDER BY created_at').all().map(l => [l.id, l.created_at, l.name, l.phone, l.line_id, l.email, l.area, l.address, l.services, l.detail, l.preferred_date, l.consent_at, l.status, l.assigned_to || '', l.customer_id, l.project_id, l.note]) },
  '_ผลงานหน้าเว็บ': { headers: ['รหัส', 'บริการ', 'ชื่อผลงาน', 'คำอธิบาย', 'สถานที่', 'ไฟล์ใน Drive', 'แสดงบนเว็บ', 'เพิ่มเมื่อ'],
    rows: db => db.prepare('SELECT * FROM portfolio ORDER BY created_at').all().map(p => [p.id, p.service, p.title, p.caption, p.place, '/media/' + p.media_id, yes(p.published), p.created_at]) },
  '_บันทึกการใช้งาน': { headers: ['เวลา', 'ผู้ใช้', 'การกระทำ', 'ประเภท', 'รายการ', 'รายละเอียด'],
    rows: db => db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 5000').all().map(a => [a.at, a.username, a.action, a.entity, a.entity_id, a.detail]) }
  // _บัญชีผู้ใช้ (password hashes) and _ตั้งค่า are never exported.
};
const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function toCsv(db, tab) {
  const t = TABS[tab]; if (!t) return null;
  return '﻿' + [t.headers, ...t.rows(db)].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
