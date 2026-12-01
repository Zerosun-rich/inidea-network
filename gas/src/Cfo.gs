/** Management cash book: one reconciled monthly statement, a canvas, and project reviews. */
function cfoKey_(v) {
  const month = String(v || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail_('เลือกเดือนให้ถูกต้อง');
  return month;
}
function cfoPeriod_(month, delta) {
  const d = new Date(month + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}
function cfoRecords_(kind) {
  return rows_('management').filter(r => r.kind === kind).map(r => ({
    key: r.key, revision: Number(r.revision), by: r.by, at: r.at, data: JSON.parse(r.body)
  }));
}
function cfoSave_(actor, input) {
  const kind = oneOf_(input.kind, ['cash','canvas','review'], 'ประเภท');
  const v = input.data || {};
  let key, data;
  if (kind === 'cash') {
    key = cfoKey_(input.key);
    if (key >= bkkDate_().slice(0,7)) fail_('บันทึกได้เฉพาะเดือนที่สิ้นสุดแล้ว');
    const currency = n => r2_(num_(n, {max:1e12}));
    data = {opening:r2_(num_(v.opening,{min:-1e12,max:1e12})), received:currency(v.received), paid:currency(v.paid)};
  } else if (kind === 'canvas') {
    key = 'company';
    if (!Array.isArray(v.blocks) || v.blocks.length !== 9) fail_('ต้องมี Canvas 9 ช่อง');
    data = {blocks:v.blocks.map(b=>text_(b,{max:3000}))};
  } else {
    const project = getProject_(input.key);
    key = project.id + '/' + cfoKey_(v.month);
    if (!Array.isArray(v.steps) || v.steps.length !== 5 || v.steps.some(s=>typeof s !== 'boolean')) fail_('ตรวจ SOP ทั้งห้าขั้นตอน');
    const target=num_(v.target,{gt:true}), actual=num_(v.actual);
    data = {month:v.month, project:project.id, steps:v.steps, kpi:text_(v.kpi,{required:true,max:150}),
      unit:text_(v.unit,{required:true,max:40}), direction:oneOf_(v.direction,['higher','lower'],'เกณฑ์ KPI'),
      target,actual,note:text_(v.note,{max:1200}),sop:v.steps.filter(Boolean).length*20,
      passed:v.direction==='higher'?actual>=target:actual<=target};
  }
  return withLock_(()=>{
    const row=rows_('management').find(r=>r.kind===kind && r.key===key);
    const revision=row?Number(row.revision):0;
    if(input.revision!==revision) fail_('ข้อมูลมีการแก้ไขแล้ว กรุณาโหลดหน้าใหม่',409);
    const record=Object.assign(row||{},{kind,key,revision:revision+1,body:JSON.stringify(data),at:nowIso_(),by:actor.username});
    if(row) update_('management',record); else append_('management',[record]);
    return {revision:record.revision};
  });
}
function cfoReport_() {
  const cash=cfoRecords_('cash').sort((a,b)=>a.key.localeCompare(b.key));
  const latest=cash[cash.length-1], history=[];
  if(latest) {
    const byMonth=new Map(cash.map(r=>[r.key,r]));
    for(let i=-5;i<=0;i++) {
      const month=cfoPeriod_(latest.key,i);
      history.push({month,data:byMonth.has(month)?byMonth.get(month).data:null});
    }
  }
  return {cash,history,canvas:cfoRecords_('canvas')[0]||null,reviews:cfoRecords_('review')};
}
