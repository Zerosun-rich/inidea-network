// DEV only (npm run dev / tests): sample team, stores, products with opening stock, customers, projects, a survey request,
// one demo account per role. Every sample name says "ตัวอย่าง". Never used by npm start.
import { createUser, permsFor } from '../src/auth.js';
import { saveMaster, saveCustomer, saveProject, createLead } from '../src/domain/crm.js';
import { saveProduct, createReceipt } from '../src/domain/stock.js';

export function seedDev(db) {
  const sys = { userId: null, username: 'DEV seed', name: 'DEV seed', employeeId: null, perms: permsFor('owner') };
  const emp = (name, duty, phone) => saveMaster(db, sys, 'employees', { name, duty, phone });
  const E = { owner: emp('คุณอรุณ (ตัวอย่าง)', 'เจ้าของ', '0810000001'), manager: emp('คุณมานพ (ตัวอย่าง)', 'ผู้จัดการ / หัวหน้าช่าง', '0810000002'),
    sales: emp('คุณสายใจ (ตัวอย่าง)', 'ฝ่ายขาย', '0810000003'), stock: emp('คุณคลัง (ตัวอย่าง)', 'คลังสินค้า', '0810000004'), tech: emp('ช่างเอก (ตัวอย่าง)', 'ช่างติดตั้ง', '0810000005') };
  const accounts = [['owner', 'owner'], ['manager', 'manager'], ['sales', 'sales'], ['stock', 'stock'], ['tech', 'tech']].map(([username, role]) => {
    const r = createUser(db, null, { username, role, employee_id: E[role], password: process.env.DEV_PASSWORD || undefined, mustChange: false });
    return { username, role, password: r.password };
  });
  const W1 = saveMaster(db, sys, 'locations', { name: 'คลังหลัก (ตัวอย่าง)', address: 'สำนักงาน', keeper_id: E.stock });
  const W2 = saveMaster(db, sys, 'locations', { name: 'รถช่าง 1 (ตัวอย่าง)', keeper_id: E.tech });
  const V1 = saveMaster(db, sys, 'suppliers', { name: 'บจก. ตัวอย่างไอทีซัพพลาย', contact: 'คุณขาย', phone: '02-000-0000', payment_terms: 'เครดิต 30 วัน' });
  const P = [
    ['LAN', 'สาย LAN Cat6 UTP (ตัดเป็นเมตร)', 'เมตร', 300, 'ตัวอย่าง', 'CAT6-UTP-305', 'Cat6 UTP 23AWG สีฟ้า', 6.5, 12, 1220],
    ['LAN', 'หัว RJ45 Cat6', 'ตัว', 100, 'ตัวอย่าง', 'RJ45-C6', 'แบบ Pass-through', 4, 10, 400],
    ['LAN', 'Patch Panel 24 พอร์ต Cat6', 'ชุด', 2, 'ตัวอย่าง', 'PP24-C6', '1U ติดตู้ Rack', 1450, 2200, 3],
    ['FIBER', 'สายไฟเบอร์ Drop 2 คอร์', 'เมตร', 200, 'ตัวอย่าง', 'FTTH-2C', 'Single mode G.657A', 3.2, 8, 150],
    ['CCTV', 'กล้อง IP 4MP ภาพสีกลางคืน', 'ตัว', 6, 'ตัวอย่าง', 'IPC-4MP-CL', 'PoE, IP67, ไมค์ในตัว', 1650, 2590, 14],
    ['CCTV', 'เครื่องบันทึก NVR 8 ช่อง PoE', 'เครื่อง', 2, 'ตัวอย่าง', 'NVR-8P', 'รองรับ 8MP, 1 HDD', 3900, 5900, 3],
    ['CCTV', 'ฮาร์ดดิสก์ 2TB สำหรับกล้อง', 'ลูก', 3, 'ตัวอย่าง', 'HDD-2T-SV', 'Surveillance grade', 1890, 2600, 2],
    ['NET', 'Access Point Wi-Fi 6 ติดเพดาน', 'ตัว', 4, 'ตัวอย่าง', 'AP-AX1800', 'PoE, Mesh', 2350, 3490, 7],
    ['NET', 'สวิตช์ PoE 8 พอร์ต', 'ตัว', 3, 'ตัวอย่าง', 'SW-8P', 'Gigabit, 120W', 1750, 2690, 5],
    ['SMART', 'ชุดประตูสแกนนิ้ว', 'ชุด', 1, 'ตัวอย่าง', 'DL-FP1', 'สแกนนิ้ว/บัตร/รหัส', 4200, 6900, 2]
  ].map(([category, name, unit, reorder_point, brand, model, spec, cost_ref, price_ref, opening]) => {
    const id = saveProduct(db, sys, { category, name, unit, reorder_point, brand, model, spec, cost_ref, price_ref, supplier_id: V1 });
    return { id, opening };
  });
  createReceipt(db, sys, { source: 'opening', location_id: W1, note: 'ยอดตั้งต้น (ตัวอย่าง)', lines: P.map(p => ({ product_id: p.id, qty: p.opening })) });
  createReceipt(db, sys, { source: 'opening', location_id: W2, note: 'ยอดตั้งต้นบนรถ (ตัวอย่าง)', lines: [{ product_id: P[0].id, qty: 80 }, { product_id: P[1].id, qty: 50 }] });
  const C1 = saveCustomer(db, sys, { name: 'บจก. ร่มเย็นอพาร์ตเมนต์ (ตัวอย่าง)', contact: 'คุณวิภา', phone: '0891234567', address: '99 ถ.ตัวอย่าง เขตตัวอย่าง กรุงเทพฯ 10000', tax_id: '0105555000001' });
  const C2 = saveCustomer(db, sys, { name: 'ร้านกาแฟบ้านสวน (ตัวอย่าง)', contact: 'คุณต้น', phone: '0812223333', address: 'นนทบุรี' });
  const J1 = saveProject(db, sys, { customer_id: C1, name: 'เดินสาย LAN ชั้น 3 อาคาร A (ตัวอย่าง)', system: 'LAN', address: 'อาคาร A ชั้น 3', owner_id: E.manager, status: 'รอติดตั้ง', coordinator: 'คุณวิภา', site_phone: '0891234567' });
  const J2 = saveProject(db, sys, { customer_id: C2, name: 'ติดกล้อง CCTV 4 จุด (ตัวอย่าง)', system: 'CCTV', address: 'ร้านกาแฟบ้านสวน นนทบุรี', owner_id: E.sales, status: 'สำรวจ' });
  createLead(db, { name: 'คุณใหม่ (ตัวอย่าง)', phone: '0861112222', area: 'บางนา กรุงเทพฯ', services: ['wifi', 'cctv'], detail: 'บ้าน 2 ชั้น Wi-Fi ไม่ถึงชั้นบน อยากติดกล้องหน้าบ้าน (ตัวอย่าง)', consent: true });
  return { accounts, ids: { E, W1, W2, V1, C1, C2, J1, J2, products: P.map(p => p.id) } };
}
