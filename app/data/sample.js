// DEV sample data (marked ตัวอย่าง). Real data comes from the company sheet later (see README: เชื่อม Google Sheets).
import { permsFor } from '../src/perms.js';
import { saveEmployee, saveLocation, saveSupplier, saveCustomer, saveProject } from '../src/domain/crm.js';
import { saveProduct, createReceipt, createRequisition } from '../src/domain/stock.js';
import { createQuote, setQuoteStatus } from '../src/domain/quotes.js';
import { createLead } from '../src/domain/leads.js';
import { createUser } from '../src/domain/users.js';
import { saveSettings } from '../src/domain/site.js';
import { addDays, bkkDate } from '../src/util.js';

export const SYSTEM = { userId: null, username: 'ระบบ (ข้อมูลตัวอย่าง)', role: 'owner', perms: permsFor('owner'), employeeId: null };

export const PRODUCTS = [
  ['LAN', 'สาย LAN Cat6 UTP (ม้วน 305 ม. ลงเป็นเมตร)', 'เมตร', 150, 'LINK', 'US-9106A', 'Cat6 UTP 23AWG ภายในอาคาร', 9, 18],
  ['LAN', 'หัว RJ45 Cat6', 'ตัว', 100, 'LINK', 'US-1002', 'Cat6 แบบ Pass-through', 4, 10],
  ['LAN', 'Patch Panel 24 พอร์ต Cat6', 'ชิ้น', 2, 'LINK', 'US-4024', '1U พร้อม Keystone', 1200, 1900],
  ['FIBER', 'สายไฟเบอร์ Drop 2 คอร์', 'เมตร', 200, 'ตัวอย่าง', 'FTTH-2C', 'Single-mode G.657A2', 3.5, 8],
  ['CCTV', 'กล้อง IP Dome 4MP', 'ตัว', 4, 'ตัวอย่าง', 'DOME-4MP', 'IR 30 ม. PoE IP67', 1450, 2390],
  ['CCTV', 'กล้อง IP Bullet 4MP', 'ตัว', 4, 'ตัวอย่าง', 'BULLET-4MP', 'IR 40 ม. PoE IP67', 1590, 2590],
  ['CCTV', 'เครื่องบันทึก NVR 8 ช่อง PoE', 'เครื่อง', 1, 'ตัวอย่าง', 'NVR-8P', 'รองรับ 8MP, HDD 1 ลูก', 3900, 5900],
  ['CCTV', 'ฮาร์ดดิสก์ 2TB สำหรับกล้อง', 'ลูก', 2, 'ตัวอย่าง', 'HDD-2T', 'Surveillance 24/7', 1900, 2600],
  ['NET', 'Access Point Wi‑Fi 6 ติดเพดาน', 'ตัว', 3, 'ตัวอย่าง', 'AP-AX', 'Wi‑Fi 6 AX1800 PoE', 2900, 4500],
  ['NET', 'PoE Switch 8 พอร์ต', 'เครื่อง', 2, 'ตัวอย่าง', 'SW-8P', 'Gigabit 8 PoE+ 120W', 1650, 2490],
  ['NET', 'Router / Firewall Gigabit', 'เครื่อง', 1, 'ตัวอย่าง', 'GW-1G', 'Dual WAN, VLAN', 3500, 5200],
  ['SMART', 'Smart Gateway (Zigbee)', 'เครื่อง', 1, 'ตัวอย่าง', 'ZB-GW', 'Zigbee 3.0 + Wi‑Fi', 1200, 1990]
];

/** Master data: team, stores, supplier, products with opening stock, two customers and their projects. */
export function seedMaster(db) {
  const A = SYSTEM;
  const team = [['ผู้ดูแลระบบ (ตัวอย่าง)', 'เจ้าของกิจการ'], ['มานพ (ตัวอย่าง)', 'ผู้จัดการงาน'], ['ศิริพร (ตัวอย่าง)', 'ฝ่ายขาย'],
    ['วิชัย (ตัวอย่าง)', 'คลังสินค้า'], ['ช่างต้น (ตัวอย่าง)', 'ช่างติดตั้ง'], ['ช่างเอก (ตัวอย่าง)', 'ช่างติดตั้ง']]
    .map(([name, duty]) => saveEmployee(db, A, { name, duty, status: 'ใช้งาน' }));
  const w1 = saveLocation(db, A, { name: 'คลังหลัก', address: 'สำนักงาน (ตัวอย่าง)', keeper_id: team[3] });
  const w2 = saveLocation(db, A, { name: 'รถช่าง 1', keeper_id: team[4], note: 'ของติดรถสำหรับงานเล็ก' });
  const v1 = saveSupplier(db, A, { name: 'บริษัท ซัพพลายตัวอย่าง จำกัด', payment_terms: 'เครดิต 30 วัน', claim_channel: 'ส่งเคลมที่หน้าร้าน' });
  const ids = PRODUCTS.map(([category, name, unit, reorder_point, brand, model, spec, cost_ref, price_ref]) =>
    saveProduct(db, A, { category, name, unit, reorder_point, brand, model, spec, supplier_id: v1, cost_ref, price_ref }));
  // opening stock (the sheet: "รับยอดตั้งต้นครั้งเดียว"): LAN cable 2 boxes, RJ45 below its reorder point to show the alert
  const opening = [610, 80, 3, 400, 10, 6, 2, 3, 5, 3, 1, 2];
  createReceipt(db, A, { source: 'opening', location_id: w1, lines: ids.map((product_id, i) => ({ product_id, qty: opening[i], unit_cost: PRODUCTS[i][7] })), note: 'ยอดตั้งต้น (ตัวอย่าง)' });
  createReceipt(db, A, { source: 'opening', location_id: w2, lines: [{ product_id: ids[0], qty: 120, unit_cost: 9 }, { product_id: ids[1], qty: 50, unit_cost: 4 }], note: 'ของติดรถ (ตัวอย่าง)' });
  const c1 = saveCustomer(db, A, { name: 'บริษัท สมุยรีสอร์ท จำกัด (ตัวอย่าง)', contact: 'คุณนิดา', phone: '0800000001', address: 'ต.บ่อผุด อ.เกาะสมุย จ.สุราษฎร์ธานี (ตัวอย่าง)' });
  const c2 = saveCustomer(db, A, { name: 'ร้านกาแฟริมทะเล (ตัวอย่าง)', contact: 'คุณบอย', phone: '0800000002', address: 'ต.มะเร็ต อ.เกาะสมุย (ตัวอย่าง)' });
  const p1 = saveProject(db, A, { customer_id: c1, name: 'เดินสาย LAN อาคาร A ชั้น 1–2', system: 'LAN', address: 'อาคาร A (ตัวอย่าง)', owner_id: team[1], status: 'รอติดตั้ง' });
  const p2 = saveProject(db, A, { customer_id: c2, name: 'ติดตั้งกล้อง CCTV 6 จุด', system: 'CCTV', address: 'หน้าร้านและลานจอดรถ (ตัวอย่าง)', owner_id: team[2], status: 'สำรวจ' });
  return { team, w1, w2, v1, ids, c1, c2, p1, p2 };
}

/** Demo users with fixed passwords — ONLY for local DEV (npm run dev). Never use these on a public server. */
export const DEMO_USERS = [['owner', 'owner', 0], ['manager', 'admin', 1], ['sales', 'sales', 2], ['stock', 'stock', 3], ['tech', 'tech', 4], ['tech2', 'tech', 5]];
export const DEMO_PASSWORD = 'Demo-INI-2569';

export function seedDemo(db) {
  const m = seedMaster(db);
  const uid = {};
  DEMO_USERS.forEach(([username, role, i]) => { uid[username] = createUser(db, null, { username, role, employee_id: m.team[i], password: DEMO_PASSWORD, mustChange: false }).id; });
  saveSettings(db, SYSTEM, { company_phone: '0800000000', company_line: '@inideanetwork (ตัวอย่าง)', service_area: 'เกาะสมุย และพื้นที่ใกล้เคียง (ตัวอย่าง)', company_address: 'ที่อยู่บริษัท (ตัวอย่าง)' });
  // a little activity so the dashboard has something to show
  const tech = { userId: uid.tech, username: 'tech', role: 'tech', perms: permsFor('tech'), employeeId: m.team[4], employeeName: 'ช่างต้น (ตัวอย่าง)' };
  createRequisition(db, tech, { project_id: m.p1, location_id: m.w1, lines: [{ product_id: m.ids[1], qty: 60 }, { product_id: m.ids[2], qty: 1 }], note: 'เดินสายชั้น 2' });
  // team structure: ช่างต้น leads ช่างเอก (who looks after P-0001, due two days ago); the others are not in a team yet
  saveEmployee(db, SYSTEM, { id: m.team[4], name: 'ช่างต้น (ตัวอย่าง)', duty: 'หัวหน้าช่าง', status: 'ใช้งาน', level: 'หัวหน้า' });
  saveEmployee(db, SYSTEM, { id: m.team[5], name: 'ช่างเอก (ตัวอย่าง)', duty: 'ช่างติดตั้ง', status: 'ใช้งาน', level: 'ลูกน้อง', lead_id: m.team[4] });
  saveProject(db, SYSTEM, { id: m.p1, customer_id: m.c1, name: 'เดินสาย LAN อาคาร A ชั้น 1–2', system: 'LAN', address: 'อาคาร A (ตัวอย่าง)', owner_id: m.team[5], due_date: addDays(bkkDate(), -2), status: 'รอติดตั้ง' });
  const tech2 = { userId: uid.tech2, username: 'tech2', role: 'tech', perms: permsFor('tech'), employeeId: m.team[5], employeeName: 'ช่างเอก (ตัวอย่าง)' };
  createRequisition(db, tech2, { project_id: m.p1, location_id: m.w2, lines: [{ product_id: m.ids[0], qty: 40 }], note: 'สายสำรองเดินชั้น 1' });
  const sales = { userId: uid.sales, username: 'sales', role: 'sales', perms: permsFor('sales'), employeeId: m.team[2] };
  const q = createQuote(db, sales, { customer_id: m.c1, project_id: m.p1, lines: [
    { product_id: m.ids[0], description: 'สาย LAN Cat6 UTP', unit: 'เมตร', qty: 450, unit_price: 18, kind: 'อุปกรณ์' },
    { product_id: m.ids[2], description: 'Patch Panel 24 พอร์ต Cat6', unit: 'ชิ้น', qty: 2, unit_price: 1900, kind: 'อุปกรณ์' },
    { description: 'ค่าแรงเดินสายและเข้าหัว พร้อมทดสอบทุกจุด', unit: 'จุด', qty: 24, unit_price: 350, kind: 'ค่าแรง' }] }).id;
  setQuoteStatus(db, sales, q, 'ส่งแล้ว');
  // one job the customer already accepted, so the overview has a month of sales to show
  const q2 = createQuote(db, sales, { customer_id: m.c2, lines: [
    { product_id: m.ids[7], description: 'ฮาร์ดดิสก์ 2TB สำหรับกล้อง', unit: 'ลูก', qty: 1, unit_price: 2600, kind: 'อุปกรณ์' },
    { description: 'ตรวจเช็กระบบกล้องและเปลี่ยนฮาร์ดดิสก์', unit: 'งาน', qty: 1, unit_price: 1500, kind: 'บริการ' }] }).id;
  setQuoteStatus(db, sales, q2, 'ส่งแล้ว'); setQuoteStatus(db, sales, q2, 'อนุมัติ');
  createLead(db, { name: 'คุณเมย์ (ตัวอย่าง)', phone: '0800000003', area: 'อ.เกาะพะงัน', services: ['wifi', 'cctv'], detail: 'บ้านพัก 3 หลัง อยากได้ Wi‑Fi ทั่วบริเวณและกล้องหน้าบ้าน', consent: true });
  return m;
}
