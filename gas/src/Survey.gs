/** One versioned survey per installation project. All dimensions and offsets are metres. */
function readSurvey_(id) {
  getProject_(id);
  const row = find_('surveys', 'project_id', id);
  if (row) return { revision: Number(row.revision), plan: JSON.parse(row.body), updated_at: row.updated_at, updated_by: row.updated_by };
  return { revision: 0, plan: { width: 10, depth: 8, height: 3, notes: '', points: [], materials: [] } };
}
function surveyList_(value, label) {
  if (!Array.isArray(value) || value.length > 150) fail_(label + ' ต้องไม่เกิน 150 รายการ');
  return value;
}
function cleanSurvey_(input) {
  const size = (value, label) => num_(value, { gt: true, max: 1000, label: label });
  const width = size(input.width, 'ความกว้าง'), depth = size(input.depth, 'ความยาว'), height = size(input.height, 'ความสูง');
  const points = surveyList_(input.points, 'จุดติดตั้ง').map(p => ({
    label: text_(p.label, { required: true, max: 80, label: 'ชื่อจุด' }),
    x: num_(p.x, { max: width, label: 'X' }), y: num_(p.y, { max: depth, label: 'Y' }),
    z: num_(p.z, { max: height, label: 'ความสูงติดตั้ง' }), progress: num_(p.progress, { max: 100, label: 'ความคืบหน้า' })
  }));
  const seen = new Set();
  const materials = surveyList_(input.materials, 'BOQ').map(m => {
    const p = find_('products', 'id', m.product_id) || fail_('ไม่พบสินค้าในคลัง');
    if (seen.has(p.id)) fail_('สินค้าซ้ำ กรุณารวมจำนวนในบรรทัดเดียว');
    seen.add(p.id);
    return { product_id: p.id, qty: num_(m.qty, { min: 0.001, max: 1e7, label: 'จำนวนวัสดุ' }) };
  });
  return { width, depth, height, points, materials, notes: text_(input.notes, { max: 2000 }) };
}
function saveSurvey_(actor, id, input) {
  return withLock_(() => {
    const current = readSurvey_(id);
    if (input.revision !== current.revision) fail_('ข้อมูลเปลี่ยนแล้ว เปิดใบสำรวจใหม่ก่อนบันทึก', 409);
    const body = JSON.stringify(cleanSurvey_(input.plan || {}));
    if (body.length > 45000) fail_('รายละเอียดใบสำรวจยาวเกินไป');
    const old = find_('surveys', 'project_id', id);
    const row = Object.assign(old || {}, { project_id: id, revision: current.revision + 1, body,
      updated_at: nowIso_(), updated_by: actor.username });
    if (old) update_('surveys', row); else append_('surveys', [row]);
    return { revision: row.revision };
  });
}
function quoteSurvey_(actor, id, input) {
  return withLock_(() => {
    const survey = readSurvey_(id), p = getProject_(id);
    if (input.revision !== survey.revision) fail_('เปิดใบสำรวจล่าสุดก่อนสร้างใบเสนอราคา', 409);
    if (!survey.plan.materials.length) fail_('กรุณาเพิ่มวัสดุใน BOQ ก่อน');
    if (survey.plan.quote_id) return { id: survey.plan.quote_id };
    const note = 'BOQ ' + id + ' / ใบสำรวจรุ่น ' + survey.revision;
    const existing = rows_('quotes').find(q => q.project_id === id && q.note === note);
    let quote = existing ? { id: existing.id } : null;
    if (!quote) {
      const lines = survey.plan.materials.map(m => {
        const product = find_('products', 'id', m.product_id) || fail_('ไม่พบสินค้า ' + m.product_id);
        return { product_id: product.id, qty: m.qty, unit_price: Number(product.price_ref || 0) };
      });
      quote = createQuote_(actor, { project_id: id, customer_id: p.customer_id, note, lines, token: 'survey-quote-' + id + '-' + survey.revision });
    }
    const row = find_('surveys', 'project_id', id);
    survey.plan.quote_id = quote.id;
    row.body = JSON.stringify(survey.plan);
    update_('surveys', row);
    return quote;
  });
}
