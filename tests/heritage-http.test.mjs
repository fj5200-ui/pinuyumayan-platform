import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerHeritage} from "../apps/api/src/heritage.ts";
import {LICENSES} from "../packages/platform-contract/rights.ts";
const id="a".repeat(64);
const item={id,kind:"culture",title:"Fixture",indigenousTitle:null,category:"history",summary:"Fixture only",body:["Fixture"],tribes:[],area:null,visibility:"content",point:null,publishedAt:"2026-12-07T03:00:00Z",rights:{code:"CC-BY-4.0",rawLabel:"CC-BY-4.0",version:LICENSES["CC-BY-4.0"].version,officialUri:LICENSES["CC-BY-4.0"].uri,labelState:"verified",sourceTitle:"Test source",sourceUri:"https://example.com/source",provider:"Test",creator:"Test author",rightsHolder:null,attribution:"Test attribution",sourceVersion:"test-v1",adaptation:"none",modificationNote:null,rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:true}};
async function serve(data,fn){
 const app=Fastify({logger:false}),calls=[];
 registerHeritage(app,{query:async(...args)=>{calls.push(args);return {rows:data,rowCount:data.length};}});
 try{await app.ready();await fn(app,calls);}finally{await app.close();}
}
test("one statement snapshot, bounded filters and no-store",async()=>serve([{total:1,items:[item]}],async(app,calls)=>{
 const r=await app.inject("/api/v1/heritage/culture?category=history");
 assert.equal(r.statusCode,200);assert.equal(r.headers["cache-control"],"no-store");
 assert.equal(calls.length,1);assert.deepEqual(calls[0][1],["culture","","history",20,0]);assert.equal(r.json().items[0].id,id);
}));
test("out-of-range page preserves real count",async()=>serve([{total:1,items:[]}],async(app)=>{
 const r=await app.inject("/api/v1/heritage/culture?page=2");assert.equal(r.statusCode,200);assert.equal(r.json().total,1);
}));
test("wrong category, duplicate ids or inconsistent count fail closed",async()=>{
 for(const d of [{total:1,items:[{...item,category:"ritual"}]},{total:2,items:[item,item]},{total:0,items:[item]},{total:2,items:[item]}])await serve([d],async app=>{const r=await app.inject("/api/v1/heritage/culture?category=history");assert.equal(r.statusCode,503);assert.equal(r.headers["cache-control"],"no-store");});
});
test("wrong identity or kind cannot return another published record",async()=>{
 await serve([{...item,id:"b".repeat(64)}],async app=>{const r=await app.inject("/api/v1/heritage/culture/"+id);assert.equal(r.statusCode,503);});
 await serve([item],async app=>{const r=await app.inject("/api/v1/heritage/places/"+id);assert.equal(r.statusCode,503);});
});
test("invalid or duplicate query rejected without database",async()=>serve([],async(app,calls)=>{
 for(const q of ["?q=a&q=b","?category=facility","?limit=51"]){const r=await app.inject("/api/v1/heritage/culture"+q);assert.equal(r.statusCode,400);assert.equal(r.headers["cache-control"],"no-store");}
 assert.equal(calls.length,0);
}));
