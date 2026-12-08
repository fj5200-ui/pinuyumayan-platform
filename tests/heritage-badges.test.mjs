import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {GENERATION} from "../packages/platform-contract/status.ts";
import {HERITAGE_INDEX_VERSION,parseHeritageIndexQuery,isHeritageIndexItem,isHeritageIndexResult,isHeritagePublicationBadges,isBadgeAdminItem,isBadgeAdminList,isBadgeGrantResult,isBadgeCode,isHeritageId} from "../packages/platform-contract/heritage-index.ts";
import {registerHeritageIndex,registerHeritageBadgeAdmin} from "../apps/api/src/heritage-index.ts";

const iso="2026-12-08T02:00:00.123Z";
const pubId="a".repeat(64);
const uuid="7c9e6679-7425-40de-944b-e07fc1f90ae7";
const uuid2="0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const badge={code:"official-heritage-mark",label:"官方核定文化標章"};
const item={publicationId:pubId,kind:"culture",category:"祭儀",title:"驗證出版版本",tribes:["Puyuma"],visibility:"content",badges:[badge],publishedAt:iso};
const indexResult={schemaVersion:HERITAGE_INDEX_VERSION,generation:GENERATION,total:1,items:[item],nextCursor:null};
const INDEX_SQL="SELECT platform_heritage.public_index($1) AS result";
const BADGES_SQL="SELECT platform_heritage.public_badges($1) AS result";

test("badge code and heritage id patterns",()=>{
 assert.equal(isBadgeCode("official-heritage-mark"),true);
 assert.equal(isBadgeCode("a"),false);
 assert.equal(isBadgeCode("Official-Mark"),false);
 assert.equal(isBadgeCode("-bad"),false);
 assert.equal(isBadgeCode(`x-${"a".repeat(70)}`),false);
 assert.equal(isHeritageId(pubId),true);
 assert.equal(isHeritageId("z".repeat(64)),false);
 assert.equal(isHeritageId(pubId.slice(0,63)),false);
});

test("index item and result contracts are exact-key",()=>{
 assert.equal(isHeritageIndexItem(item),true);
 assert.equal(isHeritageIndexItem({...item,extra:1}),false);
 assert.equal(isHeritageIndexItem({...item,kind:"news"}),false);
 assert.equal(isHeritageIndexItem({...item,visibility:"private"}),false);
 assert.equal(isHeritageIndexItem({...item,publicationId:"short"}),false);
 assert.equal(isHeritageIndexItem({...item,tribes:Array(21).fill("t")}),false);
 assert.equal(isHeritageIndexItem({...item,publishedAt:"2026-12-08 02:00:00"}),false);
 assert.equal(isHeritageIndexItem({...item,badges:[{code:badge.code,label:badge.label,extra:0}]}),false);
 assert.equal(isHeritageIndexResult(indexResult),true);
 assert.equal(isHeritageIndexResult({...indexResult,generation:"x"}),false);
 assert.equal(isHeritageIndexResult({...indexResult,items:[item,item]}),false);
 assert.equal(isHeritageIndexResult({...indexResult,items:[{...item,publicationId:"x"}]}),false);
 assert.equal(isHeritageIndexResult({...indexResult,nextCursor:"bad*cursor"}),false);
 assert.equal(isHeritageIndexResult({...indexResult,total:0}),false);
 assert.equal(isHeritageIndexResult({...indexResult,items:[]}),true);
 assert.equal(isHeritageIndexResult({...indexResult,total:-1}),false);
});

test("publication badges and admin contracts",()=>{
 const pb={schemaVersion:HERITAGE_INDEX_VERSION,generation:GENERATION,publicationId:pubId,badges:[badge]};
 assert.equal(isHeritagePublicationBadges(pb),true);
 assert.equal(isHeritagePublicationBadges({...pb,badges:[]}),true);
 assert.equal(isHeritagePublicationBadges({...pb,publicationId:uuid}),false);
 assert.equal(isHeritagePublicationBadges({...pb,extra:0}),false);
 const adminItem={id:uuid,code:badge.code,label:badge.label,description:"desc",active:true,createdAt:iso,activeGrants:2};
 assert.equal(isBadgeAdminItem(adminItem),true);
 assert.equal(isBadgeAdminItem({...adminItem,activeGrants:-1}),false);
 assert.equal(isBadgeAdminItem({...adminItem,description:"d".repeat(501)}),false);
 assert.equal(isBadgeAdminList({badges:[adminItem],nextAt:null,nextId:null}),true);
 assert.equal(isBadgeAdminList({badges:[adminItem],nextAt:iso,nextId:uuid2}),true);
 assert.equal(isBadgeAdminList({badges:[adminItem],nextAt:iso,nextId:pubId}),false);
 assert.equal(isBadgeAdminList({badges:[adminItem],nextAt:iso,extra:0}),false);
 assert.equal(isBadgeGrantResult({ok:true,grantId:uuid2}),true);
 assert.equal(isBadgeGrantResult({ok:false,grantId:uuid2}),false);
 assert.equal(isBadgeGrantResult({ok:true,grantId:pubId}),false);
});

test("query parser accepts whitelisted keys only",()=>{
 assert.deepEqual(parseHeritageIndexQuery({limit:"5"}),{category:null,kind:null,limit:5,afterAt:null,afterId:null,cursor:null});
 const q=parseHeritageIndexQuery({category:"祭儀",kind:"places",limit:"50"});
 assert.equal(q.category,"祭儀");assert.equal(q.kind,"places");assert.equal(q.limit,50);
 assert.equal(parseHeritageIndexQuery({kind:"news"}),null);
 assert.equal(parseHeritageIndexQuery({limit:"0"}),null);
 assert.equal(parseHeritageIndexQuery({limit:"51"}),null);
 assert.equal(parseHeritageIndexQuery({limit:"2.5"}),null);
 assert.equal(parseHeritageIndexQuery({category:""}),null);
 assert.equal(parseHeritageIndexQuery({category:"c".repeat(81)}),null);
 assert.equal(parseHeritageIndexQuery({cursor:"!!!"}),null);
 const cur=Buffer.from(JSON.stringify({at:iso,id:pubId}),"utf8").toString("base64url");
 const c=parseHeritageIndexQuery({cursor:cur});
 assert.equal(c.afterAt.toISOString(),iso);assert.equal(c.afterId,pubId);
 const bad=Buffer.from(JSON.stringify({at:iso,id:"x"}),"utf8").toString("base64url");
 assert.equal(parseHeritageIndexQuery({cursor:bad}),null);
 const bad2=Buffer.from(JSON.stringify({at:iso,id:pubId,extra:0}),"utf8").toString("base64url");
 assert.equal(parseHeritageIndexQuery({cursor:bad2}),null);
});

function fakePool(calls=[],result=indexResult,tamper=undefined){
 return {query:async(sql,params)=>{
  calls.push([sql,params]);
  if(sql===INDEX_SQL)return {rows:[{result:{...result,items:typeof tamper==="function"?tamper(params[0]):result.items,total:result.total,nextCursor:result.nextCursor}}]};
  if(sql===BADGES_SQL)return {rows:[{result:{badges:typeof tamper==="function"?tamper(params[0]):[badge]}}]};
  throw Error("unexpected sql: "+sql);
 }};
}
async function serve(pool,register){
 const app=Fastify({logger:false});
 register(app,pool);
 return app;
}

test("public index route forwards whitelisted query and validates contract",async()=>{
 const calls=[];
 const emptyResult={schemaVersion:HERITAGE_INDEX_VERSION,generation:GENERATION,total:0,items:[],nextCursor:null};
 const app=await serve(fakePool(calls,emptyResult),registerHeritageIndex);
 const res=await app.inject({method:"GET",url:"/heritage/index?category=%E7%A5%AD%E5%84%80&kind=culture&limit=5"});
 assert.equal(res.statusCode,200);
 const body=res.json();
 assert.equal(isHeritageIndexResult(body),true);
 assert.equal(body.total,0);assert.deepEqual(body.items,[]);
 assert.equal(res.headers["cache-control"],"no-store");
 assert.deepEqual(JSON.parse(calls[0][1][0]),{kind:"culture",category:"祭儀",limit:5});
 const res2=await app.inject({method:"GET",url:"/heritage/index?limit=51"});
 assert.equal(res2.statusCode,400);
 const res3=await app.inject({method:"GET",url:"/heritage/index?kind=classified"});
 assert.equal(res3.statusCode,400);
 await app.close();
});

test("public index returns 503 and no-store when contract validation fails",async()=>{
 const app=await serve(fakePool([],indexResult,()=>[{publicationId:pubId,kind:"culture",category:"祭儀",title:"t",tribes:[],visibility:"content",badges:[],publishedAt:iso,extra:1}]),registerHeritageIndex);
 const res=await app.inject({method:"GET",url:"/heritage/index"});
 assert.equal(res.statusCode,503);
 assert.equal(res.headers["cache-control"],"no-store");
 assert.deepEqual(res.json(),{code:"HERITAGE_INDEX_UNAVAILABLE",requestId:res.json().requestId});
 await app.close();
});

test("publication badges route rejects malformed id and tampered payload",async()=>{
 const app=await serve(fakePool(),registerHeritageIndex);
 const ok=await app.inject({method:"GET",url:`/heritage/publications/${pubId}/badges`});
 assert.equal(ok.statusCode,200);
 const body=ok.json();
 assert.equal(isHeritagePublicationBadges(body),true);
 assert.deepEqual(body.badges,[badge]);
 const bad=await app.inject({method:"GET",url:"/heritage/publications/not-an-id/badges"});
 assert.equal(bad.statusCode,400);
 await app.close();
 const app2=await serve(fakePool([],null,()=>({badges:[{code:"bad code"}]})),registerHeritageIndex);
 const tampered=await app2.inject({method:"GET",url:`/heritage/publications/${pubId}/badges`});
 assert.equal(tampered.statusCode,503);
 await app2.close();
});

const adminActor={identity:{id:uuid,level:"totp",grants:[{role:"system-operator",scope:"system"}]},sessionId:uuid2};
const memberActor={identity:{id:uuid,level:"password",grants:[{role:"member",scope:"self"}]},sessionId:uuid2};
function adminPool(calls,mapping){
 return {query:async(sql,params)=>{
  calls.push([sql,params]);
  const err=mapping[sql];
  if(err)throw Error(err);
  if(sql.startsWith("SELECT platform_heritage.create_badge"))return {rows:[{result:{ok:true,id:uuid}}]};
  if(sql.startsWith("SELECT platform_heritage.list_badges"))return {rows:[{result:{badges:[{id:uuid,code:badge.code,label:badge.label,description:"",active:true,createdAt:iso,activeGrants:0}],nextAt:null,nextId:null}}]};
  if(sql.startsWith("SELECT platform_heritage.grant_badge"))return {rows:[{result:{ok:true,grantId:uuid2}}]};
  if(sql.startsWith("SELECT platform_heritage.revoke_badge"))return {rows:[{result:{ok:true}}]};
  throw Error("unexpected sql: "+sql);
 }};
}
async function adminServe(pool,actor){
 const app=Fastify({logger:false});
 const audits=[];
 registerHeritageBadgeAdmin(app,pool,async()=>actor,async(db,event,q,a,s)=>{audits.push(event);});
 return {app,audits};
}

test("badge admin requires system-operator and totp/passkey level",async()=>{
 const calls=[];
 const {app}=await adminServe(adminPool(calls,{}),memberActor);
 const res=await app.inject({method:"POST",url:"/heritage/admin/badges",payload:{code:badge.code,label:badge.label,description:""}});
 assert.equal(res.statusCode,403);
 assert.equal(calls.length,0);
 const app2=Fastify({logger:false});
 registerHeritageBadgeAdmin(app2,adminPool([],{}),async()=>null,async()=>{});
 const anon=await app2.inject({method:"GET",url:"/heritage/admin/badges"});
 assert.equal(anon.statusCode,401);
 await app.close();await app2.close();
});

test("badge admin create/list/grant/revoke happy path with audit",async()=>{
 const calls=[];
 const {app,audits}=await adminServe(adminPool(calls,{}),adminActor);
 const created=await app.inject({method:"POST",url:"/heritage/admin/badges",payload:{code:badge.code,label:badge.label,description:"desc"}});
 assert.equal(created.statusCode,200);
 assert.deepEqual(created.json(),{ok:true,id:uuid});
 const list=await app.inject({method:"GET",url:"/heritage/admin/badges?limit=20&active=true"});
 assert.equal(list.statusCode,200);
 assert.equal(isBadgeAdminList(list.json()),true);
 const grant=await app.inject({method:"POST",url:`/heritage/admin/badges/${uuid}/grants`,payload:{publicationId:pubId,note:"首次核定"}});
 assert.equal(grant.statusCode,200);
 assert.deepEqual(grant.json(),{ok:true,grantId:uuid2});
 const revoke=await app.inject({method:"POST",url:`/heritage/admin/badge-grants/${uuid2}/revoke`,payload:{reason:"權利條件變更"}});
 assert.equal(revoke.statusCode,200);
 assert.deepEqual(revoke.json(),{ok:true});
 assert.deepEqual(audits,[],"database owns the transactional audit; no duplicate API audit");
 assert.equal(calls[0][1][2],badge.code);
 assert.equal(calls[0][1][5],created.json().requestId??"req-1");
 await app.close();
});

test("badge admin input validation and SQL error mapping",async()=>{
 const {app}=await adminServe(adminPool([],{}),adminActor);
 const bad1=await app.inject({method:"POST",url:"/heritage/admin/badges",payload:{code:"Bad Code",label:"x",description:""}});
 assert.equal(bad1.statusCode,400);
 const bad2=await app.inject({method:"POST",url:"/heritage/admin/badges",payload:{code:badge.code,label:"x".repeat(121),description:""}});
 assert.equal(bad2.statusCode,400);
 const bad3=await app.inject({method:"POST",url:`/heritage/admin/badges/${uuid}/grants`,payload:{publicationId:"short"}});
 assert.equal(bad3.statusCode,400);
 const bad4=await app.inject({method:"POST",url:`/heritage/admin/badges/${uuid}/grants`,payload:{publicationId:pubId,note:"n".repeat(301)}});
 assert.equal(bad4.statusCode,400);
 const bad5=await app.inject({method:"POST",url:`/heritage/admin/badge-grants/${uuid2}/revoke`,payload:{reason:""}});
 assert.equal(bad5.statusCode,400);
 await app.close();
 const cases=[["admin required",403],["duplicate badge code",409],["badge grant requires approved publication",409],["badge inactive",409],["badge grant required",404],["invalid badge code",400],["limit out of range",400],["invalid reason",400]];
 for(const [msg,status] of cases){
  const map={};map["SELECT platform_heritage.create_badge($1,$2,$3,$4,$5,$6) AS result"]=msg;map["SELECT platform_heritage.grant_badge($1,$2,$3::uuid,$4,$5,$6) AS result"]=msg;map["SELECT platform_heritage.revoke_badge($1,$2,$3::uuid,$4,$5) AS result"]=msg;
  const app2=await adminServe(adminPool([],map),adminActor);
  const res1=await app2.app.inject({method:"POST",url:"/heritage/admin/badges",payload:{code:badge.code,label:badge.label,description:""}});
  const res2=await app2.app.inject({method:"POST",url:`/heritage/admin/badges/${uuid}/grants`,payload:{publicationId:pubId}});
  const res3=await app2.app.inject({method:"POST",url:`/heritage/admin/badge-grants/${uuid2}/revoke`,payload:{reason:"r"}});
  assert.equal(res1.statusCode,status,msg);assert.equal(res2.statusCode,status,msg);assert.equal(res3.statusCode,status,msg);
  await app2.app.close();
 }
});

test("missing badge SQL response fails closed, never fabricates an empty successful response",async()=>{
 const app=await serve({query:async()=>({rows:[]})},registerHeritageIndex);
 try{
  const r=await app.inject({method:"GET",url:`/heritage/publications/${pubId}/badges`});
  assert.equal(r.statusCode,503);assert.equal(r.headers["cache-control"],"no-store");
 }finally{await app.close();}
});
