import {shots,categories,catalogs,resolveCategory,shotOrder,frameSelection,versionSlots} from './series.mjs';
import {buildFrames,formats,syncPrompt} from './prompts.mjs';
import {saveFile,zip} from './zip.mjs';
const $=id=>document.getElementById(id);
let position='lower',active=0;
const num=()=>Number($('quantity').value);
const chosen=()=>resolveCategory($('category').value,$('product').value.trim());
const drafts=Array.from({length:shots.length},()=>({title:'',description:'',choices:{}}));
const selection=frameSelection();
const {selected,removed}=selection;
const draftAt=i=>drafts[selected[i]];
let notifyChange;
const pad=i=>String(i+1).padStart(2,'0');
function rows(){
 const kind=chosen();
 // 先确定原有镜头，再按图号过滤，避免移除后把其他图的形态改掉。
 const order=shotOrder(drafts.map(draft=>({shot:draft.choices[kind]})));
 return selected.map(index=>{
   const {title,description}=drafts[index];
   return {index,title,description,shot:order[index],promptOverride:drafts[index].promptOverride};
 });
}
export function suiteData(){
 return {count:num(),position,size:$('suiteSize').value,quality:$('quality').value,category:$('category').value,
   frames:rows(),product:$('product').value.trim(),notes:$('notes').value.trim()};
}
function invalidPrompt(text){
 if(text===undefined)return '';
 if(!text.trim())return '提示词为空';
 return text.length>15000?'提示词过长':'';
}
export function promptError(){
 const index=selected.find(i=>invalidPrompt(drafts[i].promptOverride));
 return index===undefined?'':'第 '+(index+1)+' 张'+invalidPrompt(drafts[index].promptOverride);
}
function flagPrompt(row,draft){
 const changed=draft.promptOverride!==undefined;
 row.classList.toggle('overridden',changed);
 if(changed)row.firstElementChild.title='本次使用手动提示词';
 else row.firstElementChild.removeAttribute('title');
}
function setManual(draft,text,automatic){
 if(text===automatic){
   delete draft.promptOverride;
   delete draft.promptBase;
 }else{
   draft.promptOverride=text;
   draft.promptBase=automatic;
 }
}
function displayPrompt(){
 if(!num())return;
 // 未展开的图也要联动，按原图号保留各自的手写内容。
 const generated=buildFrames(suiteData());
 for(const [i,{index,prompt}] of generated.entries()){
   const row=drafts[index];
   if(row.promptOverride!==undefined&&row.promptBase!==prompt){
     setManual(row,syncPrompt(row.promptOverride,row.promptBase,prompt),prompt);
     flagPrompt($('frames').children[i],row);
   }
 }
 const draft=draftAt(active),box=$('framePrompt');
 const changed=draft.promptOverride!==undefined,invalid=invalidPrompt(draft.promptOverride);
 flagPrompt($('frames').children[active],draft);
 $('framePromptState').textContent=invalid||(changed?'已修改 · 仅本次生效':'仅本次生效');
 $('framePromptState').classList.toggle('changed',changed);
 $('framePromptState').classList.toggle('error',!!invalid);
 if($('framePromptPanel').hidden)return;
 const text=draft.promptOverride??generated[active].prompt;
 if(box.value!==text){
   const scroll=box.dataset.frame===String(selected[active])?box.scrollTop:0;
   box.value=text;box.scrollTop=scroll;
 }
 box.dataset.frame=selected[active];
 box.setAttribute('aria-invalid',String(!!invalid));
 $('framePromptCount').textContent=text.length.toLocaleString('en-US')+' / 15,000';
 $('resetFramePrompt').disabled=!changed;
 $('framePromptHint').classList.toggle('error',!!invalid);
 $('framePromptHint').textContent=invalid?invalid+'，请调整或恢复自动。':
   changed?'更改设置会同步对应字段，其他修改仅本次生效。':'随表单自动更新。编辑只影响这张图，提交后恢复自动。';
}
// 连同本次移除的图号一起快照。接收成功才清理，提交期间的新改动保留。
export function captureSubmittedPrompts(){
 const snapshot=drafts.map(draft=>draft.promptOverride);
 return ()=>{
   drafts.forEach((draft,i)=>{
     if(draft.promptOverride===snapshot[i]){
       delete draft.promptOverride;
       delete draft.promptBase;
     }
   });
   selected.forEach((index,i)=>flagPrompt($('frames').children[i],drafts[index]));
   displayPrompt();
 };
}
function status(){
 const n=num(),current=draftAt(active);
 const written=rows().filter(row=>row.title.trim()||row.description.trim()).length;
 $('progress').textContent=n?'已填文案 '+written+' / '+n:'';
 if(!n){
   $('headline').value=$('intro').value='';
   $('shotPanel').removeAttribute('aria-labelledby');
   return;
 }
 $('headlineCount').textContent=current.title.length+' / 32';
 $('introCount').textContent=current.description.length+' / 120';
 const tab=$('frames').children[active];
 if(tab){
   tab.querySelector('small').textContent=current.title.trim()||current.description.trim()||'自动文案';
   tab.classList.toggle('written',!!(current.title.trim()||current.description.trim()));
 }
 displayPrompt();
}
function selectFrame(i,focus=false,reveal=true){
 active=i;
 const order=rows().map(row=>row.shot);
 const kind=chosen(),catalog=catalogs[kind],draft=draftAt(i);
 const tabs=$('frames');
 for(const [k,row] of Array.from(tabs.children).entries()){
   const tab=row.firstElementChild;
   tab.setAttribute('aria-selected',k===i);
   tab.tabIndex=k===i?0:-1;
 }
 const item=tabs.children[i],tab=item.firstElementChild;
 if(focus)tab.focus({preventScroll:true});
 // 只滚动选项卡列表，切图时保持工作台和输入框的位置。
 if(reveal){
   if(item.offsetTop<tabs.scrollTop)tabs.scrollTop=item.offsetTop;
   else if(item.offsetTop+item.offsetHeight>tabs.scrollTop+tabs.clientHeight)tabs.scrollTop=item.offsetTop+item.offsetHeight-tabs.clientHeight;
   if(item.offsetLeft<tabs.scrollLeft)tabs.scrollLeft=item.offsetLeft;
   else if(item.offsetLeft+item.offsetWidth>tabs.scrollLeft+tabs.clientWidth)tabs.scrollLeft=item.offsetLeft+item.offsetWidth-tabs.clientWidth;
 }
 $('frames').setAttribute('aria-orientation',matchMedia('(max-width:1050px)').matches?'horizontal':'vertical');
 $('shotPanel').setAttribute('aria-labelledby',tab.id);
 $('currentNumber').textContent='第 '+(selected[i]+1)+' 张';
 const custom=draft.choices[kind]!==undefined;
 $('sceneMode').textContent=categories[kind]+' · '+(custom?'手动选择':'默认顺序');
 $('resetShot').disabled=!custom;
 $('sceneSelect').replaceChildren(...catalog.map(([name],k)=>new Option(name,k)));
 $('sceneSelect').value=order[i];
 $('sceneText').textContent=catalog[order[i]][1];
 $('headline').value=draft.title;
 $('intro').value=draft.description;
 $('prev').disabled=!i;
 $('next').disabled=i===num()-1;
 status();
}
function syncSelection(reveal=true){
 $('quantity').value=selected.length;
 updateCount(reveal);
 notifyChange();
}
function removeFrame(i,focus){
 const wasActive=active;
 selection.remove(i);
 if(i<wasActive)active--;
 syncSelection(focus||i===wasActive);
 if(focus){
   const target=$('frames').children[active]?.firstElementChild??$('undoRemove');
   target.focus({preventScroll:true});
 }
}
function updateCount(reveal=true){
 const n=num(),kind=chosen();
 selection.resize(n);
 $('undoRemove').hidden=!removed.length;
 $('undoRemove').textContent=removed.length?'恢复第 '+(removed.at(-1)+1)+' 张':'';
 $('num').textContent=n+' 张';
 $('less').disabled=n===0;
 $('more').disabled=n===shots.length;
 $('storyBody').hidden=!n;
 $('noFrames').hidden=!!n;
 $('lineup').textContent=n?(kind==='auto'?'按通用顺序生成，选择品类可切换拍摄方案。':'当前按'+categories[kind]+'安排画面，可逐张调整。'):'0 张时不提交任务';
 active=Math.min(active,Math.max(0,n-1));
 const order=rows().map(row=>row.shot);
 $('frames').replaceChildren(...order.map((id,i)=>{
   const index=selected[i];
   const row=document.createElement('div');
   row.className='frameRow';
   row.setAttribute('role','presentation');
   const tab=document.createElement('button');
   tab.type='button';tab.id='frame-'+index;
   tab.setAttribute('role','tab');
   tab.setAttribute('aria-controls','shotPanel');
   tab.innerHTML='<span></span><div><b></b><small></small></div>';
   tab.querySelector('span').textContent=pad(index);
   tab.querySelector('b').textContent=catalogs[kind][id][0];
   const text=drafts[index].title.trim()||drafts[index].description.trim();
   tab.querySelector('small').textContent=text||'自动文案';
   row.classList.toggle('written',!!text);
   tab.onclick=()=>selectFrame(i);
   tab.onkeydown=e=>{
     if(e.key==='Delete'){e.preventDefault();removeFrame(i,true);return}
     const next={ArrowRight:i+1,ArrowDown:i+1,ArrowLeft:i-1,ArrowUp:i-1,Home:0,End:n-1}[e.key];
     if(Number.isInteger(next)){e.preventDefault();selectFrame((next+n)%n,true)}
   };
   const close=document.createElement('button');
   close.type='button';
   close.className='removeFrame';
   close.title='移除第 '+(index+1)+' 张';
   close.setAttribute('aria-label',close.title);
   close.textContent='×';
   close.onclick=e=>removeFrame(i,e.detail===0);
   row.append(tab,close);
   flagPrompt(row,drafts[index]);
   return row;
 }));
 if(n)selectFrame(active,false,reveal);
 else status();
}
export function showStory(on){
 $('story').hidden=$('backStory').hidden=!on;
 document.querySelector('main').classList.toggle('planning',on);
 if(on)updateCount();
}
export function showResult(){
 const main=document.querySelector('main');
 if($('story').hidden) $('scroll').scrollTop=0;
 else main.scrollTo(0,$('history').offsetTop);
 if(matchMedia('(max-width:840px)').matches)$('history').scrollIntoView({block:'start'});
}
export function setup(update){
 notifyChange=update;
 for(const [size,ratio] of Object.entries(formats)){
   $('suiteSize').add(new Option(ratio,size));
   $('revisionSize').add(new Option(ratio,size));
 }
 $('suiteSize').onchange=$('quality').onchange=()=>{displayPrompt();update()};
 $('undoRemove').onclick=()=>{
   active=selection.undo();
   syncSelection();
 };
 $('category').replaceChildren(...Object.entries(categories).map(([id,name])=>new Option(id==='auto'?'自动判断':name,id)));
 $('category').onchange=()=>updateCount();
 $('product').addEventListener('input',()=>updateCount());
 $('quantity').oninput=()=>updateCount();
 $('less').onclick=()=>{$('quantity').stepDown();updateCount();update()};
 $('more').onclick=()=>{$('quantity').stepUp();updateCount();update()};
 const buttons=document.querySelectorAll('[data-position]');
 for(const b of buttons)b.onclick=()=>{
   position=b.dataset.position;
   for(const option of buttons)option.setAttribute('aria-pressed',String(option===b));
   displayPrompt();
   update();
 };
 $('notes').addEventListener('input',displayPrompt);
 $('toggleFramePrompt').onclick=()=>{
   const panel=$('framePromptPanel');
   panel.hidden=!panel.hidden;
   $('toggleFramePrompt').setAttribute('aria-expanded',String(!panel.hidden));
   $('framePromptAction').textContent=panel.hidden?'显示底层提示词':'收起底层提示词';
   if(!panel.hidden){
     displayPrompt();
     panel.scrollIntoView({block:'nearest'});
   }
 };
 $('framePrompt').oninput=()=>{
   const draft=draftAt(active);
   const text=$('framePrompt').value;
   setManual(draft,text,buildFrames(suiteData())[active].prompt);
   displayPrompt();
   update();
 };
 $('resetFramePrompt').onclick=()=>{
   delete draftAt(active).promptOverride;
   delete draftAt(active).promptBase;
   displayPrompt();
   update();
 };
 $('sceneSelect').onchange=()=>{draftAt(active).choices[chosen()]=+$('sceneSelect').value;updateCount()};
 $('resetShot').onclick=()=>{delete draftAt(active).choices[chosen()];updateCount()};
 $('headline').oninput=()=>{draftAt(active).title=$('headline').value;status();update()};
 $('intro').oninput=()=>{draftAt(active).description=$('intro').value;status();update()};
 $('next').onclick=()=>selectFrame(active+1);
 $('prev').onclick=()=>selectFrame(active-1);
 $('seeResults').onclick=showResult;
 $('backStory').onclick=()=>$('story').scrollIntoView({block:'start'});
 const narrow=matchMedia('(max-width:840px)');
 function arrange(){
   if(narrow.matches)$('studio').insertBefore($('story'),document.querySelector('footer'));
   else document.querySelector('main').prepend($('story'));
   updateCount();
 }
 narrow.addEventListener('change',arrange);
 arrange();
}
const sessionChoices=new Map();
function choiceKey(j){return 'studio-version-'+j.group+'-'+j.index}
function readChoice(j){
 const key=choiceKey(j);
 let saved=sessionChoices.get(key);
 try{saved??=JSON.parse(localStorage.getItem(key))}catch{}
 return saved?.latest===j.id?saved.selected:null;
}
function saveChoice(j,id){
 const key=choiceKey(j),saved={latest:j.id,selected:id};
 sessionChoices.set(key,saved);
 try{localStorage.setItem(key,JSON.stringify(saved))}catch{}
}
function banner(items,toast){
 const el=document.createElement('div');el.className='groupHead';
 const ready=items.map(slot=>slot.available).filter(Boolean);
 const pending=items.filter(slot=>slot.busy).length;
 const failed=items.filter(slot=>!slot.available&&!slot.busy).length;
 const fallback=items.filter(slot=>slot.available&&slot.selected.status!=='done').length;
 el.innerHTML='<div><b></b><small></small></div><button></button>';
 el.querySelector('b').textContent=(items[0].newest.product||'商品')+' · 首页介绍图';
 el.querySelector('small').textContent='已完成 '+ready.length+' / '+items.length+(failed?' · '+failed+' 张失败':'')+(pending?' · 生成中':'')+
   (fallback?' · '+fallback+' 张沿用旧版':items.some(slot=>slot.versions.length>1)?' · 下载选中版本':'');
 const button=el.querySelector('button');
 button.disabled=!ready.length||items.some(slot=>slot.busy&&!slot.available);
 button.textContent=failed?'下载已完成图片':'整组下载';
 button.onclick=async()=>{
   const label=button.textContent;
   button.disabled=true;
   try{
     const files=[];
     for(const j of ready){
       button.textContent='打包中 '+(files.length+1)+' / '+ready.length;
       const response=await fetch('/image/'+j.id);
       if(!response.ok)throw Error();
       const name=String(j.index+1).padStart(2,'0')+'-'+j.theme+'.'+j.ext;
       files.push({name,blob:await response.blob()});
     }
     saveFile(await zip(files),(items[0].newest.product||'商品')+'-首页介绍图.zip');
   }catch{toast('打包失败，请重试')}
   finally{button.disabled=false;button.textContent=label}
 };
 return el;
}
export function renderHistory(jobs,card,toast){
 const groups=new Map();
 for(const job of jobs){
   const id=job.group||job.id;
   if(!groups.has(id))groups.set(id,[]);
   groups.get(id).push(job);
 }
 const nodes=[];
 for(const items of groups.values()){
   if(!items[0].group){nodes.push(card(items[0]));continue}
   const group=document.createElement('section');
   group.className='group';
   const list=document.createElement('div');
   list.className='groupItems';
   const slots=versionSlots(items,readChoice);
   function renderSlot(slot){
     return card(slot.selected,slot,id=>{
       saveChoice(slot.newest,id);
       slot.selected=slot.versions.find(j=>j.id===id);
       if(slot.selected.status==='done')slot.available=slot.selected;
       else slot.available=slot.versions.find(j=>j.status==='done');
       list.children[slots.indexOf(slot)].replaceWith(renderSlot(slot));
       group.firstChild.replaceWith(banner(slots,toast));
     });
   }
   list.append(...slots.map(renderSlot));
   group.append(banner(slots,toast),list);nodes.push(group);
 }
 $('grid').replaceChildren(...nodes);
}
