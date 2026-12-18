import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,copyFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// 模拟供应商的响应，只使用隔离目录中的占位密钥。
test('模型接口兼容性与失败处理',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-api-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,'api.mjs');
 await copyFile(new URL('api.mjs',import.meta.url),file);
 await writeFile(join(dir,'.env'),'FRIMODEL_KEY=fake-local-test-key');
 const {generate,getModels,imageType}=await import(pathToFileURL(file));
 const calls=[],responses=[];
 t.mock.method(globalThis,'fetch',async(url,params)=>{
   calls.push({url:String(url),params});
   assert.ok(responses.length,'意外的网络调用');
   const res=responses.shift();
   if(res instanceof Error)throw res;
   return res;
 });
 const config={model:'mock',size:'864x1152',quality:'high',prompt:'草莓\n剖面特写'};
 const raw='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
 const png=Buffer.from(raw,'base64');
 const json=Response.json({data:[{b64_json:raw}]});
 await t.test('筛选图片模型并去除重复项',async()=>{
   responses.push(Response.json({data:[null,{id:'ordinary'},{id:'gpt-image-2.6'},{id:'gpt-image-2.6'},{id:'x',supported_endpoint_types:['image-generation']}]}));
   assert.deepEqual(await getModels(),['gpt-image-2.6','x']);
 });
 await t.test('文生图单次请求，保留提示词、比例与质量',async()=>{
   responses.push(json.clone());
   assert.deepEqual(await generate(config),png);
   assert.deepEqual(JSON.parse(calls.at(-1).params.body),{...config,n:1});
   assert.match(calls.at(-1).url,/images\/generations$/);
 });
 await t.test('局部重绘携带原图与透明蒙版，直接返回图片时正常识别',async()=>{
   responses.push(new Response(png,{headers:{'Content-Type':'image/png'}}));
   assert.deepEqual(await generate(config,png,png),png);
   const {url,params}=calls.at(-1);
   assert.match(url,/images\/edits$/);
   for(const field of ['image','mask'])assert.deepEqual(Buffer.from(await params.body.get(field).arrayBuffer()),png);
   assert.equal(params.body.get('prompt'),config.prompt);
 });
 await t.test('流式响应忽略预览和心跳，仅保留最终图',async()=>{
   const stream=': heartbeat\n\ndata: {"type":"image_generation.partial_image","b64_json":"preview"}\n\ndata: '+JSON.stringify({data:[{b64_json:raw}]})+'\n\ndata: [DONE]\n';
   responses.push(new Response(stream));
   assert.deepEqual(await generate(config,png),png);
   assert.equal(calls.at(-1).params.body.has('mask'),false);
 });
 await t.test('支持图片数据 URI 与独立下载地址，下载不携带模型密钥',async()=>{
   responses.push(Response.json({data:[{url:'data:image/png;base64,'+raw}]}));
   assert.deepEqual(await generate(config),png);
   responses.push(Response.json({data:[{url:'https://example.org/result.png'}]}),new Response(png));
   assert.deepEqual(await generate(config),png);
   assert.equal(calls.at(-1).params.headers,undefined);
 });
 await t.test('异常响应给出不同原因，不自动重发计费请求',async()=>{
   for(const [res,pattern] of [
     [new Response(''),/空内容/],[new Response('<html>bad gateway'),/网页/],
     [new Response('{"incomplete":'),/传输不完整/],
     [new Response('data: {"type":"image_generation.partial_image","b64_json":"bad"}'),/缺少完整图片/],
     [Response.json({data:[]}),/未返回图片/],[Response.json({data:[{b64_json:'iVBORw0KGgo='}]}),/不完整/],
     [new Response('oops',{status:429}),/额度/],[new Response('no',{status:401}),/密钥无效/],
     [new Response('x',{headers:{'content-length':'100000000'}}),/过大/],
     [Response.json({data:[{url:'http://example.org/result.png'}]}),/链接不可用/]
   ]){
     const n=calls.length;responses.push(res);
     await assert.rejects(generate(config),pattern);
     assert.equal(calls.length,n+1);
   }
   assert.throws(()=>imageType(png.subarray(0,40)),/不完整/);
 });
 await t.test('PNG 关键块损坏和无尾校验均不能标为成功',()=>{
   const broken=Buffer.from(png);
   broken[43]^=1;
   assert.throws(()=>imageType(broken),/不完整/);
   assert.throws(()=>imageType(png.subarray(0,-1)),/不完整/);
 });
 await t.test('单个预览帧不能冒充最终成图',async()=>{
   responses.push(Response.json({type:'image_generation.partial_image',b64_json:raw}));
   await assert.rejects(generate(config),/未返回图片/);
 });
 await t.test('不显示上游返回的令牌和带签名链接',async()=>{
   responses.push(Response.json({error:{message:'fake-local-test-key Bearer test-secret https://example.org/a?access=hidden'}}));
   await assert.rejects(generate(config),err=>!(/fake-local|test-secret|hidden/.test(err.message)));
 });
});
