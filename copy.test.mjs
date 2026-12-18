import test from 'node:test';
import assert from 'node:assert/strict';
import {locate,autoRegion} from './public/copy.js';
import {copyPlan} from './batch.mjs';

const title={text:'丹东草莓',x:.21,y:.71,w:.58,h:.12};
const description={text:'草莓介绍',x:.20,y:.85,w:.60,h:.06};
test('自动选框只覆盖改动的一行，或一起覆盖两行',()=>{
 const lines=locate([description,title],'lower');
 const first=autoRegion(lines,{title:'新标题'});
 const second=autoRegion(lines,{description:'新介绍'});
 const both=autoRegion(lines,{title:'标题',description:'介绍'});
 assert.ok(first.y<=title.y&&first.y+first.h<=description.y);
 assert.ok(second.y>=title.y+title.h&&second.y+second.h>=description.y+description.h);
 assert.ok(both.y<=title.y&&both.y+both.h>=description.y+description.h);
 assert.equal(autoRegion(locate([title],'auto'),{description:'新增'}),null);
 assert.equal(autoRegion(locate([],'auto'),{title:'新标题'}),null);
});
test('成图改字沿用原图号和形态，禁止自动重写未指定字段',()=>{
 const original={title:'旧标题',description:'原介绍',theme:'整果主图',index:2,group:'a'};
 const next=copyPlan(original,{changes:{title:'新标题'},box:{x:.1,y:.3,w:.8,h:.2},shot:4});
 assert.equal(next.theme,original.theme);
 assert.equal(next.index,original.index);
 assert.equal(next.title,'新标题');
 assert.equal(next.description,original.description);
 assert.ok(!next.prompt.includes('自拟，')&&!next.prompt.includes('原介绍'));
});
