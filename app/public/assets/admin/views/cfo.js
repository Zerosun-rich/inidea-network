import { h, card, field, select, btn, busy, toast, pageHead, money, today } from '../ui.js';

const path='/api/admin/cfo';
const blocks=['กลุ่มลูกค้า','คุณค่าที่เสนอ','ช่องทางเข้าถึง','ความสัมพันธ์กับลูกค้า','กระแสรายได้','ทรัพยากรหลัก','กิจกรรมหลัก','พันธมิตรหลัก','โครงสร้างต้นทุน'];
const suggestions=['องค์กรและร้านค้าที่ต้องติดตั้งระบบ','สำรวจ ออกแบบ ติดตั้ง และส่งมอบโดยทีมเดียว','เว็บไซต์ การแนะนำ และฝ่ายขาย','ติดตามหลังติดตั้งและดูแลประกัน','ค่าอุปกรณ์ ค่าแรง และบริการดูแล','ช่าง เครื่องมือ คลังวัสดุ และแบบติดตั้ง','สำรวจ จัด BOQ เสนอราคา ติดตั้ง และตรวจรับ','ผู้จำหน่ายอุปกรณ์และผู้รับเหมาร่วม','อุปกรณ์ ค่าแรง เดินทาง และงานประกัน'];
const steps=['ยืนยันขอบเขตและตำแหน่งติดตั้ง','ตรวจ BOQ และอนุมัติราคางาน','ตรวจวัสดุและใบเบิก','ทดสอบระบบตามแบบ','ส่งมอบและบันทึกผลตรวจรับ'];
const amount=(value='')=>h('input',{class:'in',type:'number',step:'any',value});
const monthBox=value=>h('input',{class:'in',type:'month',value});
const shift=(month,n)=>{const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);};
const closeCash=v=>v.opening+v.received-v.paid;
function action(label,fn){const b=btn(label,{onclick:()=>busy(b,fn)});return b;}
function table(head,rows){
  return h('div',{style:{overflowX:'auto'}},h('table',null,h('thead',null,h('tr',null,head.map(x=>h('th',null,x)))),h('tbody',null,rows.map(r=>h('tr',null,r.map(v=>h('td',null,v)))))));
}
function chart(rows,series,title){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 640 240');svg.setAttribute('role','img');svg.setAttribute('aria-label',title);svg.style.width='100%';
  const el=(tag,attrs,label)=>{const n=document.createElementNS(svg.namespaceURI,tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,v));if(label!==undefined)n.textContent=label;svg.append(n);};
  const values=rows.flatMap(r=>r.data?series.map(s=>s.value(r.data)):[]);
  if(!values.length)return h('p',null,'ยังไม่มีงวดการเงินที่บันทึก');
  const lo=Math.min(0,...values),hi=Math.max(0,...values),span=hi-lo||1;
  const y=v=>185-145*(v-lo)/span, step=505/rows.length, width=Math.min(38,step/(series.length+1));
  for(const v of new Set([lo,0,hi])){el('line',{x1:105,x2:625,y1:y(v),y2:y(v),stroke:'#899599'});el('text',{x:99,y:y(v)+4,'text-anchor':'end',fill:'currentColor','font-size':13},Number(v.toFixed(0)).toLocaleString('th-TH'));}
  rows.forEach((r,i)=>{const x=110+(i+.5)*step;el('text',{x,y:218,'text-anchor':'middle',fill:'currentColor','font-size':13},r.month);
    if(!r.data){el('text',{x,y:105,'text-anchor':'middle',fill:'currentColor'},'—');return;}
    series.forEach((s,j)=>{const val=s.value(r.data);el('rect',{x:x+(j-series.length/2)*width,y:Math.min(y(0),y(val)),width:width-2,height:Math.max(1,Math.abs(y(0)-y(val))),fill:s.color});});});
  return h('div',null,svg,h('small',null,series.map(s=>h('span',{style:{marginRight:'16px'}},h('b',{style:{color:s.color}},'■ '),s.name)),'หน่วย บาท'));
}
const actualSeries=[{name:'เงินรับ',color:'#078477',value:v=>v.received},{name:'เงินจ่าย',color:'#d37830',value:v=>v.paid}];
export async function overview(ctx){
  try{const r=await ctx.api('GET',path);return card('เงินรับและเงินจ่ายจริง',chart(r.history,actualSeries,'เงินรับและเงินจ่ายรายเดือน'),{action:btn('เปิด CFO',{href:'#/cfo',kind:'outline'})});}
  catch(e){return card('การเงิน',h('p',null,e.message));}
}
function forecast(history,inPct,outPct){
  const base=history.slice(-3);
  if(base.length!==3 || base.some(r=>!r.data))return [];
  const avg=k=>base.reduce((sum,r)=>sum+r.data[k],0)/3;
  const received=Math.round(avg('received')*(1+inPct/100)*100)/100;
  const paid=Math.round(avg('paid')*(1+outPct/100)*100)/100;
  let balance=closeCash(base[2].data);
  return [1,2,3].map(i=>{balance+=received-paid;return {month:shift(base[2].month,i),data:{received,paid,balance}};});
}
export async function view(ctx){
  ctx.title('CFO และประเมินงาน');
  const [r,look]=await Promise.all([ctx.api('GET',path),ctx.look()]);
  const lastMonth=shift(today().slice(0,7),-1);
  const save=async(kind,key,revision,data)=>{await ctx.api('PUT',path,{kind,key,revision,data});toast('บันทึกแล้ว');ctx.go('#/cfo');};
  const cashMonth=monthBox(lastMonth),opening=amount(),received=amount(),paid=amount();
  const selectedCash=()=>r.cash.find(k=>k.key===cashMonth.value);
  const loadCash=()=>{const v=selectedCash()?.data;opening.value=v?.opening??'';received.value=v?.received??'';paid.value=v?.paid??'';};cashMonth.onchange=loadCash;loadCash();
  const cash=card('บันทึกยอดเงินจริงของเดือนที่ปิดแล้ว',h('div',{class:'form'},field('เดือน',cashMonth),field('เงินสดต้นเดือน (บาท)',opening),field('เงินรับจริง (บาท)',received),field('เงินจ่ายจริง (บาท)',paid),action('บันทึกยอดเดือน',()=>save('cash',cashMonth.value,selectedCash()?.revision||0,{opening:opening.value,received:received.value,paid:paid.value}))));
  const inPct=amount(0),outPct=amount(0),prediction=h('div');
  const render=()=>{
    if([inPct,outPct].some(x=>x.value===''||!Number.isFinite(+x.value)||+x.value< -100||+x.value>1000)){prediction.replaceChildren(h('p',null,'กรอกสมมติฐานระหว่าง −100% ถึง 1,000%'));return;}
    const projected=forecast(r.history,+inPct.value,+outPct.value);
    if(!projected.length){prediction.replaceChildren(h('p',null,'ต้องมีข้อมูลจริง 3 เดือนติดต่อกันจึงจะคาดการณ์ได้'));return;}
    prediction.replaceChildren(chart(projected,[{name:'เงินสดปลายเดือนคาดการณ์',color:'#5963ad',value:v=>v.balance}],'ประมาณการเงินสดปลายเดือน'),table(['เดือน','รับคาดการณ์','จ่ายคาดการณ์','เงินสดปลายเดือน'],projected.map(x=>[x.month,money(x.data.received),money(x.data.paid),money(x.data.balance)])));
  };inPct.oninput=render;outPct.oninput=render;render();
  const fc=card('คาดการณ์เงินสด 3 เดือน',h('div',{class:'form'},h('p',null,'ใช้ค่าเฉลี่ยรับและจ่ายของ 3 เดือนล่าสุด ปรับตามสมมติฐานเดียวกันทุกเดือน เริ่มจากยอดเงินสดปิดงวดล่าสุด'),h('div',{class:'cols'},field('ปรับเงินรับ (%)',inPct),field('ปรับเงินจ่าย (%)',outPct)),prediction));
  const canvasFields=blocks.map((b,i)=>h('textarea',{class:'in',rows:2},r.canvas?.data.blocks[i]??suggestions[i]));
  const canvas=card('Business Model Canvas',h('div',{class:'form'},r.canvas?null:h('p',null,'ตัวอย่างสำหรับธุรกิจติดตั้งระบบ แก้ไขก่อนบันทึกเป็นโมเดลของบริษัท'),h('div',{class:'cols'},blocks.map((b,i)=>field(b,canvasFields[i]))),action('บันทึก Canvas',()=>save('canvas','company',r.canvas?.revision||0,{blocks:canvasFields.map(x=>x.value)}))));
  const project=select([['','เลือกโครงการ'],...look.projects.map(x=>[x.id,x.id+' · '+x.name])],'');
  const period=monthBox(today().slice(0,7)),checks=steps.map(()=>h('input',{type:'checkbox'})),name=h('input',{class:'in'}),unit=h('input',{class:'in'}),target=amount(),actual=amount(),direction=select([['higher','มากกว่าหรือเท่ากับเป้า'],['lower','น้อยกว่าหรือเท่ากับเป้า']],'higher'),note=h('textarea',{class:'in'});
  const chosen=()=>r.reviews.find(x=>x.key===project.value+'/'+period.value);
  const reset=()=>{const v=chosen()?.data;checks.forEach((c,i)=>c.checked=v?.steps[i]??false);name.value=v?.kpi??'จุดติดตั้งที่ผ่านการทดสอบ';unit.value=v?.unit??'จุด';target.value=v?.target??'';actual.value=v?.actual??'';direction.value=v?.direction??'higher';note.value=v?.note??'';};project.onchange=reset;period.onchange=reset;reset();
  const review=card('ประเมิน SOP และ KPI รายโครงการ',h('div',{class:'form'},field('โครงการ',project),field('เดือนประเมิน',period),steps.map((s,i)=>h('label',null,checks[i],' '+s)),field('ตัวชี้วัด',name),field('หน่วย',unit),field('เกณฑ์ผ่าน',direction),h('div',{class:'cols'},field('เป้าหมาย',target),field('ผลจริง',actual)),field('หลักฐาน / สิ่งที่ต้องแก้ไข',note),action('บันทึกผลประเมิน',()=>{if(!project.value)throw Error('เลือกโครงการก่อน');return save('review',project.value,chosen()?.revision||0,{month:period.value,steps:checks.map(x=>x.checked),kpi:name.value,unit:unit.value,direction:direction.value,target:target.value,actual:actual.value,note:note.value});}),
    table(['โครงการ / งวด','SOP','KPI','ผลจริง / เป้า','ผล KPI','ผู้ประเมิน'],r.reviews.map(x=>[x.key,x.data.sop+'%',x.data.kpi,x.data.actual+' / '+x.data.target+' '+x.data.unit,x.data.passed?'ผ่าน':'ต่ำกว่าเกณฑ์',x.by]))));
  const report=card('วิเคราะห์กระแสเงินสดจริง',h('div',null,chart(r.history,actualSeries,'เปรียบเทียบเงินสดรับและจ่ายจริง'),table(['เดือน','เงินสดต้นเดือน','เงินรับ','เงินจ่าย','กระแสเงินสดสุทธิ','เงินสดปลายเดือน'],r.cash.slice().reverse().map(x=>[x.key,...[x.data.opening,x.data.received,x.data.paid,x.data.received-x.data.paid,closeCash(x.data)].map(money)]))));
  return h('div',{class:'stack'},pageHead('CFO และประเมินงาน','ข้อมูลบริหาร IN IDEA NETWORK'),report,fc,cash,canvas,review);
}
