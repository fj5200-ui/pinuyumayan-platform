import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {registerContentPublic} from '../apps/api/src/content-public.ts';
import {blankPayload,CONTENT_VILLAGE_LABEL_MAX_LENGTH,EVENT_VILLAGE_FILTER_MAX_LENGTH,parseNewsVillagesQuery,parseVillagesQuery} from '../packages/platform-contract/content.ts';
import {GENERATION} from '../packages/platform-contract/status.ts';
const stamp='2026-12-07T00:00:00.000Z';
const item={id:'0f8065e1-8cc4-4282-b93b-54ec3fe3f46c',kind:'news',slug:'fixture',revision:1,publishedAt:stamp,updatedAt:stamp,payload:{...blankPayload('news'),title:'Fixture',summary:'Fixture',blocks:[{type:'paragraph',text:'Fixture'}],publisher:'Fixture',sourceName:'Fixture',license:'Fixture'},featuredActive:false,announcementActive:false,eventState:null,registrationState:null};
async function serve(rows,fn){const app=Fastify({logger:false}),calls=[];registerContentPublic(app,{query:async(...a)=>{calls.push(a);return {rows,rowCount:rows.length};}});try{await app.ready();await fn(app,calls);}finally{await app.close();}}
test('public content uses one snapshot, validates pagination and disables caching',async()=>serve([{total:1,items:[item]}],async(app,calls)=>{const r=await app.inject('/api/v1/content/news?category=village');assert.equal(r.statusCode,200);assert.equal(r.headers['cache-control'],'no-store');assert.equal(calls.length,1);assert.deepEqual(calls[0][1],['news','','village','all',null,null,'',20,0]);assert.equal(r.json().items[0].slug,'fixture');}));
test('empty out-of-range page retains total',async()=>serve([{total:1,items:[]}],async app=>{const r=await app.inject('/api/v1/content/news?page=2');assert.equal(r.statusCode,200);assert.equal(r.json().total,1);}));
test('inconsistent rows and unexpected categories fail closed',async()=>{for(const rows of [[{total:2,items:[item]}],[{total:2,items:[item,item]}],[{total:1,items:[{...item,payload:{...item.payload,category:'culture'}}]}]])await serve(rows,async app=>{const r=await app.inject('/api/v1/content/news?category=village');assert.equal(r.statusCode,503);assert.equal(r.headers['cache-control'],'no-store');});});
test('detail rejects wrong slug and invalid duplicate query does not query DB',async()=>{await serve([item],async app=>{const r=await app.inject('/api/v1/content/news/different');assert.equal(r.statusCode,503);});await serve([],async(app,calls)=>{const r=await app.inject('/api/v1/content/news?q=a&q=b');assert.equal(r.statusCode,400);assert.equal(calls.length,0);});});
test('calendar applies literal public event filters without changing the month-only response',async()=>{
 const days=Array.from({length:29},(_,i)=>({date:"2028-02-"+String(i+1).padStart(2,"0"),count:i===28?1:0}));
 await serve(days,async(app,calls)=>{
  const endpoint="/api/v1/events/calendar?";
  const legacy=await app.inject(endpoint+"month=2028-02");
  assert.equal(legacy.statusCode,200);
  assert.deepEqual(calls[0][1],["2028-02-01","","all","all",""]);
  const filters=new URLSearchParams({month:"2028-02",q:"Ma\u0301 %",category:"ritual",state:"upcoming",village:"Ma\u0301ta"});
  const filtered=await app.inject(endpoint+filters);
  assert.equal(filtered.statusCode,200);
  assert.equal(filtered.headers["cache-control"],"no-store");
  assert.deepEqual(filtered.json(),legacy.json());
  assert.equal(filtered.json().timezone,"Asia/Taipei");
  assert.deepEqual(calls[1][1],["2028-02-01","Má %","ritual","upcoming","Máta"]);
  assert.match(calls[1][0],/FROM platform_content\.public_items/);
  assert.match(calls[1][0],/strpos\(.*lower\(\$2\)/);
  for(const query of ["month=0000-01","month=2028-13","month=2028-02&month=2028-03","month=2028-02&category=ritual&category=course","month=2028-02&category=village","month=2028-02&state=unknown","month=2028-02&village=a&village=b","month=2028-02&limit=5"]){
   assert.equal((await app.inject(endpoint+query)).statusCode,400,query);
  }
  assert.equal(calls.length,2);
 });
 await serve(days.slice(1),async app=>assert.equal((await app.inject("/api/v1/events/calendar?month=2028-02")).statusCode,503));
});

test("event list binds and verifies the exact normalized source village label",async()=>{
 const event={...item,kind:"events",payload:{...item.payload,category:"ritual",villageLabel:"Ma\u0301ta",
  event:{...blankPayload("events").event,organizer:"Fixture"}},eventState:"pending",registrationState:"unconfigured"};
 await serve([{total:1,items:[event]}],async(app,calls)=>{
  const endpoint="/api/v1/content/events?";
  const matching=await app.inject(endpoint+new URLSearchParams({village:"Ma\u0301ta"}));
  assert.equal(matching.statusCode,200);
  assert.deepEqual(calls[0][1],["events","","all","all",null,null,"Máta",20,0]);
  assert.equal((await app.inject(endpoint+new URLSearchParams({village:"Má"}))).statusCode,503);
  assert.equal((await app.inject(endpoint+"village=one&village=two")).statusCode,400);
  assert.equal((await app.inject("/api/v1/content/news?village=one")).statusCode,400);
  assert.equal(calls.length,2);
 });
});

test("event village facet validates scope, page counts and canonical unique labels",async()=>{
 const endpoint="/api/v1/events/villages";
 const entries=[{label:"Máta",count:4},{label:"Fixture",count:1}];
 await serve([{total:2,items:entries}],async(app,calls)=>{
  const valid=await app.inject(endpoint+"?from=2024-02-28&state=ended");
  assert.equal(valid.statusCode,200);
  assert.equal(valid.headers["cache-control"],"no-store");
  assert.deepEqual(valid.json().items,entries);
  assert.deepEqual(calls[0][1],["events","","all","ended","2024-02-28",null,"",20,0]);
  for(const query of ["?village=one","?limit=51","?q=a&q=b","?from=2024-02-30"]){
   assert.equal((await app.inject(endpoint+query)).statusCode,400,query);
  }
  assert.equal(calls.length,1);
 });
 for(const items of [[entries[0],entries[0]],[{label:"Ma\u0301ta",count:4},entries[1]],[{label:"Other",count:0},entries[1]],entries.slice().reverse()]){
  await serve([{total:2,items}],async(app)=>assert.equal((await app.inject(endpoint)).statusCode,503));
 }
});

test("news village facet mirrors events: published-news labels only, same scope rules",async()=>{
 const endpoint="/api/v1/news/villages";
 const entries=[{label:"Máta",count:3},{label:"Fixture",count:1}];
 await serve([{total:2,items:entries}],async(app,calls)=>{
  const valid=await app.inject(endpoint+"?from=2024-02-28&category=village");
  assert.equal(valid.statusCode,200);
  assert.equal(valid.headers["cache-control"],"no-store");
  assert.deepEqual(valid.json().items,entries);
  // kind='news' bound as $1: the shared facet SQL reads only
  // platform_content.public_items (published, non-withdrawn rows), so drafts,
  // scheduled, withdrawn and non-public items can never contribute a label.
  assert.deepEqual(calls[0][1],["news","","village","all","2024-02-28",null,"",20,0]);
  assert.match(calls[0][0],/FROM platform_content\.public_items/);
  assert.match(calls[0][0],/kind=\$1/);
  // village is not a facet-filter key; news has no event states; "course" is an
  // events-only category (news categories: village/culture/language/ritual/public/
  // platform); sort is not part of the facet query.
  for(const query of ["?village=one","?limit=51","?q=a&q=b","?from=2024-02-30","?state=ended","?category=course","?sort=latest"]){
   assert.equal((await app.inject(endpoint+query)).statusCode,400,query);
  }
  assert.equal(calls.length,1);
 });
 // Empty case: no published news with a village label is an empty list, not an error.
 await serve([{total:0,items:[]}],async app=>{
  const r=await app.inject(endpoint);
  assert.equal(r.statusCode,200);
  assert.deepEqual(r.json(),{schemaVersion:"1.0.0",generation:GENERATION,total:0,page:1,limit:20,items:[]});
 });
 for(const items of [[entries[0],entries[0]],[{label:"Ma\u0301ta",count:3},entries[1]],[{label:"Other",count:0},entries[1]],entries.slice().reverse()]){
  await serve([{total:2,items}],async(app)=>assert.equal((await app.inject(endpoint)).statusCode,503));
 }
 // The shared facet parser is fixed-kind: only news/events, anything else rejected.
 assert.equal(parseVillagesQuery("knowledge",{}),null);
 assert.equal(parseVillagesQuery("bogus",{}),null);
 assert.equal(parseVillagesQuery("news",{category:"village"})?.kind,"news");
 assert.equal(parseNewsVillagesQuery({})?.kind,"news");
});

test("a legal saved village label can expand during NFC and still round-trip",async()=>{
 const stored="部"+"\u0344".repeat(CONTENT_VILLAGE_LABEL_MAX_LENGTH-1);
 const normalized=stored.normalize("NFC");
 assert.ok(normalized.length>CONTENT_VILLAGE_LABEL_MAX_LENGTH);
 const event={...item,kind:"events",payload:{...item.payload,category:"ritual",villageLabel:stored,
  event:{...blankPayload("events").event,organizer:"Fixture"}},eventState:"pending",registrationState:"unconfigured"};
 await serve([{total:1,items:[{label:normalized,count:1}]}],async app=>{
  const reply=await app.inject("/api/v1/events/villages");
  assert.equal(reply.statusCode,200);
  assert.equal(reply.json().items[0].label,normalized);
 });
 await serve([{total:1,items:[event]}],async(app,calls)=>{
  const endpoint="/api/v1/content/events?";
  for(const village of [stored,normalized]){
   assert.equal((await app.inject(endpoint+new URLSearchParams({village}))).statusCode,200);
  }
  assert.deepEqual(calls.map(call=>call[1][6]),[normalized,normalized]);
  const tooLong="A".repeat(EVENT_VILLAGE_FILTER_MAX_LENGTH+1);
  assert.equal((await app.inject(endpoint+new URLSearchParams({village:tooLong}))).statusCode,400);
  assert.equal(calls.length,2);
 });
});
