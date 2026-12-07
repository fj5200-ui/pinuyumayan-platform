import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {registerContentPublic} from '../apps/api/src/content-public.ts';
import {blankPayload} from '../packages/platform-contract/content.ts';
const stamp='2026-12-07T00:00:00.000Z';
const item={id:'0f8065e1-8cc4-4282-b93b-54ec3fe3f46c',kind:'news',slug:'fixture',revision:1,publishedAt:stamp,updatedAt:stamp,payload:{...blankPayload('news'),title:'Fixture',summary:'Fixture',blocks:[{type:'paragraph',text:'Fixture'}],publisher:'Fixture',sourceName:'Fixture',license:'Fixture'},featuredActive:false,announcementActive:false,eventState:null,registrationState:null};
async function serve(rows,fn){const app=Fastify({logger:false}),calls=[];registerContentPublic(app,{query:async(...a)=>{calls.push(a);return {rows,rowCount:rows.length};}});try{await app.ready();await fn(app,calls);}finally{await app.close();}}
test('public content uses one snapshot, validates pagination and disables caching',async()=>serve([{total:1,items:[item]}],async(app,calls)=>{const r=await app.inject('/api/v1/content/news?category=village');assert.equal(r.statusCode,200);assert.equal(r.headers['cache-control'],'no-store');assert.equal(calls.length,1);assert.deepEqual(calls[0][1],['news','','village','all',null,null,20,0]);assert.equal(r.json().items[0].slug,'fixture');}));
test('empty out-of-range page retains total',async()=>serve([{total:1,items:[]}],async app=>{const r=await app.inject('/api/v1/content/news?page=2');assert.equal(r.statusCode,200);assert.equal(r.json().total,1);}));
test('inconsistent rows and unexpected categories fail closed',async()=>{for(const rows of [[{total:2,items:[item]}],[{total:2,items:[item,item]}],[{total:1,items:[{...item,payload:{...item.payload,category:'culture'}}]}]])await serve(rows,async app=>{const r=await app.inject('/api/v1/content/news?category=village');assert.equal(r.statusCode,503);assert.equal(r.headers['cache-control'],'no-store');});});
test('detail rejects wrong slug and invalid duplicate query does not query DB',async()=>{await serve([item],async app=>{const r=await app.inject('/api/v1/content/news/different');assert.equal(r.statusCode,503);});await serve([],async(app,calls)=>{const r=await app.inject('/api/v1/content/news?q=a&q=b');assert.equal(r.statusCode,400);assert.equal(calls.length,0);});});
test('calendar applies literal public event filters without changing the month-only response',async()=>{
 const days=Array.from({length:29},(_,i)=>({date:"2028-02-"+String(i+1).padStart(2,"0"),count:i===28?1:0}));
 await serve(days,async(app,calls)=>{
  const endpoint="/api/v1/events/calendar?";
  const legacy=await app.inject(endpoint+"month=2028-02");
  assert.equal(legacy.statusCode,200);
  assert.deepEqual(calls[0][1],["2028-02-01","","all","all"]);
  const filters=new URLSearchParams({month:"2028-02",q:"Ma\u0301 %",category:"ritual",state:"upcoming"});
  const filtered=await app.inject(endpoint+filters);
  assert.equal(filtered.statusCode,200);
  assert.equal(filtered.headers["cache-control"],"no-store");
  assert.deepEqual(filtered.json(),legacy.json());
  assert.equal(filtered.json().timezone,"Asia/Taipei");
  assert.deepEqual(calls[1][1],["2028-02-01","Má %","ritual","upcoming"]);
  assert.match(calls[1][0],/FROM platform_content\.public_items/);
  assert.match(calls[1][0],/strpos\(.*lower\(\$2\)/);
  for(const query of ["month=0000-01","month=2028-13","month=2028-02&month=2028-03","month=2028-02&category=ritual&category=course","month=2028-02&category=village","month=2028-02&state=unknown","month=2028-02&limit=5"]){
   assert.equal((await app.inject(endpoint+query)).statusCode,400,query);
  }
  assert.equal(calls.length,2);
 });
 await serve(days.slice(1),async app=>assert.equal((await app.inject("/api/v1/events/calendar?month=2028-02")).statusCode,503));
});
