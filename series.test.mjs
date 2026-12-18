import test from 'node:test';
import assert from 'node:assert/strict';
import {batchPlan,revisionPlan} from './batch.mjs';
import {buildFrames,formats,syncPrompt} from './public/prompts.mjs';
import {shots,positions,catalogs,resolveCategory,shotOrder,frameSelection} from './public/series.mjs';
import {zip} from './public/zip.mjs';
import {spawnSync} from 'node:child_process';
const sample=count=>({product:'鲜鸡蛋',notes:'保留印章',count});
test('0 到 15 张按顺序生成同一组独立画面',()=>{
 for(let n=0;n<=15;n++){
  const list=batchPlan(sample(n));
  assert.equal(list.length,n);
  assert.equal(new Set(list.map(j=>j.prompt)).size,n);
  for(const [i,j] of list.entries()){
    assert.equal(j.group,list[0].group);
    assert.equal(j.index,i);
    assert.equal(j.theme,catalogs.egg[i][0]);
    assert.ok(j.prompt.includes('保留印章')&&j.prompt.includes('直接在图中写出')&&j.prompt.includes('下方三分之一'));
  }
 }
});
test('不同品类和分镜共享摄影与标题规范，保留各自商品和方位',()=>{
 const products=['涌泉蜜桔','翠玉萝卜','牛眼肉','鲜鸡蛋'];
 const rules=new Set();
 for(const product of products){
  for(const position of Object.keys(positions)){
   for(const {prompt} of batchPlan({count:15,product,position})){
    assert.ok(prompt.includes(product)&&prompt.split('【02')[0].includes(positions[position]));
    assert.match(prompt,/高端农产品/);
    assert.match(prompt,/华文楷体.*加粗.*白色/);
    assert.ok(!prompt.includes('自由决定实际字形'));
    rules.add(prompt.split('【05 摄影与排版】')[1].split('【06')[0]);
   }
  }
 }
 assert.equal(rules.size,1);
});
test('拒绝越界张数、无效位置以及过长输入',()=>{
 for(const n of [-1,1.5,16,100])assert.throws(()=>batchPlan(sample(n)));
 assert.throws(()=>batchPlan({...sample(1),position:'right'}));
 assert.throws(()=>batchPlan({...sample(1),notes:'字'.repeat(501)}));
});
test('模型直接绘制标题，三种方位互斥，商品信息可以留空',()=>{
 for(const position of Object.keys(positions)){
   const [j]=batchPlan({count:1,position});
   assert.ok(j.prompt.includes(positions[position]));
   assert.equal(Object.values(positions).filter(p=>j.prompt.includes(p)).length,1);
   assert.ok(j.prompt.includes('识别主要商品'));
 }
});
test('中文文件名整组打包，校验 ZIP 内容',async()=>{
 const files=shots.map(([title],index)=>({name:index+'-'+title+'.png',blob:new Blob([title])}));
 const data=await zip(files);
 const result=spawnSync('/usr/bin/python3',['-c','import zipfile,io,sys; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert len(z.namelist())==15 and z.read(z.namelist()[0]).decode()=="商品主图" and z.testzip() is None'],{input:Buffer.from(await data.arrayBuffer())});
 assert.equal(result.status,0,result.stderr.toString());
});
test('七套方案各有 15 种默认形态，前六张随品类变化',()=>{
 for(const [category,list] of Object.entries(catalogs)){
   const jobs=batchPlan({category,count:15});
   assert.deepEqual(jobs.map(j=>j.theme),list.map(r=>r[0]));
   assert.equal(new Set(jobs.map(j=>j.theme)).size,15);
 }
 for(const [name,expected] of [['鲜橙','fruit'],['黄金白菜','vegetable'],['五花肉','meat'],['鲜虾酱','sauce'],['大黄鱼','seafood'],['鸡蛋','egg']]){
   assert.equal(resolveCategory('auto',name),expected);
 }
 assert.deepEqual(batchPlan({product:'鲜橙',count:3}).map(j=>j.theme),['整果主图','剖面特写','自然挂果']);
 assert.equal(resolveCategory('sauce','鸡蛋'),'sauce');
});
test('按图号传文案，换镜头不串字，未填写才自动生成',()=>{
 const frames=[{title:'鲜橙',description:'薄皮 | 汁润'},{title:'橙香四溢',description:'轻轻剥开，一瓣一瓣分享。',shot:4},{},{},{}];
 const jobs=batchPlan({product:'赣南橙',count:5,frames});
 assert.deepEqual(jobs.map(j=>j.shot),[0,4,2,3,1]);
 assert.equal(jobs[1].theme,'剥开一刻');
 assert.equal(jobs[1].title,frames[1].title);
 assert.ok(jobs[0].prompt.includes(frames[0].description));
 assert.ok(!jobs[0].prompt.includes(frames[1].title));
 assert.ok(jobs[1].prompt.includes(frames[1].description));
 assert.ok(!jobs[1].prompt.includes('自拟'));
 assert.ok(jobs[2].prompt.includes('产品介绍｜自拟'));
 assert.deepEqual(shotOrder([{shot:2},{shot:2},{}]),[2,2,0]);
});
test('提交前拦截图数不一致、越界形态和无效文案',()=>{
 for(const frames of [[],[null],[{shot:15}],[{description:9}],[{title:'果'.repeat(33)}],[{description:'果'.repeat(121)}]]){
   assert.throws(()=>batchPlan({count:1,frames}));
 }
 assert.throws(()=>batchPlan({count:1,category:'unknown'}));
});
test('删掉第二张，保留 01 和 03 的主题、文案、编号',()=>{
 const group=frameSelection();
 group.resize(3);
 group.remove(1);
 const frames=group.selected.map(index=>({index,title:['丹东草莓','果肉','自然生长'][index]}));
 const jobs=batchPlan({product:'丹东草莓',count:frames.length,frames});
 assert.deepEqual(jobs.map(j=>[j.index,j.theme,j.title]),[[0,'整果主图','丹东草莓'],[2,'自然挂果','自然生长']]);
 assert.ok(jobs[1].prompt.includes('第 3 张')&&!jobs[1].prompt.includes('剖面特写'));
 assert.equal(group.undo(),1);
 assert.deepEqual(group.selected,[0,1,2]);
});
test('15 张连续移除到零，恢复与滑杆都能复原',()=>{
 const group=frameSelection();
 group.resize(15);
 for(let i=0;i<13;i++)group.remove(1);
 assert.deepEqual(group.selected,[0,14]);
 const frames=group.selected.map(index=>({index}));
 assert.deepEqual(batchPlan({count:2,frames}).map(j=>j.index),[0,14]);
 group.remove(0);
 group.remove(0);
 assert.deepEqual(group.selected,[]);
 group.undo();
 assert.deepEqual(group.selected,[14]);
 group.resize(15);
 assert.deepEqual(group.selected,Array.from({length:15},(_,i)=>i));
 assert.equal(group.removed.length,0);
});
test('不能提交重复图号或越界图号',()=>{
 for(const ids of [[1,1],[1,0],[-1,2],[0,15]])assert.throws(()=>batchPlan({count:2,frames:ids.map(index=>({index}))}));
});
test('逐张预览与实际自动提示词完全一致，修改仅作用于指定图号的本次请求',()=>{
 const input={count:3,product:'丹东草莓',category:'fruit',position:'upper',notes:'用自然光',
   frames:[{index:0,shot:0,title:'丹东草莓',description:'一口鲜甜'},{index:5,shot:5,title:'上桌品尝',description:'切块分享'},{index:14,shot:14,title:'',description:''}]};
 const expected=buildFrames(input).map(row=>row.prompt);
 assert.deepEqual(batchPlan(input).map(row=>row.prompt),expected);
 const promptOverride='木桌边的草莓果盘。\n只拍果肉，去掉所有文字。';
 const once=structuredClone(input);
 once.frames[1].promptOverride=promptOverride;
 const plan=batchPlan(once);
 assert.deepEqual(plan.map(j=>j.prompt),[expected[0],promptOverride,expected[2]]);
 assert.equal(plan[1].index,5);
 assert.equal(plan[1].customPrompt,true);
 assert.deepEqual(batchPlan(input).map(j=>j.prompt),expected);
 assert.equal(revisionPlan(plan[1],{},[plan[0].theme,plan[2].theme]).prompt,expected[1]);
});
test('无效的单次提示词不会静默改用默认提示词',()=>{
 for(const promptOverride of ['', ' \n ', null,42,'字'.repeat(15001)]){
   assert.throws(()=>batchPlan({count:1,frames:[{index:5,promptOverride}]}),/第 6 张/);
 }
});
test('每种比例都与模型请求的宽高一致，重做和重试沿用原图比例',()=>{
 for(const [size,ratio] of Object.entries(formats)){
   const [w,h]=size.split('x').map(Number),[a,b]=ratio.split(':').map(Number);
   assert.equal(w*b,h*a);
   const [job]=batchPlan({...sample(1),size});
   assert.equal(job.size,size);
   assert.ok(job.prompt.includes('画幅比例｜'+ratio));
   assert.equal(job.prompt.match(/^【\d\d /gm).length,6);
   assert.equal(job.prompt.includes('1:1'),ratio==='1:1');
   const revised=revisionPlan(job,{title:'新标题'},[]);
   assert.equal(revised.size,size);
   assert.ok(revised.prompt.includes('画幅比例｜'+ratio));
 }
 assert.throws(()=>batchPlan({...sample(1),size:'999x888'}));
});
test('编辑过提示词后再调比例、位置、文案和镜头，仅同步变化的字段',()=>{
 const base={count:1,product:'丹东草莓',frames:[{index:5,title:'原标题',shot:1}]};
 const [initial]=batchPlan(base);
 const manual=initial.prompt.replace('精品食材画册。','保留这句手写要求。')+'\n只给第六张的补充。';
 const [next]=batchPlan({...base,size:'864x1536',quality:'high',position:'upper',frames:[{index:5,title:'新标题',shot:3}]});
 const synced=syncPrompt(manual,initial.prompt,next.prompt);
 assert.equal(synced,next.prompt.replace('精品食材画册。','保留这句手写要求。')+'\n只给第六张的补充。');
 assert.ok(!synced.includes('1:1')&&!synced.includes('下方三分之一')&&!synced.includes('原标题'));
 const raw=syncPrompt('我的独立要求',initial.prompt,next.prompt);
 assert.ok(raw.includes('9:16')&&raw.includes('上方 1/3')&&raw.includes('我的独立要求'));
 assert.equal(syncPrompt('  ',initial.prompt,next.prompt),'  ');
});
test('容易误分的蔬菜、坚果、鸡肉和水果按商品名识别',()=>{
 for(const [name,kind] of [['贝贝南瓜','vegetable'],['纸皮核桃','auto'],['鲜鸡胸','meat'],['蜜橙果肉','fruit'],['鲜虾酱','sauce'],['扇贝','seafood']]){
   assert.equal(resolveCategory('auto',name),kind);
 }
});
test('逐张移除、撤销、滑杆反复变化，图号和张数始终有效',()=>{
 let seed=13;
 const random=limit=>{seed=seed*16807%2147483647;return seed%limit};
 const g=frameSelection();
 for(let i=0;i<5000;i++){
   const action=random(3);
   if(action===0&&g.selected.length)g.remove(random(g.selected.length));
   else if(action===1&&g.removed.length)g.undo();
   else g.resize(random(16));
   assert.ok(g.selected.every((n,i)=>n>=0&&n<15&&(i===0||g.selected[i-1]<n)));
   const ids=g.selected.concat(g.removed);
   assert.equal(new Set(ids).size,ids.length);
 }
});
