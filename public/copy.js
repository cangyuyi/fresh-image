const $=id=>document.getElementById(id);
const fields={title:'revisionTitle',description:'revisionDescription'};
const clamp=n=>Math.min(1,Math.max(0,n));
const center=r=>r.y+r.h/2;

function bounds(lines){
 if(!lines.length)return null;
 const x=Math.min(...lines.map(r=>r.x)),y=Math.min(...lines.map(r=>r.y));
 return {x,y,w:Math.max(...lines.map(r=>r.x+r.w))-x,h:Math.max(...lines.map(r=>r.y+r.h))-y};
}

// 优先找指定位置、横向居中的大字，再找其下方成行的说明。没有把握时让用户框选。
export function locate(lines,position){
 const area=lines.filter(r=>r.w>.03&&r.h>.012&&r.h<.3&&
   (position==='upper'?center(r)<.46:position==='lower'?center(r)>.54:true));
 const score=r=>r.h*Math.min(1,r.w*4)*(1-Math.abs(r.x+r.w/2-.5));
 const main=area.sort((a,b)=>score(b)-score(a))[0];
 if(!main||main.h<.032)return {};
 const title=area.filter(r=>Math.abs(center(r)-center(main))<main.h*.38).sort((a,b)=>a.x-b.x);
 const heading=bounds(title);
 const detail=area.filter(r=>center(r)>heading.y+heading.h&&r.y<heading.y+heading.h+.15&&r.h<main.h*.9)
  .sort((a,b)=>Math.abs(a.y-b.y)<.012?a.x-b.x:a.y-b.y);
 const group=items=>({rect:bounds(items),text:items.map(r=>r.text).join(' ')});
 return {title:group(title),description:group(detail)};
}
export function autoRegion(lines,changes){
 const parts=Object.keys(changes).map(k=>lines[k]?.rect);
 if(!parts.length||parts.some(r=>!r))return null;
 const rect=bounds(parts);
 const x=clamp(rect.x-.036),right=clamp(rect.x+rect.w+.036);
 let y=clamp(rect.y-.017),bottom=clamp(rect.y+rect.h+.017);
 const a=lines.title?.rect,b=lines.description?.rect;
 if(a&&b&&parts.length===1){
   const split=(a.y+a.h+b.y)/2;
   if(parts[0]===a)bottom=Math.min(bottom,split);
   else y=Math.max(y,split);
 }
 return {x,y,w:right-x,h:bottom-y};
}

export function copyEditor(job,api,update){
 const canvas=$('copyOverlay'),ctx=canvas.getContext('2d');
 const initial={title:job.title||'',description:job.description||''};
 const dirty=new Set();
 let open=true,active=false,loading=false,started=false,lines={},manual=null,drag=null;
 function changes(){
   const out={};
   for(const [key,id] of Object.entries(fields)){
     const value=$(id).value.trim();
     if(value!==initial[key].trim())out[key]=value;
   }
   return out;
 }
 function data(){
   const diff=changes();
   return {inputKind:'current',changes:diff,box:manual||autoRegion(lines,diff)};
 }
 function render(){
   if(!open||!active)return;
   const {box,changes:diff}=data();
   const changed=Object.keys(diff).length>0;
   const region=box||(!changed&&autoRegion(lines,lines.description?.rect?{title:'',description:''}:{title:''}));
   ctx.clearRect(0,0,800,800);
   if(region){
     const {x,y,w,h}=region;
     ctx.fillStyle='rgba(20,12,4,.34)';
     ctx.fillRect(0,0,800,800);
     ctx.clearRect(x*800,y*800,w*800,h*800);
     ctx.lineWidth=5;
     ctx.strokeStyle='#ffda8c';
     ctx.strokeRect(x*800,y*800,w*800,h*800);
   }
   $('autoBox').disabled=!manual;
   $('copyHint').textContent=loading?'正在本机识别文案…':
     !box&&changed?'请在图上框住需要修改的文字。':
     !changed?'请修改标题或介绍。识别出的文案请先核对。':
     '请确认选框覆盖要改的文字。框外保留原画面。';
   update(changed&&!!box&&!drag&&!loading&&box.w>=.02&&box.h>=.01);
 }
 function point(e){
   const r=canvas.getBoundingClientRect();
   return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)};
 }
 function move(e){
   if(!drag)return;
   const end=point(e);
   manual={x:Math.min(drag.x,end.x),y:Math.min(drag.y,end.y),w:Math.abs(drag.x-end.x),h:Math.abs(drag.y-end.y)};
   render();
 }
 canvas.onpointerdown=e=>{
   canvas.setPointerCapture(e.pointerId);
   drag=point(e);render();
 };
 canvas.onpointermove=move;
 canvas.onpointerup=e=>{
   move(e);drag=null;
   if(manual&&(manual.w<.02||manual.h<.01))manual=null;
   render();
 };
 canvas.onpointercancel=()=>{drag=manual=null;render()};
 $('autoBox').onclick=()=>{manual=null;render()};
 for(const [key,id] of Object.entries(fields))$(id).oninput=()=>{dirty.add(key);render()};
 async function detect(){
   started=loading=true;render();
   try{
     const detected=await api('jobs/'+job.id+'/lettering');
     if(!open)return;
     lines=locate(detected,job.position);
     for(const [key,id] of Object.entries(fields)){
       const text=lines[key]?.text;
       if(initial[key]||!text||text.length>$(id).maxLength)continue;
       initial[key]=text;
       if(active&&!dirty.has(key))$(id).value=text;
     }
   }catch{lines={}}
   finally{loading=false;render()}
 }
 return {
   data,
   toggle(on){
     active=on;
     canvas.hidden=$('copyActions').hidden=$('copyHint').hidden=!on;
     $('revisionPair').hidden=$('revisionScene').hidden=$('revisionMore').hidden=on;
     for(const [key,id] of Object.entries(fields)){
       if(!dirty.has(key))$(id).value=on?initial[key]:job[key]||'';
       $(id).placeholder=on?'未识别到文字，留空保留现状':'留空由模型拟写';
     }
     if(on&&!started)detect();
     render();
   },
   close(){
     open=false;
     for(const id of Object.values(fields))$(id).oninput=null;
     canvas.onpointerdown=canvas.onpointermove=canvas.onpointerup=canvas.onpointercancel=null;
     $('autoBox').onclick=null;
   }
 };
}
