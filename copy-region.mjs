import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {access,readFile,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

let helper;
async function compile(){
 const digest=createHash('sha256').update(await readFile('CopyRegion.swift')).digest('hex').slice(0,16);
 const binary='data/copy-region-'+digest;
 try{await access(binary)}catch{
   const temp=binary+'.'+process.pid;
   await promisify(execFile)('/usr/bin/swiftc',['-module-cache-path',join(tmpdir(),'studio-swift-cache'),'CopyRegion.swift','-o',temp],{timeout:120000});
   await rename(temp,binary);
 }
 return binary;
}
export async function region(action,path,box,input){
 try{
   helper??=compile().catch(e=>{helper=null;throw e});
   const args=[action,path,...(box?[box.x,box.y,box.w,box.h].map(String):[])];
   const binary=await helper;
   const data=await new Promise((resolve,reject)=>{
     const child=execFile(binary,args,{encoding:'buffer',timeout:45000,maxBuffer:160*1024*1024},
       (e,out)=>e?reject(e):resolve(out));
     child.stdin.on('error',()=>{});
     child.stdin.end(input);
   });
   return action==='detect'?JSON.parse(data.toString()):data;
 }catch{
   throw Error(({detect:'未能识别文字，请在成图上框选文案。',mask:'无法准备文字区域，请检查本机图像工具。',merge:'返回图片尺寸或格式异常，未能合成，原版已保留。'})[action]);
 }
}
