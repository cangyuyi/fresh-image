export function saveFile(blob,name){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(blob);a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
// PNG 已压缩，ZIP 直接存储。逐个读取原文件并校验，保持模型输出不变。
const crcTable=Uint32Array.from({length:256},(_,n)=>{
 for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;
 return n;
});
function numbers(...values){
 const buf=new ArrayBuffer(values.reduce((n,[len])=>n+len,0)),view=new DataView(buf);
 let offset=0;
 for(const [len,value] of values){view['setUint'+len*8](offset,value,true);offset+=len}
 return new Uint8Array(buf);
}
export async function zip(files){
 const data=[],index=[];
 let offset=0,indexLength=0;
 for(const {name,blob} of files){
   const path=new TextEncoder().encode(name);
   let crc=-1;
   for(const byte of new Uint8Array(await blob.arrayBuffer()))crc=crcTable[(crc^byte)&255]^(crc>>>8);
   const fields=numbers([2,20],[2,2048],[2,0],[2,0],[2,33],[4,~crc],[4,blob.size],[4,blob.size],[2,path.length],[2,0]);
   data.push(numbers([4,0x04034b50]),fields,path,blob);
   index.push(numbers([4,0x02014b50],[2,20]),fields,numbers([4,0],[2,0],[4,0],[4,offset]),path);
   offset+=30+path.length+blob.size;indexLength+=46+path.length;
 }
 const end=numbers([4,0x06054b50],[4,0],[2,files.length],[2,files.length],[4,indexLength],[4,offset],[2,0]);
 return new Blob([...data,...index,end],{type:'application/zip'});
}
