import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {isIP} from 'node:net';
import {crc32} from 'node:zlib';

const config=parseEnv(readFileSync(fileURLToPath(new URL('.env',import.meta.url)),'utf8'));
const key=config.FRIMODEL_KEY;
if (!key) throw Error('请在 .env 中配置 FRIMODEL_KEY');
export const clean = s => String(s).replaceAll(key,'***').replace(/sk-[\w-]+/g,'***')
 .replace(/Bearer\s+\S+/gi,'Bearer ***').replace(/https?:\/\/[^\s"<>]+/g,'[链接已隐藏]').slice(0,320);
const imageLimit=48*1024*1024;
const uncertain='请先核对计费记录，再决定是否重试。';

async function readLimited(res,limit){
 const chunks=[];
 let total=0;
 if(Number(res.headers.get('content-length'))>limit){
   await res.body?.cancel();
   throw Error('服务返回的数据过大。'+uncertain);
 }
 if(res.body)for await(const chunk of res.body){
   total+=chunk.length;
   if(total>limit)throw Error('服务返回的数据过大。'+uncertain);
   chunks.push(chunk);
 }
 return Buffer.concat(chunks,total);
}

function detectType(buf){
 if(buf.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'png';
 if(buf[0]===255&&buf[1]===216&&buf[2]===255)return 'jpeg';
 if(buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP')return 'webp';
}
function completePng(buf){
 let pixels=false;
 for(let offset=8;offset+12<=buf.length;){
   const length=buf.readUInt32BE(offset);
   const end=offset+8+length;
   if(end+4>buf.length)return false;
   const type=buf.toString('ascii',offset+4,offset+8);
   if(offset===8&&(type!=='IHDR'||length!==13||!buf.readUInt32BE(16)||!buf.readUInt32BE(20)))return false;
   if(type==='IDAT'&&length)pixels=true;
   // 校验关键数据块，避免截断或损坏的成图被当成成功结果。
   if(type[0]===type[0].toUpperCase()&&crc32(buf.subarray(offset+4,end))!==buf.readUInt32BE(end))return false;
   if(type==='IEND')return pixels&&length===0;
   offset=end+4;
 }
 return false;
}
export function imageType(buf){
 const type=detectType(buf);
 if(!type)throw Error('图片格式不正确，请使用 PNG、JPEG 或 WebP');
 const complete=type==='png'?completePng(buf):
   type==='jpeg'?buf.length>16&&buf.lastIndexOf(Buffer.from([255,217]))>3:
   buf.length>=24&&buf.readUInt32LE(4)+8<=buf.length&&['VP8 ','VP8L','VP8X'].includes(buf.toString('ascii',12,16));
 if(!complete)throw Error('图片数据不完整，请检查原图或服务返回结果');
 return type;
}
function itemOf(json){
 const data=Array.isArray(json)?json[0]:json?.data;
 const item=Array.isArray(data)?data[0]:data??json;
 if(String(json?.type).includes('partial')||String(item?.type).includes('partial'))return;
 if(item?.b64_json||item?.url)return item;
 if(typeof item?.result==='string'&&item.type==='image_generation.completed')return {b64_json:item.result};
}
function parseResponse(text,images){
 try{return JSON.parse(text)}catch{}
 // 流式响应只取完整结果，不能把中途预览当成最终图片。
 if(images&&/^(?:data:|event:|:)/m.test(text)){
   let result;
   for(const line of text.split(/\r?\n/)){
     if(!line.startsWith('data:'))continue;
     const payload=line.slice(5).trim();
     if(!payload||payload==='[DONE]')continue;
     let frame;
     try{frame=JSON.parse(payload)}catch{continue}
     if(frame?.error)return frame;
     if(!frame?.type?.includes?.('partial')&&itemOf(frame))result=frame;
   }
   if(result)return result;
 }
}
async function request(path,body) {
  const form=body instanceof FormData;
  const res=await fetch('https://api.frimodel.com/v1/'+path,{
    method:body?'POST':'GET',redirect:'error',
    headers:{Authorization:'Bearer '+key,...(body&&!form?{'Content-Type':'application/json'}:{})},
    body:form?body:JSON.stringify(body),signal:AbortSignal.timeout(body?600000:18000)
  });
  const raw=await readLimited(res,body?68*1024*1024:4*1024*1024);
  if(body&&res.ok&&detectType(raw))return {bytes:raw};
  const text=raw.toString('utf8').trim();
  const json=parseResponse(text,!!body);
  const http='（HTTP '+res.status+'）';
  if(!res.ok||json?.error){
    const reason=typeof json?.error==='string'?json.error:json?.error?.message||json?.message;
    const message={401:'密钥无效',403:'暂无访问权限',429:'请求过多或额度不足',402:'额度不足'}[res.status]||'模型请求失败';
    throw Error(message+http+(typeof reason==='string'?' '+clean(reason):''));
  }
  if(!json){
    const reason=!text?'接口返回空内容':/^\s*</.test(text)?'接口返回了网页内容':/^(?:event:|data:)/m.test(text)?'流式响应缺少完整图片':'接口响应格式异常或传输不完整';
    throw Error(reason+http+(body?'。'+uncertain:''));
  }
  if(!body)return json.data;
  const item=itemOf(json);
  if(!item)throw Error('接口未返回图片'+http+'。'+uncertain);
  return item;
}

export async function getModels(){
  const models=await request('models');
  if(!Array.isArray(models))throw Error('服务未返回有效的模型列表');
  return [...new Set(models.filter(m=>typeof m?.id==='string'&&
    (m.supported_endpoint_types?.includes('image-generation')||m.id.startsWith('gpt-image'))).map(m=>m.id))].sort();
}
export async function generate({model,prompt,size,quality},source,mask){
  const params={model,prompt,n:1,size,quality};
  let body=params;
  if(source){
    body=new FormData();
    Object.entries(params).forEach(([k,v])=>body.set(k,v));
    const ext=imageType(source);
    body.set('image',new Blob([source],{type:'image/'+ext}),'source.'+ext);
    if(mask)body.set('mask',new Blob([mask],{type:'image/png'}),'mask.png');
  }
  const item=await request(source?'images/edits':'images/generations',body);
  let bytes=item.bytes;
  const encoded=item.b64_json??(typeof item.url==='string'&&item.url.startsWith('data:image/')?item.url:null);
  if(typeof encoded==='string')bytes=Buffer.from(encoded.split(',').pop(),'base64');
  else if(!bytes&&typeof item.url==='string'){
    const url=URL.parse(item.url);
    if(!url||url.protocol!=='https:'||url.username||url.password||isIP(url.hostname.replace(/[\[\]]/g,''))||/(^|\.)localhost\.?$/i.test(url.hostname))throw Error('返回的图片链接不可用');
    const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(90000)});
    if(!res.ok)throw Error('下载图片失败（HTTP '+res.status+'）');
    bytes=await readLimited(res,imageLimit);
  }
  if(!bytes?.length||bytes.length>imageLimit)throw Error('图片为空或超过 48 MB。'+uncertain);
  try{imageType(bytes)}catch{throw Error('接口返回的图片格式错误或数据不完整。'+uncertain)}
  return bytes;
}
