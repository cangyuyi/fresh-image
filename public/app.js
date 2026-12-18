import {copyEditor} from './copy.js';
import {catalogs,categories,resolveCategory} from './series.mjs';
import {defaultSize,formats} from './prompts.mjs';
import {setup,suiteData,renderHistory,showStory,showResult,promptError,captureSubmittedPrompts} from './suite.js';
const $=id=>document.getElementById(id);
const paths={
 stack:'M12 3 2 8l10 5 10-5Z M2 12l10 5 10-5 M2 16l10 5 10-5',
 wand:'M3 18 16 5l3 3L6 21z M12 9l3 3 M5 3v5M2.5 5.5h5 M19 14v6M16 17h6 M12 2v2M11 3h2',
 photo:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2 M3 17l5-5 4 4 4-6 5 6 M11 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
 brush:'M9 13 18 3q3-2 3 2L12 16 M10 14q-5-2-6 4l-2 2q8 3 10-4Z',
 expand:'M14 3h7v7 M21 3l-7 7 M10 21H3v-7 M3 21l7-7',
 chev:'M5 9l7 7 7-7',
 upload:'M12 16V3 M6 9l6-6 6 6 M3 15v4q0 2 2 2h14q2 0 2-2v-4',
 refresh:'M3 10a9 9 0 0 1 15-5l3 3 M21 3v5h-5 M21 14a9 9 0 0 1-15 5l-3-3 M3 21v-5h5',
 close:'M5 5l14 14 M19 5 5 19',
 copy:'M14 8H9q-2 0-2 2v9q0 2 2 2h10q2 0 2-2v-9q0-2-2-2Z M15 5q0-2-2-2H5q-2 0-2 2v9q0 2 2 2',
 trash:'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
 download:'M12 3v12 M6 10l6 6 6-6 M3 16v4h18v-4'
};
const icon=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[k]+'"/></svg>';
document.querySelectorAll('[data-i]').forEach(el=>el.outerHTML=icon(el.dataset.i));
const names={series:'商品套图',text:'文生图',edit:'图生图',mask:'局部重绘'};
const prompt=$('prompt'),paint=$('paint'),ctx=paint.getContext('2d');
let mode='series',connected=false,submitting=false,painted=false,timer;
const sources={series:'',text:'',edit:'',mask:''};
const referenceTarget=()=>mode==='text'?'edit':mode;
let referenceVersion=0,loadingReference=false;
const singleDrafts=new Map();
let cooldown=false;
function toast(text){
 clearTimeout(timer);
 const box=$('toast');
 box.textContent=text;
 box.hidden=false;
 timer=setTimeout(()=>box.hidden=true,4200);
}
function historyNotice(text){
 $('historyNotice').textContent=text;
 $('historyNotice').hidden=!text;
}
async function api(path,method='GET',body){
 const read=method==='GET';
 let res,data;
 try{
   res=await fetch('/api/'+path,{method,headers:{'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify(body),
     signal:AbortSignal.timeout(path.endsWith('/lettering')||method==='POST'?180000:30000)});
   data=await res.json();
 }catch{
   const error=Error(read?'无法连接本地工作台，请检查服务是否已启动。':'暂时无法确认提交结果，请先刷新记录，避免重复计费。');
   error.uncertain=true;
   throw error;
 }
 if(!res.ok)throw Error(data.error||'请求失败');
 if(path==='jobs'&&read){
   const warnings=Number(res.headers.get('X-Storage-Warnings'));
   historyNotice(warnings?'有 '+warnings+' 条本地文件读写异常，已保留原文件。请检查磁盘空间和图片目录。':'');
 }
 return data;
}
const label=id=>$(id).selectedOptions[0]?.textContent;
function update(){
 const source=sources[mode];
 $('chars').textContent=prompt.value.length.toLocaleString('en-US')+' / 15,000';
 $('clear').hidden=!prompt.value;
 const suite=mode==='series',n=+$('quantity').value;
 $('submitLabel').textContent=submitting?'提交中…':suite?'生成 '+n+' 张':'生成图片';
 if(suite){
   const error=promptError();
   $('kind').textContent='首页介绍图';
   $('summary').textContent=error||(n?label('suiteSize')+' · 按 '+n+' 张计费':'不生成图片');
   $('create').disabled=loadingReference||cooldown||!connected||submitting||!n||!source||!!error;
   return;
 }
 $('kind').textContent=mode==='text'?'纯文字生成':names[mode];
 $('summary').textContent=['size','quality','count'].map(label).join(' · ');
 $('create').disabled=loadingReference||cooldown||!connected||submitting||!prompt.value.trim()||(mode!=='text'&&!source)||(mode==='mask'&&!painted);
}
let modelRevision=0;
async function loadModels(force=false){
 const revision=++modelRevision;
 try{
   const ids=await api(force?'models?refresh=1':'models');
   if(revision!==modelRevision)return;
   if(!ids.length){connected=false;throw Error('暂无可用图片模型')}
   const last=$('model').value;
   $('model').replaceChildren(...ids.map(id=>new Option(id,id)));
   $('model').value=[last,'gpt-image-2.6'].find(id=>ids.includes(id))||ids[0];
   $('state').textContent=ids.length+' 个模型';
   connected=true;
 }catch(error){
   if(revision!==modelRevision)return;
   if(connected){toast('刷新模型失败，暂时保留上次的模型列表');return}
   $('model').replaceChildren(new Option('连接失败，请刷新重试',''));
   $('state').textContent='模型未连接';
   toast(error.message);
   connected=false;
 }
 $('state').classList.toggle('connected',connected);
 update();
}
function switchMode(next){
 // 如果加载期间用户切换模式，丢弃旧请求，避免把界面又切回去。
 referenceVersion++;
 loadingReference=false;
 if(mode!==next){
   if(mode!=='series')singleDrafts.set(mode,{text:prompt.value,size:$('size').value,count:$('count').value});
   if(next!=='series'){
     const draft=singleDrafts.get(next);
     prompt.value=draft?.text??'';
     $('size').value=draft?.size??'auto';
     $('count').value=draft?.count??'1';
   }
 }
 mode=next;
 const source=sources[mode];
 if(source)$('ref').src=source;
 else $('ref').removeAttribute('src');
 const isSuite=mode==='series';
 $('studio').classList.toggle('series',isSuite);
 $('single').hidden=isSuite;
 $('suite').hidden=!isSuite;
 $('refLabel').textContent=isSuite?'商品参考图':'参考图';
 showStory(isSuite);
 document.querySelector('main').scrollTop=0;
 document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
 $('reference').hidden=mode==='text';
 $('drop').hidden=!!source;
 $('clearBox').hidden=$('stage').hidden=!source;
 paint.hidden=$('tools').hidden=mode!=='mask'||!source;
 prompt.placeholder={series:"",text:'描述你想生成的画面，包括主体、场景、构图、光线和风格',edit:'描述想保留的细节和希望改变的地方，比如保留商品，换成暖色木桌背景',mask:'涂抹需要修改的位置，描述希望在该区域生成的内容'}[mode];
 update();
}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>switchMode(b.dataset.mode));
$('studio').oninput=update;
// 商品名称回车只结束输入，避免意外触发整组计费。
for(const field of [$('product'),$('headline')])field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)e.preventDefault()};
$('clear').onclick=()=>{prompt.value='';update();prompt.focus()};
function expand(title,nodes){
 $('largeTitle').textContent=title;
 const old=nodes.map(n=>[n,n.parentElement,n.nextSibling]);
 $('slot').append(...nodes);
 $('large').onclose=()=>{
   old.reverse().forEach(([n,p,s])=>p.insertBefore(n,s));
   update();
 };
 $('large').showModal();
}
$('expand').onclick=()=>{expand('编辑提示词',[$('editor')]);prompt.focus()};
prompt.oninput=update;
$('enlarge').onclick=()=>expand('涂抹需要修改的区域',[$('stage'),$('tools')]);
$('finish').onclick=()=>$('large').close();
function focusPanel(){
 document.querySelector('aside').scrollTo(0,0);
 window.scrollTo(0,0);
}
function clearPaint(){
 ctx.clearRect(0,0,paint.width,paint.height);
 painted=false;
 update();
}
async function readImage(file){
   if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请使用 PNG、JPG 或 WebP 图片');
   if(file.size>20*1024*1024)throw Error('图片不能超过 20 MB');
   const data=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('读取图片失败'));
    reader.readAsDataURL(file);
   });
   const img=new Image();
   img.src=data;
   try{await img.decode()}catch{throw Error('图片无法打开，请换一张完整的原图')}
   if(img.naturalWidth*img.naturalHeight>32000000)throw Error('图片像素过高，请缩小后上传');
   return {data,img};
}
async function attach(file,next=referenceTarget(),version=++referenceVersion){
 if(!file){loadingReference=false;update();return}
 loadingReference=true;update();
 try{
   const {data,img}=await readImage(file);
   if(version!==referenceVersion)return;
   sources[next]=data;
   if(next==='mask'){
     paint.width=img.naturalWidth;
     paint.height=img.naturalHeight;
     painted=false;
   }
   switchMode(next);
   focusPanel();
   return true;
 }catch(e){if(version===referenceVersion)toast(e.message)}
 finally{if(version===referenceVersion){loadingReference=false;update()}}
}
$('drop').onclick=$('replace').onclick=()=>$('file').click();
$('file').onchange=()=>{
 attach($('file').files[0]);
 $('file').value='';
};
$('remove').onclick=()=>{
 sources[mode]='';
 if(mode==='mask')clearPaint();
 switchMode(mode);
};
$('reset').onclick=clearPaint;
window.ondragover=e=>e.preventDefault();
window.ondrop=e=>{
 e.preventDefault();
 if(!document.querySelector('dialog[open]')&&e.dataTransfer.files[0])attach(e.dataTransfer.files[0]);
};
window.onpaste=e=>{
 if(document.querySelector('dialog[open]'))return;
 const file=e.clipboardData.files[0];
 if(file){e.preventDefault();attach(file)}
};
function bindBrush(paint,widthInput,onPaint){
 const ctx=paint.getContext('2d');
 let lastPoint;
 function stroke(e){
  const rect=paint.getBoundingClientRect();
  const x=(e.clientX-rect.left)*paint.width/rect.width,y=(e.clientY-rect.top)*paint.height/rect.height;
  const width=Math.min(paint.width,paint.height)*Number(widthInput.value)/100;
  ctx.strokeStyle=ctx.fillStyle='#ce3722';
  ctx.lineWidth=width;
  ctx.lineCap='round';
  ctx.beginPath();
  if(lastPoint){
     ctx.moveTo(...lastPoint);ctx.lineTo(x,y);ctx.stroke();
  }else{
     ctx.arc(x,y,width/2,0,Math.PI*2);ctx.fill();
  }
  lastPoint=[x,y];
  onPaint();
 }
 paint.onpointerdown=e=>{paint.setPointerCapture(e.pointerId);lastPoint=null;stroke(e)};
 paint.onpointermove=e=>{if(paint.hasPointerCapture(e.pointerId))stroke(e)};
}
bindBrush(paint,$('width'),()=>{painted=true;update()});
function maskData(canvas=paint){
 // 编辑接口以透明像素表示重绘区域。
 const c=document.createElement('canvas');
 c.width=canvas.width;c.height=canvas.height;
 const m=c.getContext('2d');
 m.fillRect(0,0,c.width,c.height);
 m.globalCompositeOperation='destination-out';
 m.drawImage(canvas,0,0);
 return c.toDataURL();
}
function timeAgo(t){
 const min=Math.floor((Date.now()-t)/60000);
 return min<1?'刚刚':min<60?min+' 分钟前':min<1440?Math.floor(min/60)+' 小时前':new Date(t).toLocaleDateString('zh-CN');
}
const url=j=>'/image/'+j.id;
async function reference(j,next=referenceTarget()){
 const version=++referenceVersion;
 loadingReference=true;update();
 try{
   const res=await fetch(url(j));
   if(!res.ok)throw Error('无法读取原图');
   const file=await res.blob();
   if(version!==referenceVersion||!await attach(file,next,version))return;
   if(next==='edit')prompt.focus({preventScroll:true});
   return true;
 }catch(e){if(version===referenceVersion)toast(e.message)}
 finally{if(version===referenceVersion){loadingReference=false;update()}}
}
async function reuse(j){
 const next=j.group?'edit':j.mode;
 if(next!=='text'&&j.status==='done'){
   if(!await reference(j,next))return;
   toast('已用这张成图作为新参考图');
 }else{
   switchMode(next);
   if(next!=='text')toast('已填入提示词，请确认参考图和选区');
 }
 prompt.value=j.prompt;
 // 复用一张历史图，不能沿用之前表单里的多张计费数量。
 $('count').value='1';
 for(const key of ['model','size','quality']){
   if(Array.from($(key).options).some(o=>o.value===j[key]))$(key).value=j[key];
 }
 focusPanel();prompt.focus({preventScroll:true});update();
}
function download(el,j){
 const suffix=j.group?'-'+String(j.index+1).padStart(2,'0')+'-第'+(j.version??1)+'版':'';
 el.href=url(j);el.download='山海拾味记-'+j.created+suffix+'.'+j.ext;
}
function preview(j){
 const img=$('original');
 $('info').textContent=names[j.mode];
 img.onload=()=>$('info').textContent=names[j.mode]+' · '+img.naturalWidth+' × '+img.naturalHeight;
 img.src=url(j);
 download($('download'),j);
 $('fullprompt').textContent=j.group?[j.theme,j.title,j.description,j.scene].filter(Boolean).join('\n'):j.prompt;
 $('use').onclick=()=>{$('preview').close();reference(j)};
 $('preview').showModal();
}
$('close').onclick=()=>$('preview').close();
document.querySelectorAll('dialog').forEach(d=>d.onclick=e=>{
 if(e.target!==d)return;
 const rect=d.getBoundingClientRect();
 if(e.clientX<rect.left||e.clientY<rect.top||e.clientX>rect.right||e.clientY>rect.bottom)d.close('cancel');
});
function removeJob(j,multiple){
 const d=$('confirm');
 d.querySelector('h3').textContent=multiple?'删除第 '+(j.version??1)+' 版？':'删除这条记录？';
 d.querySelector('p').textContent=multiple?'只删除选中的版本，其他版本会保留。':'本机保存的这张图片和提示词也会删除。';
 d.returnValue='';
 d.onclose=async()=>{
   if(d.returnValue!=='ok')return;
   try{await api('jobs/'+j.id,'DELETE');await refresh()}catch(e){toast(e.message)}
 };
 d.showModal();
}
let historyJobs=[];
const retrying=new Set();
async function retryFrame(j,source,mask){
 if(retrying.has(j.id))return;
 retrying.add(j.id);
 let notice;
 try{
   const result=await api('jobs/'+j.id+'/retry','POST',{attempt:j.attempt??0,source,mask});
   notice=result.group?'正在重试第 '+(result.index+1)+' 张':'已提交 1 张'+names[result.mode]+'任务';
 }catch(e){notice=e.message}
 finally{retrying.delete(j.id)}
 toast(notice);
 await refresh();
}
function fillRevision(j){
 $('basePreview').src=url(j);
 $('baseLabel').textContent='当前第 '+(j.version??1)+' 版 · '+formats[j.size]+' · '+j.model;
 $('revisionSize').value=j.size||defaultSize;
 $('revisionTitle').value=j.title||'';
 $('revisionDescription').value=j.description||'';
 $('revisionNotes').value=j.notes||'';
 $('revisionPosition').value=j.position||'lower';
 $('revisionMore').open=false;
 const category=$('revisionCategory'),shot=$('revisionShot');
 category.replaceChildren(...Object.entries(categories).map(([id,name])=>new Option(name,id)));
 category.value=j.category||'auto';
 function options(){
   const list=catalogs[resolveCategory(category.value,j.product||'')];
   shot.replaceChildren(...list.map(([name],i)=>new Option(name,i)));
   if(category.value===(j.category||'auto')){
     if(j.shot==null)shot.prepend(new Option(j.theme+'（原画面）',''));
     shot.value=j.shot??'';
   }else shot.value=j.index;
   shot.onchange=()=>$('revisionScene').textContent=shot.value===''?j.scene:list[+shot.value][1];
   shot.onchange();
 }
 category.onchange=options;
 options();
}
function revisionData(){
 const shot=$('revisionShot').value;
 return {category:$('revisionCategory').value,shot:shot===''?null:+shot,
   title:$('revisionTitle').value,description:$('revisionDescription').value,
   notes:$('revisionNotes').value,position:$('revisionPosition').value,size:$('revisionSize').value};
}
function openFrameDialog(j,slot){
 const dialog=$('retryDialog'),submit=$('retrySubmit'),gallery=$('retryGallery');
 const preview=$('retryPreview'),notice=$('retryNotice');
 let chosen='',version=0;
 const edit=!!slot,missing=!j.referenceId,needsMask=j.mode==='mask';
 const maskBoard=$('retryPaint'),maskImage=$('retryMaskImage');
 let drawn=false;
 dialog.classList.toggle('maskRetry',needsMask);
 $('retryMaskEditor').hidden=true;
 if(needsMask){
   bindBrush(maskBoard,$('retryWidth'),()=>{
     drawn=true;
     submit.disabled=!chosen;
     if(notice.textContent)notice.textContent='';
   });
   $('retryClear').onclick=()=>{
     maskBoard.getContext('2d').clearRect(0,0,maskBoard.width,maskBoard.height);
     drawn=false;
     submit.disabled=true;
     notice.textContent='请涂抹需要重绘的区域';
   };
 }
 let useCurrent=false,sending=false,editor;
 $('revisionSource').hidden=!edit;
 function chooseInput(current){
   if(sending)return;
   version++;
   useCurrent=current;
   $('fromCurrent').setAttribute('aria-pressed',String(current));
   $('fromOriginal').setAttribute('aria-pressed',String(!current));
   $('revisionReference').hidden=current;
   gallery.hidden=current||!missing;
   dialog.classList.toggle('copyOnly',current);
   notice.textContent='';
   $('retryHelp').textContent=current?'沿用当前选中的成图，只修改框内文字。未改动的文案会保留，旧版照常保存。':
     edit?'按原商品参考图重新构图，保留原版本。留空的文案由模型重新拟写。':'提示词和生成参数会沿用原设置。';
   if(!edit&&!j.group){
     $('retryHelp').textContent=(needsMask?'选回原图并重新涂抹修改区域。':'请选回原来的参考图。')+'将沿用原模型、参数和提示词「'+j.prompt+'」。';
   }
   submit.disabled=current||(missing&&!chosen);
   editor?.toggle(current);
 }
 dialog.classList.toggle('regenerating',edit);
 $('revisionFields').hidden=!edit;
 if(edit){
   fillRevision(j);
   editor=copyEditor(j,api,valid=>{submit.disabled=sending||!valid});
 }
 $('fromCurrent').onclick=()=>chooseInput(true);
 $('fromOriginal').onclick=()=>chooseInput(false);
 $('retryTitle').textContent=j.group?(edit?'重新生成第 ':'重试第 ')+(j.index+1)+' 张 · '+j.theme:'重新生成 · '+names[j.mode];
 $('retryCancel').setAttribute('aria-label',edit?'取消重新生成':'取消重试');
 $('retrySelection').textContent=missing?(needsMask?'旧任务未保存原图和涂抹区域':'旧任务未保存参考图，请补选原图'):'已载入原商品参考图';
 $('retryUpload').hidden=gallery.hidden=!missing;
 preview.hidden=missing;
 submit.disabled=missing;
 const action=edit?'生成新版本':'重新生成 1 张';
 submit.textContent=action;
 notice.textContent='';
 gallery.replaceChildren();
 if(!missing)preview.src='/reference/'+j.id;
 async function choose(load,label,button){
   if(sending)return;
   const current=++version;
   chosen='';
   drawn=false;
   $('retryMaskEditor').hidden=true;
   submit.disabled=true;
   notice.textContent='读取中…';
   try{
     const data=await load();
     if(current!==version)return;
     if(needsMask){
       maskImage.src=data;
       await maskImage.decode();
       if(current!==version)return;
       maskBoard.width=maskImage.naturalWidth;
       maskBoard.height=maskImage.naturalHeight;
       $('retryMaskEditor').hidden=false;
     }
     chosen=data;
     preview.src=data;
     preview.hidden=false;
     $('retrySelection').textContent=label;
     for(const el of gallery.children)el.setAttribute('aria-pressed',el===button);
     notice.textContent=needsMask?'请涂抹需要重绘的区域':'';
     submit.disabled=needsMask;
   }catch(e){
     if(current===version)notice.textContent=e.message;
   }
 }
 function option(src,label,load){
   const button=document.createElement('button');
   const img=new Image();
   img.alt=button.title=label;
   img.src=src;
   img.loading='lazy';
   button.append(img);
   button.setAttribute('aria-pressed','false');
   button.onclick=()=>choose(load,label,button);
   gallery.append(button);
 }
 const current=sources[j.mode];
 if(missing&&current)option(current,'当前'+names[j.mode]+'参考图',()=>current);
 if(missing)for(const item of historyJobs){
   if(item.status!=='done')continue;
   const label=[item.product,item.theme||names[item.mode],timeAgo(item.created)].filter(Boolean).join(' · ');
   option(url(item),label,async()=>{
     const res=await fetch(url(item));
     if(!res.ok)throw Error('无法读取这张图片，请重新选择');
     return (await readImage(await res.blob())).data;
   });
 }
 $('retryUpload').onclick=()=>$('retryFile').click();
 $('retryFile').onchange=e=>{
   const file=e.target.files[0];
   if(file)choose(async()=>(await readImage(file)).data,file.name);
   e.target.value='';
 };
 $('retryCancel').onclick=()=>dialog.close();
 dialog.onclose=()=>{
   version++;
   editor?.close();
   maskBoard.onpointerdown=maskBoard.onpointermove=$('retryClear').onclick=null;
   maskBoard.width=maskBoard.height=0;
   maskImage.removeAttribute('src');
   $('fromCurrent').onclick=$('fromOriginal').onclick=null;
   preview.removeAttribute('src');
   gallery.replaceChildren();
   $('basePreview').removeAttribute('src');
   $('revisionCategory').onchange=$('revisionShot').onchange=null;
   $('retryFile').onchange=submit.onclick=null;
 };
 submit.onclick=async()=>{
   if((!useCurrent&&missing&&!chosen)||submit.disabled||sending)return;
   submit.disabled=true;
   if(!edit){
     if(needsMask&&!drawn){submit.disabled=false;return}
     const mask=needsMask?maskData(maskBoard):undefined;
     dialog.close();
     return retryFrame(j,chosen,mask);
   }
   sending=true;
   submit.textContent='提交中…';
   const requestVersion=version;
   try{
     const edits=useCurrent?editor.data():{...revisionData(),inputKind:'original',source:chosen||undefined};
     await api('jobs/'+j.id+'/regenerate','POST',{...edits,latestId:slot.newest.id});
     if(dialog.open&&version===requestVersion)dialog.close();
     toast('第 '+(j.index+1)+' 张正在生成新版本');
   }catch(e){
     if(dialog.open&&version===requestVersion){
       sending=false;
       notice.textContent=e.message;
       submit.textContent=action;
       submit.disabled=false;
     }else toast(e.message);
   }
   await refresh();
 };
 chooseInput(edit&&(missing||j.inputKind==='current'));
 dialog.showModal();
 dialog.scrollTop=0;
}
function needsRetrySource(j){
 return j.mode!=='text'&&j.inputKind!=='current'&&!j.referenceId;
}
function card(j,slot,selectVersion){
 const done=j.status==='done',busy=j.status==='pending';
 const el=document.createElement('article');
 const frame=document.createElement(done?'button':'div');
 frame.className='frame';
 if(done){

    const img=new Image();
    if(j.group&&j.size!==defaultSize)frame.classList.add('fullFrame');
    img.src=url(j);img.alt=j.group?[j.theme,j.title].filter(Boolean).join(' · '):j.prompt.slice(0,80);img.loading='lazy';
    frame.append(img);
   frame.onclick=()=>preview(j);
   frame.title='查看原图';
 }else{
   const hint=document.createElement('div');
   hint.className='message';
   if(busy){hint.classList.add('busy');hint.innerHTML=icon('refresh')+(j.attempt?'重试中…':j.version?'正在生成新版本…':'生成中…')}
   else{
     hint.classList.add('retryBox');
     const error=document.createElement('span'),note=document.createElement('small');
     error.textContent=j.message||'生成失败';
     note.textContent=j.status==='missing'?'可复制提示词，或切换到其他版本。':needsRetrySource(j)?
       (j.mode==='mask'?'需补选原图并重新涂抹':'需补选原参考图'):
       (j.mode==='mask'?'沿用原图、选区和提示词':j.mode==='text'?'沿用原提示词和参数':j.inputKind==='current'?'沿用上次的成图和选框':'沿用原图和提示词')+'，可能再次计费';
     hint.append(error,note);
   }
   frame.append(hint);
 }
 const tag=document.createElement('span');
 tag.className='tag';tag.textContent=j.group?String(j.index+1).padStart(2,'0')+' · '+j.theme:names[j.mode];if(!j.group)frame.append(tag);el.append(frame);
 const desc=document.createElement('div');desc.className='desc';
 desc.innerHTML='<p></p><div class="details"><span></span><time></time></div><div class="actions"></div>';
 desc.firstChild.textContent=desc.firstChild.title=j.group?([j.title,j.description].filter(Boolean).join(' · ')||j.scene):j.prompt;
 const multiple=slot?.versions.length>1;
 if(j.group){
   tag.className='shotLabel';
   if(multiple){
     const picker=document.createElement('select');
     picker.setAttribute('aria-label','第 '+(j.index+1)+' 张的版本');
     for(const v of slot.versions){
       const state=v.status==='pending'?' · 生成中':v.status==='error'?' · 失败':'';
       picker.add(new Option('第 '+(v.version??1)+' 版'+state,v.id));
     }
     picker.value=j.id;
     picker.onchange=()=>selectVersion(picker.value);
     tag.append(picker);
   }
   desc.prepend(tag);
 }
 desc.querySelector('.details span').textContent=j.group&&formats[j.size]?j.model+' · '+formats[j.size]:j.model;
 desc.querySelector('time').textContent=timeAgo(j.versionCreated||j.created);
 const actions=desc.lastChild;
 function add(k,label,text,action){
   const b=document.createElement(k==='download'?'a':'button');
   b.title=text;b.setAttribute('aria-label',text);
   b.innerHTML=icon(k)+label;
   if(action)b.onclick=action;
   actions.append(b);
   return b;
 }
 add('copy','复制','复制提示词',async()=>{
   try{await navigator.clipboard.writeText(j.prompt);toast('已复制提示词')}catch{toast('复制失败，请使用复用后手动复制')}
 });
 add('wand','复用','复用提示词和参数',()=>reuse(j));
 if(done){
   add('photo','参考','用作参考图',()=>reference(j));
   add('brush','重绘','局部重绘',()=>reference(j,'mask'));
   download(add('download','下载','下载原图'),j);
 }
 if(!busy)add('trash','删除',multiple?'删除当前版本':'删除记录',()=>removeJob(j,multiple)).className='danger';
 if(j.status==='error'){
   const retry=add('refresh','重新生成','重新生成',async()=>{
     if(needsRetrySource(j))return openFrameDialog(j);
     retry.disabled=true;
     try{await retryFrame(j)}finally{retry.disabled=false}
   });
   retry.className='newVersion';
   retry.disabled=retrying.has(j.id)||!!slot?.busy;
 }else if(done&&j.group){
   const b=add('refresh',slot.busy?'新版本生成中…':'重新生成','重新生成第 '+(j.index+1)+' 张',()=>openFrameDialog(j,slot));
   b.className='newVersion';
   b.disabled=slot.busy;
 }
 el.append(desc);
 return el;
}
let poll,revision=0,readFailures=0;
async function refresh(){
 const id=++revision;
 clearTimeout(poll);
 try{
   const jobs=await api('jobs');
   if(id!==revision)return;
   historyJobs=jobs;
   readFailures=0;
   $('empty').hidden=!!jobs.length;
   renderHistory(jobs,card,toast);
   if(jobs.some(j=>j.status==='pending'))poll=setTimeout(refresh,3000);
 }catch{
   if(id!==revision)return;
   historyNotice('读取记录失败，正在重新连接。已提交的任务不会自动重发。');
   poll=setTimeout(refresh,Math.min(30000,2000*2**Math.min(readFailures++,4)));
 }
}
$('refresh').onclick=async()=>{
 $('refresh').firstChild.animate([{transform:'rotate(0)'},{transform:'rotate(360deg)'}],550);
 await Promise.all([refresh(),loadModels(true)]);
};
// 同一请求在断线后重送时使用原编号，用户主动改参数则视为新任务。
let previousSubmission;
$('studio').onsubmit=async e=>{
 e.preventDefault();
 if($('create').disabled||submitting)return;
 submitting=true;update();
 try{
   const payload={mode,prompt:prompt.value,model:$('model').value,size:$('size').value,quality:$('quality').value,count:Number($('count').value)};
   if(mode==='series'){
     Object.assign(payload,suiteData());
     delete payload.prompt;
   }
   if(mode!=='text')payload.source=sources[mode];
   if(mode==='mask')payload.mask=maskData();
   const {source,mask,...params}=payload;
   const signature=JSON.stringify(params);
   if(previousSubmission?.signature!==signature||source!==previousSubmission.source||mask!==previousSubmission.mask){
     previousSubmission={signature,source,mask,id:crypto.randomUUID()};
   }
   payload.requestId=previousSubmission.id;
   const resetPrompts=payload.mode==='series'?captureSubmittedPrompts():null;
   await api('jobs','POST',payload);
   cooldown=true;
   setTimeout(()=>{cooldown=false;update()},1000);
   previousSubmission=null;
   resetPrompts?.();
   await refresh();
   if(mode===payload.mode)showResult();
   toast('已提交 '+payload.count+' 张图片');
 }catch(e){
   if(e.uncertain)await refresh();
   else previousSubmission=null;
   toast(e.message);
 }finally{submitting=false;update()}
};
setup(update);
switchMode('series');loadModels();refresh();
