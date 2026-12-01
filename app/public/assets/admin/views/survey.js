import { h, btn, field, select, busy, toast, card, pageHead, money } from '../ui.js';

// Project one metre-based geometry into either a floor plan or an isometric view.
function drawPlan(canvas, plan, iso) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  g.fillStyle = '#f0f6f7'; g.fillRect(0, 0, W, H);
  const w = Number(plan.width), d = Number(plan.depth), z = Number(plan.height);
  if (![w, d, z].every(v => Number.isFinite(v) && v > 0)) return;
  const project = (x, y, z) => iso ? [(x - y) * 0.866, (x + y) * 0.5 - z] : [x, y];
  const corners = [[0,0], [w,0], [w,d], [0,d]];
  const bounds = corners.flatMap(([x,y]) => [project(x,y,0), project(x,y,z)]);
  const xs = bounds.map(p => p[0]), ys = bounds.map(p => p[1]);
  const left = Math.min(...xs), top = Math.min(...ys);
  const dx = Math.max(...xs) - left, dy = Math.max(...ys) - top;
  const k = Math.min((W-100)/dx,(H-76)/dy);
  const pixel = (x,y,z) => { const [u,v] = project(x,y,z); return [(W-dx*k)/2+(u-left)*k,(H-dy*k)/2+(v-top)*k]; };
  const outline = (height, fill) => {
    g.beginPath();
    corners.forEach(([x,y], i) => { const p = pixel(x,y,height); if(i) g.lineTo(...p); else g.moveTo(...p); });
    g.closePath(); if(fill) { g.fillStyle = '#dcece8'; g.fill(); } g.stroke();
  };
  g.lineWidth = 2; g.strokeStyle = '#537c82'; outline(0,true);
  if(iso) {
    g.strokeStyle = '#98afb3'; outline(z,false);
    for(const [x,y] of corners) { g.beginPath(); g.moveTo(...pixel(x,y,0)); g.lineTo(...pixel(x,y,z)); g.stroke(); }
  }
  g.font = 'bold 16px sans-serif';
  plan.points.forEach((p,i) => {
    const [x,y] = pixel(+p.x,+p.y,+p.z);
    if (![x,y].every(Number.isFinite)) return;
    if(iso) { g.beginPath(); g.moveTo(...pixel(+p.x,+p.y,0)); g.lineTo(x,y); g.stroke(); }
    g.fillStyle = '#115561'; g.beginPath(); g.arc(x,y,7,0,Math.PI*2); g.fill();
    g.fillText(String(i+1),x+10,y-3);
  });
  if (!iso) return (px,py) => {
    const [ox,oy]=pixel(0,0,0);
    const x=(px-ox)/k, y=(py-oy)/k;
    return x>=0 && x<=w && y>=0 && y<=d ? {x:+x.toFixed(2), y:+y.toFixed(2)} : null;
  };
}
export async function view(ctx, id) {
  const look = await ctx.look(true);
  ctx.title('ใบสำรวจและ BOQ');
  const choose = select([['','เลือกโครงการ'], ...look.projects.map(p => [p.id,p.id+' · '+p.name])], id,
    { onchange: e => ctx.go('#/survey' + (e.target.value ? '/'+e.target.value : '')) });
  const root = h('div', { class:'stack' }, pageHead('ใบสำรวจและ BOQ','บันทึกพื้นที่ติดตั้งและวัสดุแยกตามโครงการ'), field('โครงการ', choose));
  if (!id) return root;
  const path = '/api/admin/surveys/'+id;
  const record = await ctx.api('GET',path), plan = record.plan;
  let revision = record.revision, dirty = false, iso = false;
  const edit = ctx.can(['crm:edit','req:create']);
  const canvas = h('canvas',{width:800,height:400,style:{width:'100%',height:'auto'},'aria-label':'ตำแหน่งจุดติดตั้งตามหมายเลข'});
  let locate;
  const redraw = () => { locate=drawPlan(canvas,plan,iso); };
  canvas.addEventListener('click', e => {
    if (!edit || !locate) return;
    const box=canvas.getBoundingClientRect();
    const point=locate((e.clientX-box.left)*canvas.width/box.width,(e.clientY-box.top)*canvas.height/box.height);
    if (!point) return;
    plan.points.push({...point,label:'จุดติดตั้ง '+(plan.points.length+1),z:0,progress:0});mark();renderPoints();
  });
  const mark = () => { dirty = true; redraw(); };
  function control(obj,key,label,type='number') {
    return field(label,h('input',{class:'in',type,step:'any',min:0,value:obj[key],disabled:!edit,
      oninput:e => { obj[key]=e.target.value; mark(); if(key==='progress') summary(); }}));
  }
  const toggle = btn('ดู 3D',{kind:'outline',onclick:() => { iso=!iso; toggle.textContent=iso?'ดู 2D':'ดู 3D'; redraw(); }});
  const points = h('div',{class:'stack'}), progress = h('p'), boq = h('div',{class:'stack'});
  function summary() {
    const n=plan.points.length;
    progress.textContent=n?'ความคืบหน้ารวม '+(plan.points.reduce((s,p)=>s+Number(p.progress),0)/n).toFixed(1)+'% · เฉลี่ยเท่ากัน '+n+' จุด':'ยังไม่มีจุดติดตั้ง';
  }
  const remove = (items,i,render) => edit ? btn('ลบ',{kind:'ghost',onclick:()=>{items.splice(i,1);mark();render();}}) : null;
  function renderPoints() {
    points.replaceChildren(...plan.points.map((p,i)=>h('div',{class:'form'},
      h('b',null,'จุดที่ '+(i+1)),control(p,'label','ชื่องาน / จุดติดตั้ง','text'),
      h('div',{class:'cols'},control(p,'x','X (ม.)'),control(p,'y','Y (ม.)'),control(p,'z','สูงจากพื้น (ม.)'),control(p,'progress','งานเสร็จ (%)')),remove(plan.points,i,renderPoints))));
    summary(); redraw();
  }
  const products = new Map(look.products.map(p=>[p.id,p]));
  function renderBoq() {
    boq.replaceChildren(...plan.materials.map((m,i)=>{
      const p=products.get(m.product_id), status=h('p',{class:'muted'});
      const update=()=>{status.textContent=p ? 'พร้อมใช้ '+p.available+' '+p.unit+' · ขาด '+Math.max(0,Number(m.qty)-p.available)+' '+p.unit+
        (ctx.can('price:view')?' · ราคาขายรวม ฿'+money(Number(m.qty)*Number(p.price_ref||0)):'') : 'ตรวจสอบสินค้าในคลัง';};
      update();
      return h('div',{class:'form'},h('b',null,m.product_id+' · '+(p?.name||'')),field('จำนวนตาม BOQ',h('input',{class:'in',type:'number',min:0.001,step:'0.001',value:m.qty,disabled:!edit,oninput:e=>{m.qty=e.target.value;mark();update();}})),status,remove(plan.materials,i,renderBoq));
    }));
  }
  const picker=select([['','เลือกวัสดุจากคลัง'],...look.products.map(p=>[p.id,p.id+' · '+p.name])],'');
  const save=async()=>{if(!dirty && revision)return; const r=await ctx.api('PUT',path,{revision,plan});revision=r.revision;dirty=false;};
  const saveBtn=btn('บันทึกใบสำรวจ',{onclick:()=>busy(saveBtn,async()=>{await save();toast('บันทึกใบสำรวจแล้ว');})});
  const quoteBtn=btn('สร้างใบเสนอราคาจาก BOQ',{kind:'outline',onclick:()=>busy(quoteBtn,async()=>{
    await save(); const r=await ctx.api('POST',path+'/quote',{revision});ctx.dirty();ctx.go('#/quotes/'+r.id);
  })});
  root.append(card('พื้นที่ติดตั้ง',h('div',{class:'form'},h('div',{class:'cols'},control(plan,'width','กว้าง X (ม.)'),control(plan,'depth','ยาว Y (ม.)'),control(plan,'height','สูง (ม.)')),
    field('รายละเอียดหน้างาน',h('textarea',{class:'in',disabled:!edit,oninput:e=>{plan.notes=e.target.value;mark();}},plan.notes)),toggle,edit?h('small',null,'แตะพื้นที่ในแปลน 2D เพื่อเพิ่มจุดติดตั้ง'):null,canvas)),
    card('จุดติดตั้งและความคืบหน้า',h('div',{class:'stack'},progress,points,edit?btn('เพิ่มจุดติดตั้ง',{kind:'outline',onclick:()=>{plan.points.push({label:'',x:0,y:0,z:0,progress:0});mark();renderPoints();}}):null)),
    card('BOQ และวัสดุพร้อมใช้',h('div',{class:'stack'},boq,edit?picker:null,edit?btn('เพิ่มวัสดุ',{kind:'outline',onclick:()=>{
      if(!picker.value)return; if(plan.materials.some(m=>m.product_id===picker.value))return toast('มีวัสดุนี้แล้ว แก้จำนวนในรายการเดิม');
      plan.materials.push({product_id:picker.value,qty:1});mark();renderBoq();
    }}):null)),h('div',{class:'actions'},edit?saveBtn:null,ctx.can('quotes:edit')?quoteBtn:null));
  renderPoints();renderBoq();return root;
}
