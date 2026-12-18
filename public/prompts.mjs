import {positions,categories,catalogs,resolveCategory,shotOrder} from './series.mjs';

// 下拉框、提示词和模型参数共用同一份宽高映射。
export const defaultSize='1024x1024';
export const formats={
 '1024x1024':'1:1',
 '864x1152':'3:4',
 '1152x864':'4:3',
 '1024x1536':'2:3',
 '1536x1024':'3:2',
 '864x1536':'9:16',
 '1536x864':'16:9'
};
const framing={
 square:'方形。主体集中，四周适度留白。',
 portrait:'竖版。沿纵向安排主体和景深，给文字留足空间。',
 landscape:'横版。沿水平方向展开场景，平衡主体与留白。'
};
const placement={lower:'下方 1/3',upper:'上方 1/3',auto:'模型自选'};
const qualityLabel={low:'草稿',medium:'标准',high:'高清',auto:'自动'};
function formatLine(size){
 const [w,h]=size.split('x').map(Number);
 return formats[size]+' '+framing[w===h?'square':w>h?'landscape':'portrait'];
}
const oneLine=text=>text.trim().replace(/\r?\n/g,'\\n');
function section(heading,fields){
 return ['【'+heading+'】',...fields.map(([name,value])=>'- '+name+'｜'+value)].join('\n');
}

// 每个随表单变化的值只占一行，用稳定的字段名同步，不替换其他段落中的同名文字。
export function buildFrames({product='',category='auto',notes='',position='lower',size=defaultSize,quality='medium',frames:rows},context={}){
 const kind=resolveCategory(category,product);
 const order=shotOrder(rows);
 const plan=catalogs[kind];
 return rows.map(({title='',description='',index},offset)=>{
   title=title.trim();
   description=description.trim();
   const shot=order[offset];
   const [theme,scene]=context.scene??plan[shot];
   const others=context.others??[...new Set(order.filter(id=>id!==shot).map(id=>plan[id][0]))];
   const repeat=order.slice(0,offset).filter(id=>id===shot).length;
   const prompt=[
     section('01 输出设置',[
       ['画幅比例',formatLine(size)],
       ['文字位置',placement[position]+'。'+positions[position]],
       ['图片质量',qualityLabel[quality]],
       ['用途','「山海拾味记」高端农产品小程序商品介绍图。只输出当前一张满版摄影海报。']
     ]),
     section('02 商品与参考图',[
       ['商品名称',product.trim()?oneLine(product):'从实拍照片识别主要商品，无法确定品种时用通用品名。'],
       ['商品品类',kind==='auto'?'根据实拍判断。':categories[kind]],
       ['参考范围','参考品种与本色，按本张要求重新构思商品状态、数量、姿势、背景与视角，不照搬原构图和宣传字。'],
       ['包装','仅在需要时呈现真实瓶型和标签，不编造包装。']
     ]),
     section('03 本张画面',[
       ['画面形态','第 '+(index+1)+' 张 · '+theme],
       ['镜头设计',scene],
       ['组内差异',others.length?'与其他图的「'+others.join('、')+'」区分开，避免重复构图。':'独立构图，突出本张主题。'],
       ['取景变化',repeat?'同主题换用'+['垂直俯拍','侧面低机位','斜向近景'][repeat%3]+'，改变摆放方式。':'根据食材与本张主题选择合适的景别。'],
       ['补充要求',notes.trim()?oneLine(notes):'无。']
     ]),
     section('04 图中文字',[
       ['大标题',title?'「'+oneLine(title)+'」':'自拟 4–8 个简体汉字，'+(index?'说明本张画面的具体特点。':'突出商品名。')],
       ['产品介绍',description?'「'+oneLine(description)+'」':'自拟一句简洁中文，描述细节或吃法，避免重复标题。'],
       ['文案规则','直接在图中写出大标题和介绍。给定文案逐字照写，保留数字、单位、标点与分隔符，不润色或扩写。']
     ]),
     section('05 摄影与排版',[
       ['摄影风格','精品食材画册。柔和方向光、真实纹理、自然饱满的色彩和有层次的暗部。克制使用木、陶、亚麻等道具。'],
       ['标题样式','接近「华文楷体」加粗的白色中文标题，端正饱满，一行居中，字高约为画面短边的 9%，长标题适当缩小。'],
       ['介绍样式','在标题正下方用白色细黑体，字号约为标题的三分之一，优先一至两行，长文自然换行。'],
       ['可读性','边缘留白，避开商品关键细节，必要时使用柔和暗渐变衬托文字。']
     ]),
     section('06 限制',[
       ['画面','场景符合食材生长与烹饪常识，户外画面只作氛围示意。禁止拼图、边框、界面、促销贴纸及水印。'],
       ['文字','只印大标题和产品介绍，不印段落名、字段名、分镜编号、外层引号或品牌落款。不用行草、描边、立体字。'],
       ['信息','严禁自行添加产地、资质、功效、检测、价格、规格或数值。']
     ])
   ].join('\n\n');
   return {index,product:product.trim(),category:kind,position,size,notes:notes.trim(),shot,theme,scene,title,description,prompt};
 });
}

function fieldKey(line){
 return /^- ([^｜\n]+)｜/.exec(line)?.[1];
}
function fields(text){
 const result=new Map();
 for(const line of text.split('\n')){
   const key=fieldKey(line);
   if(key)result.set(key,line);
 }
 return result;
}

// 同一张图的两次自动提示词之间，只合并用户刚刚改变的字段。纯手写稿也能收到后续选择的比例和位置。
export function syncPrompt(text,previous,next){
 if(!text.trim()||previous===next)return text;
 if(text===previous)return next;
 const before=fields(previous),changes=new Map();
 for(const [key,line] of fields(next)){
   if(before.get(key)!==line)changes.set(key,line);
 }
 const lines=text.split('\n').map(line=>{
   const key=fieldKey(line);
   if(!changes.has(key))return line;
   const replacement=changes.get(key);
   changes.delete(key);
   const old=before.get(key);
   return old&&line.startsWith(old)?replacement+line.slice(old.length):replacement;
 });
 // 用户可能删掉某个字段，保留自由编辑的正文，只补回本次主动调整的设置。
 if(changes.size)lines.unshift(...changes.values(),'');
 return lines.join('\n');
}
