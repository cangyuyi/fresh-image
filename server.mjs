import {batchPlan,revisionPlan,copyPlan} from './batch.mjs';
import {defaultSize,formats} from './public/prompts.mjs';
import {region} from './copy-region.mjs';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile,rename,readdir,unlink,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {generate,imageType,getModels,clean} from './api.mjs';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
process.umask(0o077);
const port=4786;
const host='127.0.0.1:'+port;
const jobs=new Map();
const queue=[];
let active=0;
const files={'/prompts.mjs':['prompts.mjs','text/javascript'],'/copy.js':['copy.js','text/javascript'],'/suite.js':['suite.js','text/javascript'],'/series.mjs':['series.mjs','text/javascript'],'/zip.mjs':['zip.mjs','text/javascript'],'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css'],'/mark.svg':['mark.svg','image/svg+xml']};
const pathOf=(j)=>'data/'+j.id+'.'+j.ext;
const refDir='data/refs';
const refPath=id=>refDir+'/'+id;
const stencilPath=id=>refPath(id)+'.mask';
// 改字失败时保留所选版本，重试不依赖上一个版本是否还在，也不改变整组原参考图。
const copyPath=j=>refPath(j.id)+'.copy';
async function clearCopy(j){
 if(j.inputKind!=='current')return;
 try{await unlink(copyPath(j))}catch(e){if(e.code!=='ENOENT')console.error('清理改字底图失败')}
}
// 同组、同图号的所有版本都引用最初的商品照片。只有整组都删除后才清理。
const groupReferences=new Map();
const referenceFor=j=>j.referenceId??groupReferences.get(j.group);
const queueLocks=new Set();
async function releaseReference(id){
 if(!id||[...jobs.values()].some(j=>referenceFor(j)===id))return;
 for(const [group,ref] of groupReferences)if(ref===id)groupReferences.delete(group);
 for(const path of [refPath(id),stencilPath(id)]){
   try{await unlink(path)}catch(e){if(e.code!=='ENOENT')console.error('清理参考图失败')}
 }
}
async function saveReference(id,image,mask){
 await writeFile(refPath(id),image,{flag:'wx'});
 if(mask)await writeFile(stencilPath(id),mask,{flag:'wx'});
}
async function save(j){
  const path='data/'+j.id+'.json';
  await writeFile(path+'.tmp',JSON.stringify(j));
  await rename(path+'.tmp',path);
}
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const extensions=['png','jpeg','webp'];
let storageWarnings=0;
function recordIssue(file){
 storageWarnings++;
 console.error('历史记录读写异常，已保留原文件',file);
}
function validJob(j,name){
 return j&&uuid.test(j.id)&&name===j.id+'.json'&&Number.isFinite(j.created)&&
   typeof j.prompt==='string'&&typeof j.model==='string'&&['text','edit','mask','series'].includes(j.mode)&&
   ['pending','done','error'].includes(j.status)&&(!j.ext||extensions.includes(j.ext))&&
   (j.mode==='series'?uuid.test(j.group)&&Number.isInteger(j.index)&&j.index>=0&&j.index<15:!j.group)&&
   (!j.referenceId||uuid.test(j.referenceId))&&(!j.requestId||uuid.test(j.requestId));
}
async function initialize(){
 await mkdir(refDir,{recursive:true});
 const savedRefs=new Set(await readdir(refDir));
 const names=new Set(await readdir('data'));
 for(const name of names){
   if(!/^[a-f0-9-]{36}\.json\.deleting$/.test(name))continue;
   const record=name.slice(0,-9);
   if(names.has(record))continue;
   // 在删除事务中断时保住仍有图片的记录。
   if(extensions.some(ext=>names.has(name.slice(0,36)+'.'+ext))){
     try{await rename('data/'+name,'data/'+record);names.add(record)}catch{recordIssue(name)}
   }else recordIssue(name);
 }
 for(const file of names){
   if(!/^[0-9a-f-]{36}\.json$/.test(file))continue;
   let j;
   try{j=JSON.parse(await readFile('data/'+file,'utf8'))}
   catch{recordIssue(file);continue}
   if(!validJob(j,file)){recordIssue(file);continue}
   if(j.referenceId&&(!savedRefs.has(j.referenceId)||(j.mode==='mask'&&!savedRefs.has(j.referenceId+'.mask'))))delete j.referenceId;
   if(j.group&&savedRefs.has(j.group))groupReferences.set(j.group,j.group);
   if(j.group&&j.referenceId)groupReferences.set(j.group,j.referenceId);
   if(j.mode==='series'&&!j.customPrompt&&j.notes===undefined){
     j.notes=j.prompt.match(/整组补充要求：([\s\S]*?)(?=\n(?:其他图片分别负责|本张是第))/)?.[1]??'';
   }
   if(j.status==='pending'){
     // 仅恢复已完整落盘的结果，不自动重发可能已计费的请求。
     const ext=extensions.find(ext=>names.has(j.id+'.'+ext));
     let restored=false;
     if(ext)try{restored=imageType(await readFile('data/'+j.id+'.'+ext))===ext}catch{}
     if(restored){
       j.ext=ext;j.status='done';delete j.message;
       if(!j.group)delete j.referenceId;
     }else{
       j.status='error';
       j.message='上次服务中断，请确认接口计费记录后再生成。';
     }
     try{await save(j)}catch{recordIssue(file)}
   }
   if(j.status==='done'&&(!j.ext||!names.has(j.id+'.'+j.ext))){
     j.status='missing';
     j.message='找不到本机图片，请检查文件是否已移动。';
     recordIssue(file);
   }
   jobs.set(j.id,j);
 }
 // 存在无法读取的记录时，无法判断素材归属，暂不清理。
 if(!storageWarnings)for(const name of savedRefs){
   if(/^[0-9a-f-]{36}(?:\.mask)?$/.test(name))await releaseReference(name.slice(0,36));
   if(name.endsWith('.copy')&&jobs.get(name.slice(0,-5))?.status==='done')await clearCopy(jobs.get(name.slice(0,-5)));
 }
}
let models=[],loading;
async function connect(){
  if(!loading)loading=getModels().then(ids=>{models=ids}).finally(()=>{loading=null});
  return loading;
}

function friendly(e){
 if(e.name==='TimeoutError')return '接口响应超时，请先核对生成记录，避免重复扣费。';
 if(e.code==='ENOSPC')return '磁盘空间不足，无法保存图片或记录';
 if(e.code==='ENOENT')return '本机文件不存在，请刷新后检查原图和记录';
 if(e.message==='fetch failed')return '无法连接图片服务，请检查网络。';
 return clean(e.message);
}
async function drain(){
 if(active>=2||!queue.length)return;
 active++;
 const {j,image,mask}=queue.shift();
 const finished={...j};
 try{
   const buf=await generate(j,image,mask);
   const output=j.inputKind==='current'?await region('merge',copyPath(j),j.box,buf):buf;
   finished.ext=imageType(output);
   const target=pathOf(finished);
   try{
     await writeFile(target+'.part',output);
     await rename(target+'.part',target);
   }catch(e){
     await unlink(target+'.part').catch(()=>{});
     throw e;
   }
   finished.status='done';
   // 单图只在未成功时保留输入。同一批次的其他失败图片仍可使用这份原图和蒙版。
   if(!j.group)delete finished.referenceId;
 }catch(e){
   finished.status='error'; finished.message=friendly(e);
 }
 let saved=true;
 try{await save(finished)}catch{saved=false;recordIssue(j.id)}
 jobs.set(j.id,finished);
 if(saved&&finished.status==='done'){
   await clearCopy(finished);
   if(!j.group)await releaseReference(j.referenceId);
 }

 active--;
 drain();
}
const invalid=message=>{throw Object.assign(Error(message),{status:400})};
function decode(src){
 if(typeof src!=='string'||!/^data:image\/(png|jpeg|webp);base64,/.test(src))invalid('请上传有效图片');
 const data=Buffer.from(src.slice(src.indexOf(',')+1),'base64');
 if(!data.length||data.length>20*1024*1024)invalid('每张图片不能超过 20 MB');
 try{imageType(data)}catch(e){invalid(e.message)}
 return data;
}
async function readBody(req,limit=57*1024*1024){
 const chunks=[];
 let total=0;
 for await(const chunk of req){
    total+=chunk.length;
    if(total>limit)invalid('上传内容过大');
    chunks.push(chunk);
 }
 let result;
 try{result=JSON.parse(Buffer.concat(chunks).toString())}catch{invalid('请求格式有误')}
 if(!result||typeof result!=='object'||Array.isArray(result))invalid('请求格式有误');
 return result;
}
let reserved=0;
const submitting=new Map();
async function submit(req){
 const input=await readBody(req);
 const {requestId}=input;
 if(requestId===undefined)return enqueue(input);
 if(typeof requestId!=='string'||!uuid.test(requestId))invalid('无效的提交编号');
 // 同一次提交的并发请求共用一个结果。网络中断后重查也不会再排队。
 if(submitting.has(requestId))return submitting.get(requestId);
 const prior=[...jobs.values()].filter(j=>j.requestId===requestId);
 if(prior.length)return prior;
 const promise=enqueue(input);
 submitting.set(requestId,promise);
 try{return await promise}finally{submitting.delete(requestId)}
}
async function enqueue(input){
 const {mode,prompt,model,quality,count,source,mask}=input;
 const series=mode==='series';
 const size=series&&input.size===undefined?defaultSize:input.size;
 if(!series&&(typeof prompt!=='string'||!prompt.trim()||prompt.length>15000))invalid('请输入 1 至 15000 个字符');
 if(!['text','edit','mask','series'].includes(mode)||typeof size!=='string'||(size!=='auto'&&!Object.hasOwn(formats,size))||
 !['low','medium','high','auto'].includes(quality)||(!series&&![1,2,3,4].includes(count)))invalid('输出参数不正确');
 const plan=series?batchPlan(input):Array.from({length:count},()=>({prompt:prompt.trim()}));
 if(!count)return [];
 if(!models.length)await connect();
 if(!models.includes(model))invalid('模型不可用，请刷新后重试');
 if(active+queue.length+reserved+count>24)invalid('当前任务较多，请稍后再试');
 const image=mode==='text'?null:decode(source);
 const stencil=mode==='mask'?decode(mask):null;
 if(stencil&&imageType(stencil)!=='png')invalid('蒙版必须为 PNG 图片');
 const created=Date.now();
 const result=plan.map((row,i)=>({id:randomUUID(),requestId:input.requestId,mode,model,size,quality,created:created+(series?0:i),status:'pending',...row}));
 // 整组通过校验并写入本地后才允许开始计费。组内共享同一份照片。
 reserved+=count;
 try{
   if(image){
     const referenceId=result[0].group??randomUUID();
     for(const j of result)j.referenceId=referenceId;
     await saveReference(referenceId,image,stencil);
   }
   for(const j of result)await save(j);
   for(const j of result){
     jobs.set(j.id,j);
     queue.push({j,image,mask:stencil});
   }
 }catch(e){
   await Promise.allSettled(result.map(j=>unlink('data/'+j.id+'.json')));
   await releaseReference(result[0].referenceId);
   throw e;
 }finally{reserved-=count}
 drain();
 drain();
 return result;
}
async function queueFrame(req,id,regenerate){
 const body=await readBody(req);
 if(!models.length)await connect();
 const original=jobs.get(id);
 if(!original)invalid('未找到生成记录');
 if(regenerate&&(!original.group||original.mode!=='series'))invalid('请选择套图中的一张图片');
 const {group,index,model,size,quality}=original;
 const lock=group??id;
 if(queueLocks.has(lock))invalid('正在保存任务，请稍后再试');
 const siblings=group?[...jobs.values()].filter(j=>j.group===group):[original];
 const versions=siblings.filter(j=>j.index===index).sort((a,b)=>(b.version??1)-(a.version??1));
 if(versions.some(j=>j.status==='pending'))invalid('这张图正在生成，请勿重复提交');
 if(!models.includes(model))invalid('原模型暂时不可用，请稍后重试');
 if(active+queue.length+reserved>=24)invalid('当前任务较多，请稍后再试');
 let pending;
 if(regenerate){
   if(original.status!=='done')invalid('只能为生成成功的套图创建新版本');
   if(body.latestId!==versions[0].id)invalid('这张图已有新版本，请刷新后查看');
   const themes=new Map();
   for(const j of siblings){
     if(j.index===index||j.status!=='done')continue;
     if(!themes.has(j.index)||(j.version??1)>(themes.get(j.index).version??1))themes.set(j.index,j);
   }
   const inputKind=body.inputKind??'original';
   if(!['original','current'].includes(inputKind))invalid('请选择原参考图或当前成图');
   const row=inputKind==='current'?copyPlan(original,body):revisionPlan(original,body,[...themes.values()].map(j=>j.theme));
   pending={...row,id:randomUUID(),baseId:id,version:(versions[0].version??1)+1,
     created:original.created,versionCreated:Date.now(),mode:'series',model,size:row.size??size,quality,status:'pending'};
 }else{
   if(original.status!=='error')invalid('只能重试生成失败的图片');
   if(body.attempt!==(original.attempt??0))invalid('这张图的状态已更新，请刷新后查看');
   pending={...original,attempt:body.attempt+1,status:'pending'};
   delete pending.message;
 }
 // 只在保存任务时占用锁，生成期间其他图号仍可独立提交。
 queueLocks.add(lock);
 reserved++;
 let addedRef;
 try{
   let image,mask=null;
   const ref=referenceFor(original);
   if(pending.inputKind==='current'){
     if(regenerate)await copyFile(pathOf(original),copyPath(pending));
     image=await readFile(copyPath(pending));
     imageType(image);
     mask=await region('mask',copyPath(pending),pending.box);
     if(ref)pending.referenceId=ref;
   }else if(original.mode==='text'){
     image=null;
   }else if(ref){
     try{
       image=await readFile(refPath(ref));
       if(original.mode==='mask')mask=await readFile(stencilPath(ref));
     }
     catch(e){
       if(e.code!=='ENOENT')throw e;
       groupReferences.delete(group);
       for(const j of siblings)delete j.referenceId;
       invalid('原图或选区已丢失，请补选后重试');
     }
     imageType(image);
     pending.referenceId=ref;
   }else{
     if(!body.source)invalid('旧任务需要补选原参考图');
     image=decode(body.source);
     if(original.mode==='mask'){
       if(!body.mask)invalid('请涂抹需要重绘的区域');
       mask=decode(body.mask);
       if(imageType(mask)!=='png')invalid('蒙版必须为 PNG 图片');
     }
     if(group&&!/^[0-9a-f-]{36}$/.test(group))invalid('套图编号有误');
     addedRef=group??randomUUID();
     await saveReference(addedRef,image,mask);
     pending.referenceId=addedRef;
   }
   await save(pending);
   if(addedRef&&group)groupReferences.set(group,addedRef);
   jobs.set(pending.id,pending);
   queue.push({j:pending,image,mask});
 }catch(e){
   if(regenerate)await clearCopy(pending);
   if(addedRef)await releaseReference(addedRef);
   throw e;
 }finally{reserved--;queueLocks.delete(lock)}
 drain();
 return pending;
}
let ready;
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
 const send=(data,status=200,mime='application/json; charset=utf-8')=>{
   res.writeHead(status,{'Content-Type':mime}); res.end(Buffer.isBuffer(data)?data:JSON.stringify(data));
 };
 try{
   const url=req.url;
   if((req.headers['sec-fetch-site']==='cross-site'&&url!=='/')||req.headers.host!==host ||(req.headers.origin&&req.headers.origin!=='http://'+host)||
     (req.method!=='GET'&&req.headers['x-studio']!=='1'))return send({error:'仅限本机工作台使用'},403);
   await ready;
   if(req.method==='GET'){
     if(Object.hasOwn(files,url)){
       const [file,mime]=files[url];
       return send(await readFile('public/'+file),200,mime+'; charset=utf-8');
     }
     if(url==='/api/models'||url==='/api/models?refresh=1'){
       if(!models.length||url.endsWith('?refresh=1'))await connect();
       return send(models);
     }
     if(url==='/api/jobs'){
       res.setHeader('X-Storage-Warnings',String(storageWarnings));
       return send([...jobs.values()].sort((a,b)=>b.created-a.created)
         .map(j=>j.group?{...j,referenceId:referenceFor(j)}:j));
     }
     const detect=url.match(new RegExp('^/api/jobs/([0-9a-f-]{36})/lettering$'));
     if(detect){
       const j=jobs.get(detect[1]);
       if(j?.mode!=='series'||j.status!=='done')invalid('请选择成功的套图成图');
       return send(await region('detect',pathOf(j)));
     }
     if(url.startsWith('/reference/')){
       const job=jobs.get(url.slice(11));
       const ref=job&&referenceFor(job);
       if(ref){
         const data=await readFile(refPath(ref));
         return send(data,200,'image/'+imageType(data));
       }
     }
     if(url.startsWith('/image/')){
       const j=jobs.get(url.slice(7));
       if(j?.status==='done'){
         res.setHeader('Cache-Control','private, max-age=86400, immutable');
         return send(await readFile(pathOf(j)),200,'image/'+j.ext);
       }
     }
   }
   if(req.method==='POST'&&url==='/api/jobs')return send(await submit(req),202);
   const retry=url.match(/^\/api\/jobs\/([0-9a-f-]{36})\/(retry|regenerate)$/);
   if(req.method==='POST'&&retry)return send(await queueFrame(req,retry[1],retry[2]==='regenerate'),202);
   if(req.method==='DELETE'&&url.startsWith('/api/jobs/')){
     const j=jobs.get(url.slice(10));
     if(!j||j.status==='pending'||queueLocks.has(j.group??j.id))invalid('无法删除该记录');
     const ref=referenceFor(j);
     const lock=j.group??j.id;
     queueLocks.add(lock);
     const record='data/'+j.id+'.json';
     try{
       // 先确认记录可移动，再处理图片，避免一半删除后又显示成成功。
       await rename(record,record+'.deleting');
       try{
         if(j.ext)await unlink(pathOf(j)).catch(e=>{if(e.code!=='ENOENT')throw e});
       }catch(e){await rename(record+'.deleting',record);throw e}
       jobs.delete(j.id);
       await unlink(record+'.deleting').catch(()=>recordIssue(record));
     }finally{queueLocks.delete(lock)}
     await releaseReference(ref);
     await clearCopy(j);
     return send({ok:true});
   }
   send({error:'未找到内容'},404);
 }catch(e){send({error:friendly(e)},e.status||500)}
});
// 先成功绑定端口再扫描记录，避免另一个实例启动时误改正在运行的任务。
server.once('listening',()=>{
 ready=initialize();
 ready.then(()=>connect().catch(()=>{}),()=>{console.error('无法打开本机历史记录目录');server.close();process.exitCode=1});
});
server.once('error',e=>{
 console.error(e.code==='EADDRINUSE'?'端口已占用，请检查是否已经打开绘图工作台':'本机绘图服务启动失败');
 process.exitCode=1;
});
server.listen(port,'127.0.0.1',()=>console.log('山海拾味记 · AI 绘图已启动 http://'+host));
