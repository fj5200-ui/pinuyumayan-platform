import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerHeritage} from "../apps/api/src/heritage.ts";
import {heritageQueryString,parseHeritageQuery} from "../packages/platform-contract/heritage.ts";
import {LICENSES} from "../packages/platform-contract/rights.ts";
const id="a".repeat(64);
const item={id,kind:"culture",title:"Fixture",indigenousTitle:null,category:"history",summary:"Fixture only",body:["Fixture"],tribes:[],area:null,visibility:"content",point:null,publishedAt:"2026-12-07T03:00:00Z",rights:{code:"CC-BY-4.0",rawLabel:"CC-BY-4.0",version:LICENSES["CC-BY-4.0"].version,officialUri:LICENSES["CC-BY-4.0"].uri,labelState:"verified",sourceTitle:"Test source",sourceUri:"https://example.com/source",provider:"Test",creator:"Test author",rightsHolder:null,attribution:"Test attribution",sourceVersion:"test-v1",adaptation:"none",modificationNote:null,rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:true}};
async function serve(data,fn,firstError){
 const app=Fastify({logger:false}),calls=[];
 registerHeritage(app,{query:async(...args)=>{
  calls.push(args);
  if(firstError&&calls.length===1)throw firstError;
  return {rows:data,rowCount:data.length};
 }});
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

const bbox="120.8,22.6,121.3,23.1";
const place={...item,kind:"places",category:"facility",visibility:"precise",point:[120.8,23.1]};

test("places viewport combines coordinates, existing filters and an atomic page",async()=>serve([{total:2,items:[place]}],async(app,calls)=>{
 const response=await app.inject(`/api/v1/heritage/places?category=facility&page=2&limit=1&q=Fixture&bbox=${bbox}`);
 assert.equal(response.statusCode,200);
 assert.equal(response.headers["cache-control"],"no-store");
 assert.equal(calls.length,1);
 assert.match(calls[0][0],/platform_heritage\.public_places_in_viewport\(\$6,\$7,\$8,\$9\)/);
 assert.deepEqual(calls[0][1],["places","Fixture","facility",1,1,120.8,22.6,121.3,23.1]);
 assert.deepEqual(response.json().items,[place]);
 assert.equal(response.json().total,2);
}));

test("viewport retains the same public view on the pre-migration database",async()=>serve(
 [{total:1,items:[place]}],
 async(app,calls)=>{
  const response=await app.inject(`/api/v1/heritage/places?bbox=${bbox}`);
  assert.equal(response.statusCode,200);
  assert.deepEqual(response.json().items,[place]);
  assert.equal(calls.length,2);
  assert.match(calls[1][0],/FROM platform_heritage\.public_items WHERE/);
  assert.deepEqual(calls[1][1],calls[0][1]);
 },
 {code:"42883"},
));

test("viewport does not retry an indexed query refused for other reasons",async()=>serve(
 [],
 async(app,calls)=>{
  const response=await app.inject(`/api/v1/heritage/places?bbox=${bbox}`);
  assert.equal(response.statusCode,503);
  assert.equal(calls.length,1);
 },
 {code:"42501"},
));

test("invalid or inapplicable viewport is rejected without a database query",async()=>serve([],async(app,calls)=>{
 for(const invalid of ["","120,20,121","120,20,181,21","120,-91,121,21","120,22,121,21","120,21,120,22","179,20,-179,22","0x78,20,121,22","1e2,20,121,22","NaN,20,121,22","120,20,121,22\n"]){
  const response=await app.inject(`/api/v1/heritage/places?bbox=${encodeURIComponent(invalid)}`);
  assert.equal(response.statusCode,400,invalid);
 }
 assert.equal((await app.inject(`/api/v1/heritage/places?bbox=${bbox}&bbox=${bbox}`)).statusCode,400);
 assert.equal((await app.inject(`/api/v1/heritage/culture?bbox=${bbox}`)).statusCode,400);
 assert.equal(calls.length,0);
}));

test("bounds survive pagination and out-of-bounds database rows fail closed",async()=>{
 const query=parseHeritageQuery("places",{bbox:"-0.0000000000000001,-90,180,90"});
 assert.deepEqual(parseHeritageQuery("places",Object.fromEntries(new URLSearchParams(heritageQueryString({...query,page:2})))),{...query,page:2});
 for(const mismatched of [{...place,point:[121.4,23.1]},{...place,visibility:"approximate",area:"測試區域",point:null}]){
  await serve([{total:1,items:[mismatched]}],async app=>{
   const response=await app.inject(`/api/v1/heritage/places?bbox=${bbox}`);
   assert.equal(response.statusCode,503);
   assert.deepEqual(Object.keys(response.json()).sort(),["code","requestId"]);
  });
 }
});

const clusterUrl="/api/v1/heritage/places/clusters";
const cells=[
 {column:2,row:2,center:[121.12,22.86],count:2,placeId:null},
 {column:0,row:3,center:[120.8,23.1],count:1,placeId:place.id},
];
const marker={title:"公開地標",indigenousTitle:"Test",category:"facility"};
const markerPath=`${clusterUrl}?bbox=${bbox}&grid=4&category=facility`;

test("cluster query uses the indexed viewport and groups all filtered rows rather than one list page",async()=>serve(
 [{total:3,clusters:cells}],
 async(app,calls)=>{
  const query=new URLSearchParams({bbox,grid:"4",q:"Ma\u0301",category:"facility"});
  const response=await app.inject(clusterUrl+"?"+query);
  assert.equal(response.statusCode,200);
  assert.equal(response.headers["cache-control"],"no-store");
  assert.deepEqual(response.json().clusters,cells);
  assert.deepEqual(calls[0][1],["places","Má","facility",120.8,22.6,121.3,23.1,4]);
  assert.match(calls[0][0],/public_places_in_viewport\(\$4,\$5,\$6,\$7\)/);
  assert.doesNotMatch(calls[0][0],/\bLIMIT\b/);
 },
));

test("cluster query validates its bounded grid and treats invalid aggregates as unavailable",async()=>{
 await serve([],async(app,calls)=>{
  for(const q of ["","?grid=4",`?bbox=${bbox}&grid=5`,`?bbox=${bbox}&grid=8&grid=16`,`?bbox=${bbox}&page=2`,`?bbox=${bbox}&category=history`]){
   assert.equal((await app.inject(clusterUrl+q)).statusCode,400,q);
  }
  assert.equal(calls.length,0);
 });
 for(const clusters of [[cells[0],cells[0]],[{...cells[0],center:[121.31,22.86]},cells[1]],[{...cells[0],placeId:place.id},cells[1]],
  [cells[0],{...cells[1],placeId:null}],[cells[0],{...cells[1],row:4}],cells.slice(1)]){
  await serve([{total:3,clusters}],async(app)=>assert.equal((await app.inject(`${clusterUrl}?bbox=${bbox}&grid=4`)).statusCode,503));
 }
});

test("marker metadata is an opt-in singleton projection with exact category and shape",async()=>{
 const detailed=[{...cells[0],marker:null},{...cells[1],marker}];
 const internal={...marker,rights:place.rights};
 await serve([{total:3,clusters:[detailed[0],{...cells[1],marker:internal}]}],async(app,calls)=>{
  const result=await app.inject(markerPath+"&markers=1");
  assert.equal(result.statusCode,200);
  assert.deepEqual(result.json().clusters,detailed);
  assert.match(calls[0][0],/jsonb_build_object\('title',min\(title\)/);
  assert.match(calls[0][0],/min\(rights::text\)::jsonb/);
  assert.equal((await app.inject(markerPath+"&markers=0")).statusCode,400);
  assert.equal((await app.inject(markerPath+"&markers=1&markers=1")).statusCode,400);
  assert.equal(calls.length,1);
 });
 await serve([{total:3,clusters:cells}],async(app,calls)=>{
  assert.equal((await app.inject(markerPath)).statusCode,200);
  assert.doesNotMatch(calls[0][0],/jsonb_build_object\('title'/);
  assert.doesNotMatch(calls[0][0],/\brights\b/);
  assert.equal((await app.inject(markerPath+"&markers=1")).statusCode,503);
 });
 const singleton={...cells[1],marker:internal};
 for(const clusters of [[{...detailed[0],marker},singleton],[detailed[0],{...singleton,marker:{...internal,category:"historic"}}],
  [detailed[0],{...singleton,marker:{...internal,privatePoint:[121,22]}}]]){
  await serve([{total:3,clusters}],async app=>assert.equal((await app.inject(markerPath+"&markers=1")).statusCode,503));
 }
});

test("a named singleton requires the same publishable rights notice as heritage detail",async()=>{
 for(const rights of [null,{...place.rights,version:"3.0"},{...place.rights,officialUri:"https://example.com/license"},
  {...place.rights,rightsState:"pending"},{...place.rights,attribution:null}]){
  const clusters=[{...cells[0],marker:null},{...cells[1],marker:{...marker,rights}}];
  await serve([{total:3,clusters}],async app=>{
   const response=await app.inject(markerPath+"&markers=1");
   assert.equal(response.statusCode,503);
   assert.equal(response.headers["cache-control"],"no-store");
   assert.deepEqual(response.json(),{code:"HERITAGE_UNAVAILABLE",requestId:"req-1"});
  });
 }
});
