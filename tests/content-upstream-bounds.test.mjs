import assert from "node:assert/strict";
import test from "node:test";
import {registerHooks} from "node:module";
import {blankPayload,parsePublicQuery} from "../packages/platform-contract/content.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";

const hook=registerHooks({resolve(specifier,context,nextResolve){
 if(specifier==="server-only")return {url:"data:text/javascript,",shortCircuit:true};
 return nextResolve(specifier,context);
}});
const {readContent,readContentDetail}=await import("../apps/web/lib/content-upstream.ts").finally(()=>hook.deregister());
const query=parsePublicQuery("news",{limit:"20"});
const snapshot={schemaVersion:"1.0.0",generation:GENERATION,kind:"news",total:0,page:1,limit:20,items:[]};
const bound=3000000;
const encode=value=>new TextEncoder().encode(value);
function response(chunks,headers={},status=200){
 const tracker={pulled:0,canceled:false};
 const stream=new ReadableStream({
  pull(controller){
   if(tracker.pulled===chunks.length)controller.close();
   else controller.enqueue(chunks[tracker.pulled++]);
  },
  cancel(){tracker.canceled=true;}
 },{highWaterMark:0});
 return {tracker,result:new Response(stream,{status,headers:{"content-type":"application/json",...headers}})};
}
function mock(t,entry){
 t.mock.property(process,"env",{...process.env,STATUS_API_ORIGIN:"https://api.example.test"});
 t.mock.method(globalThis,"fetch",async()=>entry.result);
}
test("public content stops reading an oversized streamed JSON response",async t=>{
 const part=new Uint8Array(1000000).fill(32);
 const entry=response([part,part,part,Uint8Array.of(32),part]);
 mock(t,entry);
 assert.equal(await readContent(query),null);
 assert.deepEqual(entry.tracker,{pulled:4,canceled:true});
});
test("oversized declared response is rejected without pulling bytes",async t=>{
 const entry=response([encode(JSON.stringify(snapshot))],{"content-length":String(bound+1)});
 mock(t,entry);
 assert.equal(await readContent(query),null);
 assert.deepEqual(entry.tracker,{pulled:0,canceled:true});
});
test("public content permits valid JSON exactly at the byte bound",async t=>{
 const raw=encode(JSON.stringify(snapshot).padEnd(bound," "));
 const entry=response([raw.subarray(0,100),raw.subarray(100)]);
 mock(t,entry);
 assert.deepEqual(await readContent(query),snapshot);
});
test("invalid UTF-8 cannot be repaired into accepted public JSON",async t=>{
 const item={id:"0f8065e1-8cc4-4282-b93b-54ec3fe1f46c",kind:"news",slug:"public-update",revision:1,
  publishedAt:"2026-12-07T00:00:00Z",updatedAt:"2026-12-07T01:20:00.000Z",
  payload:{...blankPayload("news"),title:"INVALIDBYTE",summary:"公開摘要",publisher:"測試",sourceName:"測試",license:"測試授權",blocks:[{type:"paragraph",text:"測試內文"}]},
  featuredActive:false,announcementActive:false,eventState:null,registrationState:null};
 const raw=encode(JSON.stringify({...snapshot,total:1,items:[item]}));
 const pos=Buffer.from(raw).indexOf("INVALIDBYTE");assert.ok(pos>0);raw[pos]=255;
 const entry=response([raw]);
 mock(t,entry);
 assert.equal(await readContent(query),null);
});
test("non-success detail cancels the upstream body and retains HTTP status",async t=>{
 const entry=response([encode("private failure detail")],{},404);
 mock(t,entry);
 assert.deepEqual(await readContentDetail("news","missing"),{status:404,item:null});
 assert.deepEqual(entry.tracker,{pulled:0,canceled:true});
});
