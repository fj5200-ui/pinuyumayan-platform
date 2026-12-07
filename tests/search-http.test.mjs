import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerSearch} from "../apps/api/src/search.ts";
const id="a".repeat(64);
const hit={kind:"language",id,routeKey:id,title:"ʼaputr",excerpt:"花朵",category:"epark",dialect:"Zhiben",publishedAt:"2026-12-07T03:00:00.000Z",score:350};
const make=(items=[hit],total=items.length,page=1,limit=20)=>({total,page,limit,facets:["culture","places","language","events","news","knowledge"].map(kind=>({kind,count:kind==="language"?1:0})),items});
async function serve(data,fn){
 const app=Fastify({logger:false});let calls=[];
 registerSearch(app,{query:async(...args)=>{calls.push(args);if(data instanceof Error)throw data;return {rows:[{result:data}]};}});
 try{await app.ready();await fn(app,calls);}finally{await app.close();}
}
test("public endpoint sends publication-sensitive no-store and uses bounded SQL parameters",async()=>serve(make(),async(app,calls)=>{
 const r=await app.inject("/api/v1/search/public?q=%E8%8A%B1&kind=language&dialect=Zhiben");
 assert.equal(r.statusCode,200);assert.equal(r.headers["cache-control"],"no-store");assert.deepEqual(calls[0][1],[["花"],"language","Zhiben","relevance",1,20]);assert.equal(r.json().items[0].id,id);
}));
test("duplicate and private scope parameters are rejected without touching DB",async()=>serve(make(),async(app,calls)=>{
 for(const path of ["?q=a&q=b","?kind=news&dialect=Zhiben","?scope=private","?limit=51"]){const r=await app.inject("/api/v1/search/public"+path);assert.equal(r.statusCode,400);assert.equal(r.headers["cache-control"],"no-store");}assert.equal(calls.length,0);
}));
test("wrong page, mismatched type/dialect, and impossible counts fail closed",async()=>{
 for(const [data,query] of [[make([hit],1,2),""],[make(),"?kind=news"],[make(),"?dialect=Nanwang"],[make([],0),"?kind=language"],[make([hit],1,1,2),""]])await serve(data,async(app)=>{const r=await app.inject("/api/v1/search/public"+query);assert.equal(r.statusCode,503);assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.json().items,undefined);});
});
test("related results bind requested source and cannot override public envelope",async()=>{
 await serve({items:[{item:hit,reason:"reviewed"}],scope:"private"},async(app)=>{const r=await app.inject("/api/v1/search/related/culture/"+"b".repeat(64));assert.equal(r.statusCode,503);assert.equal(r.headers["cache-control"],"no-store");});
 await serve({items:[{item:hit,reason:"reviewed"}]},async(app)=>{const r=await app.inject("/api/v1/search/related/culture/"+"b".repeat(64));assert.equal(r.statusCode,200);assert.equal(r.json().sourceId,"b".repeat(64));});
});
test("database failure and unavailable relation have no stale public response",async()=>{
 await serve(Error("internal detail"),async(app)=>{const r=await app.inject("/api/v1/search/public");assert.equal(r.statusCode,503);assert.equal(r.body.includes("internal detail"),false);});
 await serve(null,async(app)=>{const r=await app.inject("/api/v1/search/related/culture/"+"b".repeat(64));assert.equal(r.statusCode,404);assert.equal(r.headers["cache-control"],"no-store");});
});

test("cross-kind facet inconsistency fails closed at the public HTTP boundary",async()=>{
 const second={...hit,id:"b".repeat(64),routeKey:"b".repeat(64)};
 const data=make([hit,second],2);data.facets.find(f=>f.kind==="culture").count=1;
 await serve(data,async(app)=>{const r=await app.inject("/api/v1/search/public");assert.equal(r.statusCode,503);assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.json().items,undefined);});
});

test("quoted control characters produce 400 without a database call",async()=>serve(make(),async(app,calls)=>{
 const r=await app.inject("/api/v1/search/public?q="+encodeURIComponent('"a\tb"'));
 assert.equal(r.statusCode,400);assert.equal(r.headers["cache-control"],"no-store");assert.equal(calls.length,0);
}));
