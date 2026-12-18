import {randomUUID} from 'node:crypto';
import {shots,positions,categories} from './public/series.mjs';

import {buildFrames,defaultSize,formats} from './public/prompts.mjs';

function check(ok,message){
 if(!ok)throw Object.assign(Error(message),{status:400});
}
const validText=(s,max)=>typeof s==='string'&&s.length<=max;
export function batchPlan({count,product='',position='lower',size=defaultSize,quality='medium',notes='',category='auto',frames},context={}){
 check(Number.isInteger(count)&&count>=0&&count<=shots.length,'首页介绍图数量应为 0–15 张');
 check(typeof size==='string'&&Object.hasOwn(formats,size),'请选择有效的套图比例');
 check(['auto','low','medium','high'].includes(quality),'请选择有效的图片质量');
 check(validText(product,50)&&validText(notes,500)&&typeof position==='string'&&Object.hasOwn(positions,position),'请检查商品信息和标题位置');
 check(typeof category==='string'&&Object.hasOwn(categories,category),'请选择有效的商品品类');
 if(frames===undefined)frames=Array.from({length:count},()=>({}));
 check(Array.isArray(frames)&&frames.length===count,'请核对逐张设置和生成数量');
 const rows=frames.map((row,i)=>{
  check(row&&typeof row==='object'&&!Array.isArray(row),'第 '+(i+1)+' 张设置有误');
  const {index=i,shot=null,title='',description=''}=row;
  check(Number.isInteger(index)&&index>=0&&index<shots.length,'图片编号无效');
  check(shot===null||(Number.isInteger(shot)&&shot>=0&&shot<shots.length),'第 '+(i+1)+' 张画面形态无效');
  check(validText(title,32)&&validText(description,120),'第 '+(i+1)+' 张标题或介绍过长');
  return {index,shot,title:title.trim(),description:description.trim()};
 });
 check(rows.every(({index},i)=>!i||index>rows[i-1].index),'图片编号重复或顺序有误');
 const group=randomUUID();
 return buildFrames({product,category,notes,position,size,quality,frames:rows},context).map((frame,i)=>{
   const override=frames[i].promptOverride;
   if(override===undefined)return {...frame,group};
   check(validText(override,15000)&&override.trim(),'第 '+(frame.index+1)+' 张底层提示词不能为空或超过 15,000 字');
   return {...frame,group,prompt:override,customPrompt:true};
 });
}

// 只重建指定图号的提示词。旧版自定义画面没有对应的形态编号，未改动时保留原描述。
export function revisionPlan(base,edits,others){
 const {title=base.title??'',description=base.description??'',category=base.category??'auto',
   shot=base.shot??null,notes=base.notes??'',position=base.position??'lower',size=base.size??defaultSize}=edits;
 const keepScene=shot===null&&base.shot==null&&category===(base.category??'auto');
 check(keepScene||Number.isInteger(shot),'请选择画面形态');
 const [row]=batchPlan({
   count:1,category,notes,position,size,quality:base.quality,product:base.product,
   frames:[{index:base.index,title,description,shot}]
 },{scene:keepScene?[base.theme,base.scene]:undefined,others});
 if(keepScene)row.shot=null;
 if(!base.customPrompt&&base.inputKind!=='current'&&['title','description','notes'].every(k=>row[k]===(base[k]??''))&&
    row.position===(base.position??'lower')&&size===(base.size??defaultSize)&&
    row.shot===(base.shot??null)&&category===(base.category??'auto')){
   row.prompt=base.prompt;
 }
 return {...row,group:base.group};
}

// 当前版本仅改字，不能继承整组的重新构图指令，也不能覆盖未编辑的自动文案。
export function copyPlan(base,{changes,box}){
 check(changes&&typeof changes==='object'&&!Array.isArray(changes),'请填写需要修改的文案');
 const lines=[];
 const row={};
 for(const k of ['group','index','product','category','position','notes','shot','theme','scene','title','description'])row[k]=base[k];
 for(const [key,label,max] of [['title','大标题',32],['description','产品介绍',120]]){
   if(!Object.hasOwn(changes,key))continue;
   check(validText(changes[key],max),label+'过长或格式有误');
   const value=changes[key].trim();
   lines.push(value?'将'+label+'替换为'+JSON.stringify(value)+'，逐字照写。':'移除'+label+'，自然补全原背景，不要添加替代文字。');
   row[key]=value;
 }
 check(lines.length,'请至少修改一处文案');
 check(box&&['x','y','w','h'].every(k=>Number.isFinite(box[k])&&box[k]>=0&&box[k]<=1)
   &&box.w>=0.02&&box.h>=0.01&&box.x+box.w<=1.000001&&box.y+box.h<=1.000001,'请在成图上框选文案区域');
 const {x,y,w,h}=box;
 const prompt=[
   '输入是已完成的商品海报。只在蒙版透明区域内修改指定的宣传文字，保持原图尺寸、构图、商品、背景、光影、色彩和其他文字不变。不要改变商品包装或标签。',
   '沿用原文字位置、字形、字号、字色、对齐和行距。清除被替换文字的残影。新文案较长时在框内适当缩小或换行，不裁切文字。',
   ...lines,
   '不要自拟文案，不要写出指令、字段名或包裹文案的引号。'
 ].join('\n');
 return {...row,inputKind:'current',box:{x,y,w,h},prompt};
}
