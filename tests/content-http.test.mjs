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
