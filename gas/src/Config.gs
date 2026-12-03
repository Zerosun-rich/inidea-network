/**
 * IN IDEA NETWORK — web app inside the company sheet (Apps Script, bound to "IN IDEA NETWORK | สต็อก เบิกจ่าย และใบเสนอราคา").
 * The sheet is the database: the company's tabs keep their columns and formulas; app-only data lives in hidden "_" tabs.
 * Runs as the sheet owner ("Execute as: Me"), so the sheet is never shared with customers or staff;
 * staff sign in with their own app account (Auth.gs). Same rules as the Node version in /app (see its CLAUDE.md).
 */
const INI = {
  PROJECT: ['สำรวจ', 'เสนอราคา', 'รอติดตั้ง', 'กำลังติดตั้ง', 'ส่งมอบ', 'ยกเลิก'],
  QUOTE: ['ร่าง', 'ส่งแล้ว', 'อนุมัติ', 'ยกเลิก'],
  KIND: ['อุปกรณ์', 'ค่าแรง', 'บริการ'],
  MOVE: ['รับเข้า', 'เบิกออก'],
  REQ: ['รออนุมัติ', 'อนุมัติ', 'จ่ายแล้ว', 'ไม่อนุมัติ', 'ยกเลิก'],
  LEAD: ['ใหม่', 'ติดต่อแล้ว', 'นัดสำรวจ', 'เป็นโครงการ', 'ปิด'],
  SERVICES: ['cabling', 'cctv', 'wifi', 'smart'],
  SERVICE_CATEGORY: { cabling: 'LAN', cctv: 'CCTV', wifi: 'NET', smart: 'SMART' },
  SERVICE_LABEL: { cabling: 'เดินสาย LAN/ไฟเบอร์', cctv: 'CCTV', wifi: 'Wi‑Fi/เราเตอร์', smart: 'Smart Systems' },
  ROLES: ['owner', 'admin', 'sales', 'stock', 'tech'],
  LEVELS: ['หัวหน้า', 'ลูกน้อง'], // team structure: a ลูกน้อง may have one หัวหน้า (lead_id); '' = not set yet
  ROLE_LABEL: { owner: 'เจ้าของ', admin: 'ผู้จัดการ', sales: 'ฝ่ายขาย', stock: 'คลังสินค้า', tech: 'ช่าง' }
};

/** Tabs: key → sheet name, field names in column order, Thai headers for tabs the app creates, formula columns for new rows. */
/** Company tabs: `headers` = the company's own row 1 (read from the live sheet 2026-11-29). The system checks them before
 *  it reads or writes, so a moved / deleted / inserted column stops the system instead of writing into the wrong one. */
const TABS = {
  categories: { name: 'หมวดระบบ', cols: ['code', 'name', 'examples'] },
  products: { name: 'สินค้า', cols: ['id', 'name', 'unit', 'reorder_point', 'received', 'issued', 'balance', 'status', 'category', 'brand', 'model', 'spec', 'supplier_id', 'cost_ref', 'price_ref', 'inactive'],
    extra: ['เลิกใช้ (ระบบ)'],
    formulas: {
      received: r => `=IF(A${r}="","",SUMIFS('รับเบิก'!G:G,'รับเบิก'!E:E,A${r},'รับเบิก'!F:F,"รับเข้า"))`,
      issued: r => `=IF(A${r}="","",SUMIFS('รับเบิก'!G:G,'รับเบิก'!E:E,A${r},'รับเบิก'!F:F,"เบิกออก"))`,
      balance: r => `=IF(A${r}="","",E${r}-F${r})`,
      status: r => `=IF(A${r}="","",IF(G${r}<0,"ติดลบ",IF(D${r}="","",IF(G${r}<=D${r},"ถึงจุดสั่งซื้อ","ปกติ"))))`
    }, text: ['id', 'supplier_id'] },
  movements: { name: 'รับเบิก', cols: ['date', 'doc_no', 'site_label', 'responsible', 'product_id', 'type', 'qty', 'note', 'id', 'project_id', 'location_id', 'employee_id', 'supplier_id', 'unit_cost', 'evidence'], dates: ['date'] },
  quotes: { name: 'ทะเบียนราคา', cols: ['id', 'date', 'customer_name', 'project_name', 'status', 'subtotal', 'vat_rate', 'net', 'customer_id', 'project_id', 'valid_until', 'payment_terms', 'author_id', 'pdf_link', 'note', 'sent_at', 'decided_at', 'updated_at'],
    extra: ['หมายเหตุบนเอกสาร (ระบบ)', 'ส่งให้ลูกค้าเมื่อ (ระบบ)', 'ลูกค้าตอบเมื่อ (ระบบ)', 'แก้ไขล่าสุด (ระบบ)'], dates: ['date', 'valid_until'],
    formulas: { subtotal: r => `=IF(A${r}="","",SUMIF('รายการราคา'!A:A,A${r},'รายการราคา'!F:F))`, net: r => `=IF(A${r}="","",ROUND(F${r}*(1+G${r}),2))` } },
  lines: { name: 'รายการราคา', cols: ['quote_id', 'description', 'unit', 'qty', 'unit_price', 'amount', 'seq', 'kind', 'product_id'],
    formulas: { amount: r => `=IF(OR(A${r}="",D${r}="",E${r}=""),"",ROUND(D${r}*E${r},2))` } },
  customers: { name: 'ลูกค้า', cols: ['id', 'name', 'tax_id', 'branch', 'contact', 'phone', 'email', 'address', 'note'], text: ['tax_id', 'phone'] },
  projects: { name: 'โครงการ', cols: ['id', 'customer_id', 'name', 'system', 'address', 'map_link', 'coordinator', 'site_phone', 'owner_id', 'start_date', 'due_date', 'status', 'doc_link', 'lead_id'],
    extra: ['มาจากคำขอสำรวจ (ระบบ)'], dates: ['start_date', 'due_date'], text: ['site_phone'] },
  suppliers: { name: 'ผู้จำหน่าย', cols: ['id', 'name', 'contact', 'phone', 'email', 'tax_id', 'address', 'payment_terms', 'claim_channel'], text: ['phone', 'tax_id'] },
  employees: { name: 'ทีมงาน', cols: ['id', 'name', 'duty', 'phone', 'email', 'status', 'level', 'lead_id'], extra: ['ระดับ (ระบบ)', 'หัวหน้า (ระบบ)'], text: ['phone'] },
  locations: { name: 'จุดเก็บ', cols: ['id', 'name', 'address', 'keeper_id', 'note', 'inactive'], extra: ['ปิดใช้ (ระบบ)'] },
  installs: { name: 'อุปกรณ์ติดตั้ง', cols: ['id', 'project_id', 'product_id', 'serial', 'spot', 'install_date', 'tech_id', 'warranty_end', 'req_doc_no', 'status', 'link'], dates: ['install_date', 'warranty_end'], text: ['serial'] },
  // app-only (hidden)
  reqs: { name: '_ใบเบิก', app: true, cols: ['id', 'project_id', 'location_id', 'requester_id', 'requester_user', 'status', 'need_date', 'note', 'created_at', 'approved_by', 'approved_at', 'issued_by', 'issued_at', 'reason'],
    headers: ['เลขที่ใบเบิก', 'รหัสโครงการ', 'รหัสจุดเก็บ', 'รหัสพนักงานผู้ขอ', 'บัญชีผู้ขอ', 'สถานะ', 'วันที่ต้องใช้', 'หมายเหตุ', 'ขอเมื่อ', 'อนุมัติโดย', 'อนุมัติเมื่อ', 'จ่ายโดย', 'จ่ายเมื่อ', 'เหตุผล'], dates: ['need_date'] },
  reqLines: { name: '_รายการเบิก', app: true, cols: ['req_id', 'seq', 'product_id', 'qty', 'issued'], headers: ['เลขที่ใบเบิก', 'ลำดับ', 'รหัสสินค้า', 'จำนวนที่ขอ', 'จำนวนที่จ่าย'] },
  leads: { name: '_คำขอสำรวจ', app: true, cols: ['id', 'created_at', 'name', 'phone', 'line_id', 'email', 'area', 'address', 'services', 'detail', 'preferred_date', 'consent_at', 'status', 'assigned_to', 'customer_id', 'project_id', 'note'],
    headers: ['เลขที่คำขอ', 'ส่งเมื่อ', 'ชื่อผู้ติดต่อ', 'โทรศัพท์', 'LINE', 'อีเมล', 'พื้นที่', 'ที่อยู่หน้างาน', 'บริการ', 'รายละเอียด', 'วันที่สะดวก', 'ยินยอมเมื่อ', 'สถานะ', 'ผู้รับผิดชอบ', 'รหัสลูกค้า', 'รหัสโครงการ', 'บันทึก'], dates: ['preferred_date'], text: ['phone', 'line_id'] },
  users: { name: '_บัญชีผู้ใช้', app: true, cols: ['id', 'username', 'employee_id', 'role', 'pass', 'must_change', 'active', 'failed', 'locked_until', 'created_at', 'last_login', 'tv'],
    headers: ['รหัสบัญชี', 'ชื่อผู้ใช้', 'รหัสพนักงาน', 'บทบาท', 'รหัสผ่าน (แฮช)', 'ต้องเปลี่ยนรหัส', 'ใช้งาน', 'ผิดติดกัน', 'ล็อกถึง', 'สร้างเมื่อ', 'เข้าล่าสุด', 'รุ่นโทเคน'], text: ['username', 'pass'] },
  audit: { name: '_บันทึกการใช้งาน', app: true, cols: ['at', 'username', 'action', 'entity', 'entity_id', 'detail'], headers: ['เวลา', 'ผู้ใช้', 'การกระทำ', 'ประเภท', 'รายการ', 'รายละเอียด'] },
  portfolio: { name: '_ผลงานหน้าเว็บ', app: true, cols: ['id', 'service', 'title', 'caption', 'place', 'file_id', 'published', 'created_at'], headers: ['รหัส', 'บริการ', 'ชื่อผลงาน', 'คำอธิบาย', 'สถานที่', 'ไฟล์ใน Drive', 'แสดงบนเว็บ', 'เพิ่มเมื่อ'] },
  notices: { name: '_แจ้งเตือน', app: true, cols: ['id', 'at', 'user_id', 'kind', 'title', 'body', 'link', 'read_at', 'emailed'],
    headers: ['รหัส', 'เวลา', 'ถึงบัญชี', 'ประเภท', 'หัวข้อ', 'รายละเอียด', 'ลิงก์ในแอป', 'อ่านเมื่อ', 'ส่งอีเมลเมื่อ'], text: ['title', 'body', 'link'] },
  updates: { name: '_อัปเดตงาน', app: true, cols: ['id', 'at', 'project_id', 'employee_id', 'user_id', 'status_from', 'status_to', 'note'],
    headers: ['รหัส', 'เวลา', 'รหัสโครงการ', 'รหัสพนักงาน', 'บัญชี', 'สถานะเดิม', 'สถานะใหม่', 'บันทึก'], text: ['note'] },
  photos: { name: '_รูปหน้างาน', app: true, cols: ['id', 'at', 'project_id', 'update_id', 'kind', 'file_id', 'thumb_id', 'user_id', 'employee_id'],
    headers: ['รหัสรูป', 'เวลา', 'รหัสโครงการ', 'รหัสอัปเดต', 'ประเภท', 'ไฟล์ใน Drive', 'รูปย่อใน Drive', 'บัญชี', 'รหัสพนักงาน'] },
  tasks: { name: '_งานประจำวัน', app: true, cols: ['id', 'batch', 'date', 'employee_id', 'giver_user', 'giver_emp', 'giver_name', 'title', 'detail', 'priority', 'project_id', 'status', 'done_at', 'note', 'created_at', 'need_photo'],
    headers: ['รหัสงาน', 'ชุดที่มอบ', 'วันที่', 'รหัสพนักงาน', 'บัญชีผู้มอบ', 'พนักงานผู้มอบ', 'ชื่อผู้มอบ', 'ชื่องาน', 'รายละเอียดงาน (Job Description)', 'ความสำคัญ', 'รหัสโครงการ', 'สถานะ', 'เสร็จเมื่อ', 'บันทึก', 'มอบเมื่อ', 'ต้องแนบรูปตอนเสร็จ'],
    dates: ['date'], text: ['title', 'detail', 'note', 'giver_name'] },
  taskTemplates: { name: '_แบบงาน', app: true, cols: ['id', 'owner_emp', 'title', 'detail', 'priority', 'created_at'],
    headers: ['รหัสแบบงาน', 'ของหัวหน้า (ว่าง = ใช้ร่วมกัน)', 'ชื่องาน', 'รายละเอียดงาน (Job Description)', 'ความสำคัญ', 'สร้างเมื่อ'], text: ['title', 'detail'] },
  settings: { name: '_ตั้งค่า', app: true, cols: ['key', 'value'], headers: ['ค่า', 'ข้อมูล'], text: ['value'] }
};

(function () {
  const H = {
    "categories": ["รหัสหมวด", "ชื่อหมวด", "ตัวอย่างอุปกรณ์"],
    "products": ["รหัสสินค้า", "ชื่ออุปกรณ์ / รุ่น", "หน่วย", "จุดสั่งซื้อ", "รับเข้า", "เบิกออก", "คงเหลือ", "สถานะ", "รหัสหมวด", "ยี่ห้อ", "รุ่นผู้ผลิต", "สเปกทางเทคนิค", "รหัสผู้จำหน่ายหลัก", "ต้นทุนอ้างอิงต่อหน่วย", "ราคาขายอ้างอิงต่อหน่วย"],
    "movements": ["วันที่", "เลขที่เอกสาร", "หน้างาน / โครงการ", "ผู้รับผิดชอบ", "รหัสสินค้า", "ประเภท", "จำนวน", "หมายเหตุ", "รหัสบรรทัดเคลื่อนไหว", "รหัสโครงการ", "รหัสจุดเก็บ", "รหัสพนักงาน", "รหัสผู้จำหน่าย", "ต้นทุนจริงต่อหน่วย", "ลิงก์หลักฐาน"],
    "quotes": ["เลขที่ใบเสนอราคา", "วันที่", "ลูกค้า", "โครงการ", "สถานะ", "รวมก่อนภาษี", "อัตรา VAT", "ยอดสุทธิ", "รหัสลูกค้า", "รหัสโครงการ", "ยืนราคาถึง", "เงื่อนไขชำระ", "รหัสผู้จัดทำ", "ลิงก์ PDF"],
    "lines": ["เลขที่ใบเสนอราคา", "รายการสินค้า / ค่าแรง", "หน่วย", "จำนวน", "ราคาต่อหน่วย", "จำนวนเงิน", "ลำดับในเอกสาร", "ประเภทรายการ", "รหัสสินค้า"],
    "customers": ["รหัสลูกค้า", "ชื่อบุคคล / นิติบุคคล", "เลขผู้เสียภาษี", "สาขา", "ผู้ติดต่อ", "โทรศัพท์", "อีเมล", "ที่อยู่ออกเอกสาร", "หมายเหตุ"],
    "projects": ["รหัสโครงการ", "รหัสลูกค้า", "ชื่อโครงการ", "ประเภทระบบหลัก", "ที่อยู่ติดตั้ง", "ลิงก์แผนที่", "ผู้ประสานงาน", "โทรศัพท์หน้างาน", "รหัสผู้ดูแล", "วันเริ่ม", "กำหนดส่ง", "สถานะ", "ลิงก์เอกสาร"],
    "suppliers": ["รหัสผู้จำหน่าย", "ชื่อผู้จำหน่าย", "ผู้ติดต่อ", "โทรศัพท์", "อีเมล", "เลขผู้เสียภาษี", "ที่อยู่", "เงื่อนไขชำระ", "ช่องทางเคลม"],
    "employees": ["รหัสพนักงาน", "ชื่อแสดงผล", "หน้าที่", "โทรศัพท์งาน", "อีเมลงาน", "สถานะ"],
    "locations": ["รหัสจุดเก็บ", "ชื่อคลัง / รถช่าง", "ที่ตั้ง", "รหัสผู้ดูแล", "หมายเหตุ"],
    "installs": ["รหัสติดตั้ง", "รหัสโครงการ", "รหัสสินค้า", "เลขประจำเครื่อง (S/N)", "จุดติดตั้ง", "วันที่ติดตั้ง", "รหัสช่าง", "สิ้นสุดประกัน", "เลขเอกสารเบิก", "สถานะ", "ลิงก์รูป / ผลทดสอบ"]};
  Object.keys(H).forEach(k => { TABS[k].headers = H[k]; TABS[k].company = true; });
})();

const DEFAULT_SETTINGS = {
  company_name: 'IN IDEA NETWORK', company_legal: '', company_address: '', company_tax_id: '', company_phone: '', company_email: '', company_line: '', service_area: '',
  vat_rate: '0.07', quote_valid_days: '30', payment_terms: 'ชำระ 50% เมื่ออนุมัติ ส่วนที่เหลือเมื่อส่งมอบงาน',
  quote_footer: 'ราคานี้รวมการติดตั้งและทดสอบตามรายการ ไม่รวมงานโยธาหรือรายการที่ไม่ได้ระบุ',
  job_photos: '1', // '1' = starting a job needs a ก่อนเริ่ม photo and handing it over a หลังเสร็จ photo; '0' = photos optional
  notify_email: '1' // '1' = also e-mail each notification to the person's work e-mail (ทีมงาน E); '0' = in the app only
};

/* ---------- roles → permissions (same as the Node version) ---------- */
const ALL_PERMS = ['dash:view', 'leads:view', 'leads:edit', 'crm:view', 'crm:edit', 'projects:pick', 'stock:view', 'cost:view', 'price:view', 'stock:receive', 'products:edit',
  'req:create', 'req:approve', 'req:issue', 'req:all', 'quotes:view', 'quotes:edit', 'portfolio:edit', 'team:view', 'users:manage', 'settings:edit', 'audit:view', 'export:sheet', 'exec:view'];
// 'team:lead' is not a role right: an account gets it while its employee is a หัวหน้า (Auth.gs actorFor_)
const ROLE_PERMS = {
  owner: ALL_PERMS,
  admin: ALL_PERMS.filter(p => p !== 'users:manage'),
  sales: ['dash:view', 'leads:view', 'leads:edit', 'crm:view', 'crm:edit', 'projects:pick', 'stock:view', 'price:view', 'quotes:view', 'quotes:edit', 'team:view'],
  stock: ['dash:view', 'projects:pick', 'stock:view', 'cost:view', 'stock:receive', 'products:edit', 'req:create', 'req:issue', 'req:all', 'team:view'],
  tech: ['dash:view', 'projects:pick', 'stock:view', 'req:create']
};
const COST_FIELDS = ['cost_ref', 'unit_cost', 'stock_value', 'cost_total', 'margin', 'last_cost'];
/** Remove cost / selling price from any nested data the user may not see. */
function iniStrip_(data, perms) {
  const hideCost = !perms.has('cost:view'), hidePrice = !perms.has('price:view');
  const one = (r, d) => {
    if (!r || typeof r !== 'object' || d > 5) return r;
    if (Array.isArray(r)) return r.map(x => one(x, d + 1));
    const o = {};
    for (const k of Object.keys(r)) { if ((hideCost && COST_FIELDS.indexOf(k) >= 0) || (hidePrice && k === 'price_ref')) continue; const v = r[k]; o[k] = v && typeof v === 'object' ? one(v, d + 1) : v; }
    return o;
  };
  return one(data, 0);
}

const SERVICES_CONTENT = [
  { key: 'cabling', title: 'เดินสาย LAN / ไฟเบอร์' }, { key: 'cctv', title: 'กล้องวงจรปิด CCTV' }, { key: 'wifi', title: 'Wi‑Fi / เราเตอร์' }, { key: 'smart', title: 'Smart Systems' }
];
