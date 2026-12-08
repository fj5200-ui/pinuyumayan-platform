import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {GENERATION} from "../packages/platform-contract/status.ts";
import {GEO_VERSION,parseGeoQuery,matchesGeoPublic,isGeoTribe,isGeoPlace,isGeoLayer} from "../packages/platform-contract/geo.ts";
import {registerGeoPublic} from "../apps/api/src/geo-public.ts";

const id=seed=>`${seed}${"0".repeat(32)}`.slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5");
const haversine=(a,b)=>{
 const rad=Math.PI/180,lat1=a[1]*rad,lat2=b[1]*rad,dLat=(b[1]-a[1])*rad,dLng=(b[0]-a[0])*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLng/2)**2;
 return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)));
};
// Test double reproduces only the documented public_read gates (approved+published tribes,
// public places, visible layers, distance ordering). SQL-level authority lives in tests/geo-public-database.sql.
function emulate(store,q){
 const page=rows=>rows.slice(0,q.limit);
 if(q.kind==="tribes"){
  let rows=store.tribes.filter(t=>t.approval_state==="approved"&&t.published_at!==null);
  if(q.bbox)rows=rows.filter(t=>t.center[0]>=q.bbox[0]&&t.center[0]<=q.bbox[2]&&t.center[1]>=q.bbox[1]&&t.center[1]<=q.bbox[3]);
  if(q.near)rows=rows.map(t=>[haversine(q.near,t.center),t]).filter(([d])=>q.radius===undefined||d<=q.radius).sort((a,b)=>a[0]-b[0]).map(([,t])=>t);
  return page(rows).map(t=>({slug:t.slug,nameZh:t.name_zh,nameTribal:t.name_tribal,center:t.center,area:null,sourceLicense:t.source_license,sourceRef:t.source_ref}));
 }
 if(q.kind==="places"){
  let rows=store.places.filter(p=>p.visibility==="public");
  if(q.bbox)rows=rows.filter(p=>p.geom[0]>=q.bbox[0]&&p.geom[0]<=q.bbox[2]&&p.geom[1]>=q.bbox[1]&&p.geom[1]<=q.bbox[3]);
  if(q.near){
   rows=rows.map(p=>[haversine(q.near,p.geom),p]).filter(([d])=>q.radius===undefined||d<=q.radius)
    .sort((a,b)=>a[0]-b[0]||(a[1].name<b[1].name?-1:a[1].name>b[1].name?1:a[1].id<b[1].id?-1:1)).map(([,p])=>p);
  }else rows=rows.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:(a.id<b.id?-1:1));
  return page(rows).map(p=>({id:p.id,name:p.name,kind:p.kind,tribe:p.tribe,point:p.geom}));
 }
 let rows=store.layers.filter(l=>l.visible).sort((a,b)=>a.key<b.key?-1:1);
 return page(rows).map(l=>({key:l.key,label:l.label,kind:l.kind,bounds:l.bounds,legendSource:l.legend_source}));
}
function fakePool(store,calls=[]){
 return {query:async(sql,params)=>{
  calls.push([sql,params]);
  if(sql!=="SELECT platform_geo.public_read($1) AS items")throw Error("unexpected sql: "+sql);
  if(store.tamper!==undefined)return {rows:[{items:typeof store.tamper==="function"?store.tamper(JSON.parse(params[0])):store.tamper}]};
  return {rows:[{items:emulate(store,JSON.parse(params[0]))}]};
 }};
}
async function serve(store,fn){
 const app=Fastify({logger:false});
 const calls=[];
 registerGeoPublic(app,fakePool(store,calls));
 try{await app.ready();await fn(app,calls);}finally{await app.close();}
}
const stamp="2026-12-08T00:00:00Z";
const kat={slug:"katratripulr",name_zh:"卡塔特利普勒部落",name_tribal:"Katratripulr",center:[121.060,22.796],approval_state:"approved",published_at:stamp,source_license:"OGDL-1.0",source_ref:"fixture://tribes/katratripulr"};
const pana={slug:"panapanayan",name_zh:"南王部落",name_tribal:"Puyuma",center:[121.100,22.790],approval_state:"approved",published_at:stamp,source_license:"OGDL-1.0",source_ref:"fixture://tribes/panapanayan"};
const pending={slug:"pending-tribe",name_zh:"未核准部落",name_tribal:null,center:[121.090,22.795],approval_state:"pending",published_at:null,source_license:"OGDL-1.0",source_ref:"fixture://tribes/pending"};
const unpublished={slug:"unpublished-tribe",name_zh:"核准未發布部落",name_tribal:null,center:[121.095,22.797],approval_state:"approved",published_at:null,source_license:"OGDL-1.0",source_ref:"fixture://tribes/unpublished"};
const nearPlace={id:id("11"),name:"知本遊客中心",kind:"landmark",tribe:"Katratripulr",visibility:"public",geom:[121.061,22.796]};
const farPlace={id:id("22"),name:"太麻里車站",kind:"service",tribe:null,visibility:"public",geom:[120.980,22.750]};
const privatePlace={id:id("33"),name:"私有點位",kind:"landmark",tribe:null,visibility:"private",geom:[121.062,22.796]};
const outBboxPlace={id:id("44"),name:"綠島燈塔",kind:"landmark",tribe:null,visibility:"public",geom:[121.290,22.670]};
const layer={key:"terrain-base",label:"地形底圖",kind:"base",visible:true,bounds:null,legend_source:"fixture://legend/terrain"};
const hiddenLayer={key:"hidden-overlay",label:"隱藏圖層",kind:"overlay",visible:false,bounds:null,legend_source:null};
const baseStore={tribes:[kat,pana,pending,unpublished],places:[nearPlace,farPlace,privatePlace,outBboxPlace],layers:[layer,hiddenLayer]};
const envelope=(kind,total,items)=>({schemaVersion:GEO_VERSION,generation:GENERATION,kind,total,items});
const publicCache="no-store";

test("query guard is exact-key, lat,lng for near, bounded radius and limit, no spatial keys on layers",()=>{
 assert.deepEqual(parseGeoQuery({kind:"places",near:"22.796,121.060",radius:"5000"}),{kind:"places",near:[121.060,22.796],radiusM:5000,limit:50});
 assert.deepEqual(parseGeoQuery({kind:"tribes",limit:"1",bbox:"120.8,22.6,121.3,23.1"}),{kind:"tribes",bbox:[120.8,22.6,121.3,23.1],limit:1});
 for(const bad of [
  {kind:"places",approvalState:"pending"},{kind:"places",visibility:"private"},{kind:"tribes",near:"91,121"},
  {kind:"places",near:"121.060,22.796"},{kind:"places",near:"22.796,181"},{kind:"places",near:"22.796,121.060",radius:"100001"},
  {kind:"places",radius:"5000"},{kind:"tribes",limit:"201"},{kind:"tribes",limit:"0"},{kind:"tribes",bbox:"121.3,22.6,120.8,23.1"},
  {kind:"bogus"},{kind:["tribes"]},{},{kind:"layers",near:"22.796,121.060"},{kind:"layers",bbox:"120.8,22.6,121.3,23.1"},
  {kind:"places",near:["22.796","121.060"]},{kind:"tribes",extra:1},{kind:"tribes",near:"22.796,121.060\n"},
 ])assert.equal(parseGeoQuery(bad),null,JSON.stringify(bad));
});

test("item guards reject fabricated coordinates, extra keys and malformed shapes",()=>{
 const tribe={slug:"katratripulr",nameZh:"卡塔特利普勒",nameTribal:"Katratripulr",center:[121.060,22.796],area:null,sourceLicense:"OGDL-1.0",sourceRef:"fixture://t"};
 assert.ok(isGeoTribe(tribe));
 for(const bad of [{...tribe,center:[200,22.796]},{...tribe,center:["121","22"]},{...tribe,approvalState:"pending"},
  {...tribe,slug:"eng0702 pending"},{...tribe,area:{type:"LineString",coordinates:[]}},{...tribe,sourceLicense:""},{...tribe,nameTribal:"a\nb"}])assert.equal(isGeoTribe(bad),false);
 const place={id:id("11"),name:"知本遊客中心",kind:"landmark",tribe:"Katratripulr",point:[121.061,22.796]};
 assert.ok(isGeoPlace(place));
 assert.equal(isGeoPlace({...place,id:"short"}),false);
 assert.equal(isGeoPlace({...place,kind:"castle"}),false);
 assert.equal(isGeoPlace({...place,point:[121.061,97]}),false);
 const lay={key:"terrain-base",label:"地形底圖",kind:"base",bounds:{type:"Polygon",coordinates:[[[120,22],[121,22],[121,23],[120,23],[120,22]]]},legendSource:null};
 assert.ok(isGeoLayer(lay));
 assert.equal(isGeoLayer({...lay,kind:"satellite"}),false);
 assert.equal(isGeoLayer({...lay,bounds:{type:"Polygon",coordinates:[[[120,22],[121,22],[121,23]]]}}),false);
});

test("result binding rejects wrong generation, duplicates, off-bbox, radius and non-monotonic near order",()=>{
 const q=parseGeoQuery({kind:"places",near:"22.796,121.060",radius:"5000",bbox:"120.8,22.6,121.3,23.1"});
 const items=[{id:id("11"),name:"知本遊客中心",kind:"landmark",tribe:"Katratripulr",point:[121.061,22.796]},
  {id:id("22"),name:"南王服務站",kind:"service",tribe:"Puyuma",point:[121.064,22.794]}];
 const ok=envelope("places",2,items);
 assert.ok(matchesGeoPublic(ok,q));
 for(const bad of [
  {...ok,generation:"rebuild-19700101-0000"},{...ok,schemaVersion:"2.0.0"},{...ok,kind:"tribes"},
  {...ok,total:1},{...ok,items:[items[0],items[0]]},envelope("places",2,[...items].reverse()),
  envelope("places",2,[{...items[0],point:[121.200,23.000]},items[1]]),
  envelope("places",2,[items[0],{...items[1],point:[120.000,22.000]}]),
  {...ok,extraKey:1},
 ])assert.equal(matchesGeoPublic(bad,q),false);
 assert.ok(matchesGeoPublic(envelope("layers",1,[{key:"terrain-base",label:"地形底圖",kind:"base",bounds:null,legendSource:null}]),parseGeoQuery({kind:"layers",limit:"10"})));
});

test("unapproved tribes, private places and hidden layers read back as empty public sets",async()=>{
 const store={...baseStore,tribes:[pending,unpublished],places:[privatePlace],layers:[hiddenLayer]};
 await serve(store,async app=>{
  for(const kind of ["tribes","places","layers"]){
   const r=await app.inject(`/geo/${kind}`);
   assert.equal(r.statusCode,200,kind);
   assert.equal(r.headers["cache-control"],publicCache);
   assert.deepEqual(r.json(),envelope(kind,0,[]));
  }
 });
});

test("approved and published tribes become readable; approval alone is not enough",async()=>{
 const store={...baseStore,tribes:[unpublished,pending]};
 await serve(store,async app=>{
  assert.deepEqual((await app.inject("/geo/tribes")).json(),envelope("tribes",0,[]));
  store.tribes=[{...unpublished,published_at:stamp},pending];
  const after=await app.inject("/geo/tribes?limit=2");
  assert.equal(after.statusCode,200);
  assert.deepEqual(after.json(),envelope("tribes",1,[{slug:"unpublished-tribe",nameZh:"核准未發布部落",nameTribal:null,center:[121.095,22.797],area:null,sourceLicense:"OGDL-1.0",sourceRef:"fixture://tribes/unpublished"}]));
 });
});

test("near ordering, radius bound, bbox filtering and limit bind the response to the query",async()=>{
 await serve(baseStore,async app=>{
  const r=await app.inject("/geo/places?near=22.796,121.060&radius=5000");
  assert.equal(r.statusCode,200);
  assert.deepEqual(r.json(),envelope("places",1,[{id:id("11"),name:"知本遊客中心",kind:"landmark",tribe:"Katratripulr",point:[121.061,22.796]}]));
  const wide=await app.inject("/geo/places?near=22.796,121.060&radius=20000");
  assert.deepEqual(wide.json().items.map(i=>i.name),["知本遊客中心","太麻里車站"]);
  const boxed=await app.inject("/geo/places?bbox=120.9,22.7,121.2,23.0");
  assert.deepEqual(boxed.json().items.map(i=>i.name),["太麻里車站","知本遊客中心"]);
  const tribes=await app.inject("/geo/tribes?near=22.796,121.060");
  assert.deepEqual(tribes.json().items.map(t=>t.slug),["katratripulr","panapanayan"]);
  const limited=await app.inject("/geo/tribes?near=22.796,121.060&limit=1");
  assert.deepEqual(limited.json().items.map(t=>t.slug),["katratripulr"]);
  assert.deepEqual((await app.inject("/geo/layers")).json(),envelope("layers",1,[{key:"terrain-base",label:"地形底圖",kind:"base",bounds:null,legendSource:"fixture://legend/terrain"}]));
 });
});

test("anonymous reads need no identity and unapproved enumeration is rejected before the database",async()=>{
 await serve(baseStore,async app=>{
  for(const path of ["/geo/tribes?approvalState=pending","/geo/tribes?approval_state=pending","/geo/places?visibility=private","/geo/places?near=22.8,121.1&bbox=120.8,22.6,121.3,23.1&extra=1","/geo/layers?near=22.8,121.1","/geo/tribes?limit=201"]){
   const r=await app.inject(path);
   assert.equal(r.statusCode,400,path);
   assert.deepEqual(r.json().code,"INVALID_QUERY");
  }
  assert.ok((await app.inject("/geo/tribes")).json().generation===GENERATION);
 });
});

test("call shape passes the whitelisted jsonb document only",async()=>{
 await serve(baseStore,async(app,calls)=>{
  await app.inject("/geo/places?near=22.796,121.060&radius=5000&limit=1");
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],"SELECT platform_geo.public_read($1) AS items");
  assert.deepEqual(JSON.parse(calls[0][1][0]),{kind:"places",near:[121.060,22.796],radius:5000,limit:1});
  await app.inject("/geo/tribes");
  assert.deepEqual(JSON.parse(calls[1][1][0]),{kind:"tribes",limit:50});
 });
});

test("tampered or non-conforming database output fails closed with 503 no-store",async()=>{
 await serve({...baseStore,tamper:[{...kat,extraKey:true}]},async app=>{
  const r=await app.inject("/geo/tribes");
  assert.equal(r.statusCode,503);
  assert.equal(r.headers["cache-control"],"no-store");
  assert.deepEqual(r.json().code,"GEO_UNAVAILABLE");
 });
 await serve({...baseStore,tamper:[]},async app=>{
  assert.equal((await app.inject("/geo/tribes")).statusCode,200);
 });
 await serve({...baseStore,tamper:null},async app=>{
  assert.equal((await app.inject("/geo/places")).statusCode,503);
 });
});

test("tribe radius is enforced before limit",async()=>{ await serve(baseStore,async app=>{const r=await app.inject("/geo/tribes?near=22.796,121.060&radius=500&limit=1");assert.equal(r.statusCode,200);assert.deepEqual(r.json().items.map(t=>t.slug),["katratripulr"]);assert.equal(r.headers["cache-control"],"no-store");});});
