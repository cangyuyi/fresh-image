import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,copyFile,mkdir,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {versionSlots} from './public/series.mjs';

// 在临时目录运行同一份服务端，不复制密钥。只模拟模型调用，保留真实队列和磁盘读写。
test('套图单张重试、并发保护、旧记录补图和参考图清理',{timeout:15000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-retry-'));
 const path=name=>join(dir,name);
 let child,base;
 async function stop(){
  if(!child||child.exitCode!==null||child.signalCode)return;
  child.kill();
  await once(child,'exit');
 }
 t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true})});
 await mkdir(path('public'));
 await mkdir(path('data'));
 for(const f of ['batch.mjs','public/series.mjs','public/prompts.mjs'])await copyFile(new URL(f,import.meta.url),path(f));
 const server=(await readFile(new URL('./server.mjs',import.meta.url),'utf8'))
  .replace('const port=4786;', 'const port=0;')
  .replace('const host=', 'let host=')
  .replace(/server\.listen\(port,[^\n]+/, "server.listen(port,'127.0.0.1',()=>{host='127.0.0.1:'+server.address().port;console.log(host)});");
 await writeFile(path('server.mjs'),server);
 await writeFile(path('copy-region.mjs'),`
 import {readFile} from 'node:fs/promises';
 export async function region(action,path,box,input){
   if(action==='mask')return Buffer.from('mask');
   return Buffer.from('merged:'+await readFile(path,'utf8')+':'+input.toString());
 }`);
 await writeFile(path('api.mjs'),`
 import {appendFile} from 'node:fs/promises';
 export const getModels=async()=>['mock'];
 export const imageType=()=> 'png';
 export const clean=String;
 export async function generate(j,image,mask){
   const {id,group,index,model,prompt,quality,size}=j;
   if(j.inputKind==='current'&&mask?.toString()!=='mask')throw Error('缺少选区');
   await appendFile('calls',JSON.stringify({id,group,index,model,prompt,quality,size,image:image?.toString(),mask:mask?.toString()})+'\\n');
   if(!group&&!j.attempt)throw Error('模拟单张失败');
   if(index===1&&!j.attempt&&!j.version)throw Error('模拟接口失败');
   if(j.title==='模拟失败'&&!j.attempt)throw Error('新版失败');
   if(j.product==='旧任务'&&j.attempt===1)throw Error('模拟再次失败');
   return Buffer.from('output-'+id);
 }`);
 const legacy={mode:'series',group:randomUUID(),id:randomUUID(),status:'error',index:0,product:'旧任务',model:'mock',prompt:'原始提示词',size:'1024x1024',quality:'high',created:1};
 await writeFile(path('data/'+legacy.id+'.json'),JSON.stringify(legacy));
 async function start(){
  child=spawn(process.execPath,['server.mjs'],{cwd:dir,stdio:['ignore','pipe','inherit']});
  base='http://'+(await once(child.stdout,'data'))[0].toString().trim()+'/api/';
 }
 const request=(suffix,body,method=body?'POST':'GET')=>fetch(base+suffix,{method,headers:{'X-Studio':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
 const jobs=async()=> (await request('jobs')).json();
 const retry=(j,extra={})=>request('jobs/'+j.id+'/retry',{attempt:j.attempt??0,...extra});
 const regenerate=(j,extra={})=>request('jobs/'+j.id+'/regenerate',{latestId:j.id,...extra});
 const source='data:image/png;base64,'+Buffer.from('original').toString('base64');
 const payload={mode:'series',product:'鲜橙',model:'mock',quality:'high',size:'864x1152',source,count:3,notes:'原始用光要求'};
 async function settled(){
  for(let n=0;n<100;n++){
   const all=await jobs();
   if(all.every(j=>j.status!=='pending'))return all;
   await delay(20);
  }
  assert.fail('队列超时');
 }
 const calls=async()=> (await readFile(path('calls'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
 await start();
 const promptOverride='只给这张使用的自定义提示词';
 assert.equal((await request('jobs',{...payload,frames:[{},{promptOverride},{}]})).status,202);
 const group=(await settled()).filter(j=>j.id!==legacy.id);
 const failed=group.find(j=>j.status==='error');
 assert.equal(failed.index,1);
 assert.equal(group.filter(j=>j.status==='done').length,2);
 assert.equal((await readdir(path('data/refs'))).length,1);
 await stop();await start();
 const results=await Promise.all([retry(failed,{prompt:'不应替换',source:'无效替换'}),retry(failed)]);
 assert.deepEqual(results.map(r=>r.status).sort(),[202,400]);
 const after=await settled();
 assert.equal(after.length,4);
 assert.equal(after.find(j=>j.id===failed.id).status,'done');
 for(const j of group.filter(j=>j.id!==failed.id))assert.deepEqual(after.find(a=>a.id===j.id),j);
 assert.equal((await retry(failed)).status,400);
 const log=await calls();
 assert.equal(log.length,4);
 assert.ok(log.every(call=>call.size==='864x1152'));
 assert.ok(log.filter(call=>call.id!==failed.id).every(call=>call.prompt.includes('3:4 竖版')));
 assert.equal(log.filter(call=>call.prompt===promptOverride).length,2);
 assert.equal(failed.prompt,promptOverride);
 assert.ok(log.filter(call=>call.id!==failed.id).every(call=>!call.prompt.includes(promptOverride)));
 assert.deepEqual(log.at(-1),log.find(r=>r.id===failed.id));
 assert.equal((await retry(legacy)).status,400);
 assert.equal((await retry(legacy,{source})).status,202);
 const again=(await settled()).find(j=>j.id===legacy.id);
 assert.equal(again.status,'error');
 assert.ok(again.referenceId);
 assert.equal((await retry(legacy,{source})).status,400);
 assert.equal((await retry(again)).status,202);
 await settled();
 assert.deepEqual((await calls()).slice(-2).map(c=>[c.prompt,c.image]),Array(2).fill(['原始提示词','original']));
 assert.equal((await request('jobs',payload)).status,202);
 const toDelete=(await settled()).find(j=>j.status==='error');
 assert.notEqual(toDelete.prompt,promptOverride);
 assert.equal((await request('jobs/'+toDelete.id,null,'DELETE')).status,200);
 // 成功后也必须保留原参考图，重启后再次生成不会引用上次的输出图片。
 await stop();await start();
 const baseJob=after.find(j=>j.id===failed.id);
 const originalFile=()=>readFile(path('data/'+baseJob.id+'.png'),'utf8');
 assert.equal(await originalFile(),'output-'+baseJob.id);
 const changed={size:'1536x864',shot:2,title:'枝头鲜橙',description:'一颗颗橙子挂在枝头。',source:'不应替换'};
 const before=(await calls()).length;
 const submitted=await Promise.all([regenerate(baseJob,changed),regenerate(baseJob,changed)]);
 assert.deepEqual(submitted.map(r=>r.status).sort(),[202,400]);
 const readGroup=async()=>(await settled()).filter(j=>j.group===baseJob.group);
 const all=await readGroup();
 assert.equal(all.length,4);
 const v2=all.find(j=>j.version===2);
 assert.equal(v2.status,'done');
 assert.equal(v2.theme,'自然挂果');
 assert.equal(v2.size,'1536x864');
 assert.ok(v2.prompt.includes('16:9 横版')&&!v2.prompt.includes('3:4 竖版'));
 assert.equal(v2.index,baseJob.index);
 assert.notEqual(v2.id,baseJob.id);
 assert.ok(v2.prompt.includes(changed.title)&&v2.prompt.includes(changed.description)&&v2.prompt.includes(payload.notes));
 for(const j of after.filter(j=>j.group===baseJob.group))assert.deepEqual(all.find(a=>a.id===j.id),j);
 assert.equal(await originalFile(),'output-'+baseJob.id);
 assert.equal((await calls()).length,before+1);
 assert.equal((await calls()).at(-1).image,'original');
 assert.equal((await regenerate(baseJob,changed)).status,400);
 assert.equal((await regenerate(v2,{title:'模拟失败'})).status,202);
 const slots=versionSlots(await readGroup());
 assert.equal(slots.length,3);
 assert.equal(slots[1].newest.status,'error');
 assert.equal(slots[1].available.id,v2.id);
 assert.equal(versionSlots(await readGroup(),()=>baseJob.id)[1].available.id,baseJob.id);
 assert.equal((await retry(slots[1].newest)).status,202);
 assert.equal(versionSlots(await readGroup())[1].available.version,3);
 // 旧任务手动补图一次后，可跨重启沿用，且仅全组删除后清理。
 const old={...legacy,id:randomUUID(),group:randomUUID(),status:'done',theme:'旧主图',scene:'旧画面',ext:'png'};
 await stop();
 await writeFile(path('data/'+old.id+'.json'),JSON.stringify(old));
 await writeFile(path('data/'+old.id+'.png'),'old-output');
 await start();
 assert.equal((await regenerate(old)).status,400);
 const copy={inputKind:'current',box:{x:.08,y:.71,w:.84,h:.16},changes:{title:'只改标题'}};
 assert.equal((await regenerate(old,{...copy,changes:{}})).status,400);
 assert.equal((await regenerate(old,{...copy,box:{x:1,y:0,w:1,h:1}})).status,400);
 assert.equal((await regenerate(old,copy)).status,202);
 const edited=(await settled()).find(j=>j.baseId===old.id);
 assert.equal(edited.status,'done');
 assert.equal((await calls()).at(-1).image,'old-output');
 assert.ok(edited.prompt.includes('只改标题')&&!edited.prompt.includes('重新构思'));
 assert.ok((await readFile(path('data/'+edited.id+'.png'),'utf8')).startsWith('merged:old-output:'));
 assert.equal((await request('jobs/'+edited.id,null,'DELETE')).status,200);
 assert.equal((await regenerate(old,{source,title:'新标题'})).status,202);
 const oldV2=(await settled()).find(j=>j.baseId===old.id);
 assert.ok(oldV2.prompt.includes('新标题')&&oldV2.prompt.includes('旧画面'));
 await stop();await start();
 assert.equal((await regenerate(oldV2)).status,202);
 await settled();
 assert.equal((await calls()).at(-1).image,'original');
 assert.equal((await calls()).at(-1).prompt,oldV2.prompt);
 const v3=versionSlots(await readGroup())[1].newest;
 assert.equal((await regenerate(baseJob,{...copy,latestId:v3.id,changes:{title:'模拟失败'}})).status,202);
 const failedCopy=versionSlots(await readGroup())[1].newest;
 assert.equal(failedCopy.status,'error');
 assert.equal(failedCopy.size,baseJob.size);
 assert.equal((await calls()).at(-1).image,'output-'+baseJob.id);
 await stop();await start();
 assert.equal((await retry(failedCopy)).status,202);
 const doneCopy=versionSlots(await readGroup())[1].newest;
 assert.equal(doneCopy.status,'done');
 assert.equal((await calls()).at(-1).image,'output-'+baseJob.id);
 assert.equal((await regenerate(doneCopy,{inputKind:'original'})).status,202);
 await settled();
 assert.equal((await calls()).at(-1).image,'original');
 assert.ok((await calls()).at(-1).prompt.includes('重新构思'));
 for(const j of await jobs())assert.equal((await request('jobs/'+j.id,null,'DELETE')).status,200);
 assert.deepEqual(await readdir(path('data/refs')),[]);
 const mask='data:image/png;base64,'+Buffer.from('original-mask').toString('base64');
 const standalone={model:'mock',size:'auto',quality:'medium',prompt:'不要有字'};
 const oldMask={...standalone,mode:'mask',id:randomUUID(),status:'error',created:2};
 await stop();
 await writeFile(path('data/'+oldMask.id+'.json'),JSON.stringify(oldMask));
 await start();
 await t.test('旧局部重绘需补选原图和涂抹区域，确认后仅生成一张',async()=>{
   const count=(await calls()).length;
   assert.equal((await retry(oldMask)).status,400);
   assert.equal((await retry(oldMask,{source})).status,400);
   assert.equal((await calls()).length,count);
   assert.equal((await retry(oldMask,{source,mask})).status,202);
   assert.equal((await settled())[0].status,'done');
   const log=await calls();
   assert.equal(log.length,count+1);
   assert.equal(log.at(-1).mask,'original-mask');
   assert.equal(log.at(-1).image,'original');
   assert.equal(log.at(-1).prompt,oldMask.prompt);
 });
 for(const mode of ['mask','edit','text']){
   await t.test(mode+' 失败后跨重启原位重试，不改变其他任务或重复计费',async()=>{
     const res=await request('jobs',{...standalone,mode,source,mask,count:2});
     assert.equal(res.status,202);
     const [a,b]=await res.json();
     const failed=await settled();
     assert.equal(failed.filter(j=>j.status==='error').length,2);
     await stop();await start();
     const count=(await calls()).length;
     const both=await Promise.all([retry(a,{source:'不可替换',mask:'不可替换'}),retry(a)]);
     assert.deepEqual(both.map(r=>r.status).sort(),[202,400]);
     const done=await settled();
     assert.equal(done.length,failed.length);
     assert.equal(done.find(j=>j.id===a.id).status,'done');
     assert.deepEqual(done.find(j=>j.id===b.id),failed.find(j=>j.id===b.id));
     const log=await calls();
     assert.equal(log.length,count+1);
     assert.deepEqual(log.at(-1),log.find(r=>r.id===a.id));
     assert.equal(log.at(-1).mask,mode==='mask'?'original-mask':undefined);
     assert.equal(log.at(-1).image,mode==='text'?undefined:'original');
     assert.equal((await readdir(path('data/refs'))).length,{mask:2,edit:1,text:0}[mode]);
     assert.equal((await request('jobs/'+b.id,null,'DELETE')).status,200);
     assert.deepEqual(await readdir(path('data/refs')),[]);
   });
 }
 await t.test('同一批次并发提交和重启后补查均只计一次，15 张不重复排队',async()=>{
   const requestId=randomUUID(),sample={...payload,requestId,count:15};
   const before=(await calls()).length;
   const results=await Promise.all([request('jobs',sample),request('jobs',sample)]);
   const lists=await Promise.all(results.map(r=>r.json()));
   assert.equal(lists[0].length,15);
   assert.deepEqual(lists[0].map(j=>j.id),lists[1].map(j=>j.id));
   await settled();await stop();await start();
   const replay=await (await request('jobs',sample)).json();
   assert.deepEqual(replay.map(j=>j.id).sort(),lists[0].map(j=>j.id).sort());
   assert.equal((await calls()).length,before+15);
 });
 await t.test('错误参数、跨站请求、不可公开的文件不触发模型',async()=>{
   const before=(await calls()).length;
   assert.equal((await request('jobs',{...payload,count:0})).status,202);
   for(const fail of [{count:16},{count:1,source:''},{requestId:'bad'},{count:1,mode:'unknown'}]){
     assert.equal((await request('jobs',{...payload,...fail})).status,400);
   }
   assert.equal((await fetch(base+'jobs',{method:'POST',body:'null',headers:{'X-Studio':'1'}})).status,400);
   assert.equal((await fetch(base+'jobs',{method:'POST',body:'{}'})).status,403);
   assert.equal((await fetch(base+'jobs',{headers:{Origin:'https://example.org'}})).status,403);
   for(const name of ['.env','api.mjs','data/'+legacy.id+'.json']){
     assert.equal((await fetch(new URL('/'+name,base))).status,404);
   }
   assert.equal((await calls()).length,before);
 });
 await t.test('重复启动未取得端口时不得更改在途记录',async()=>{
   const id=randomUUID();
   const file=path('data/'+id+'.json');
   const raw=JSON.stringify({...standalone,mode:'text',id,status:'pending',created:4});
   await writeFile(file,raw);
   await writeFile(path('second.mjs'),server.replace('const port=0;', 'const port='+new URL(base).port+';'));
   const duplicate=spawn(process.execPath,['second.mjs'],{cwd:dir,stdio:'ignore'});
   const [code]=await once(duplicate,'exit');
   assert.notEqual(code,0);
   assert.equal(await readFile(file,'utf8'),raw);
 });
 await t.test('损坏记录不阻止启动，中断任务不重复生成，已写出的图片能找回',async()=>{
   const before=(await calls()).length;
   await stop();
   const bad=randomUUID(),lost=randomUUID(),restored=randomUUID(),orphan=randomUUID();
   await writeFile(path('data/'+bad+'.json'),'{broken');
   await writeFile(path('data/refs/'+orphan),'keep');
   await writeFile(path('data/'+lost+'.json'),JSON.stringify({...standalone,id:lost,mode:'text',status:'done',ext:'png',created:4}));
   await writeFile(path('data/'+restored+'.json'),JSON.stringify({...standalone,id:restored,mode:'text',status:'pending',created:5}));
   await writeFile(path('data/'+restored+'.png'),'already-generated');
   await start();
   const reply=await request('jobs');
   assert.equal(reply.headers.get('x-storage-warnings'),'2');
   const rows=await reply.json();
   assert.equal(rows.find(j=>j.id===lost).status,'missing');
   assert.equal(rows.find(j=>j.id===restored).status,'done');
   assert.ok(rows.some(j=>j.status==='error'&&j.message.includes('中断')));
   assert.equal(await readFile(path('data/'+bad+'.json'),'utf8'),'{broken');
   assert.equal(await readFile(path('data/refs/'+orphan),'utf8'),'keep');
   assert.equal((await calls()).length,before);
 });
});
