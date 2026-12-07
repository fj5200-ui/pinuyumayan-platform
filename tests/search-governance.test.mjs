import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerSearchGovernance} from "../apps/api/src/search-governance.ts";
import {isSearchGovernance} from "../packages/platform-contract/search-governance.ts";
import {SEARCH_TYPES} from "../packages/platform-contract/search.ts";
const kinds=Object.keys(SEARCH_TYPES).map(kind=>({kind,publicCount:1,pendingAliases:0,effectiveAliases:0,deniedOrRevokedAliases:0}));
const data={kinds};
const actor={identity:{id:"fixture-account",level:"totp",grants:[{role:"member",scope:"self"},{role:"system-operator",scope:"system"}]},sessionId:"fixture-session"};
const fail=(q,r,status,code)=>r.code(status).send({code,requestId:q.id});
async function withApp(current,db,fn){
 const app=Fastify();const calls=[];registerSearchGovernance(app,{query:async(...a)=>{calls.push(a);if(db instanceof Error)throw db;return {rows:[{result:db}]};}},async()=>current,fail);
 try{await fn(app,calls);}finally{await app.close();}
}
test("system governance uses current session, exact projection and private no-store",async()=>withApp(actor,data,async(app,calls)=>{
 const r=await app.inject("/search-governance");assert.equal(r.statusCode,200);assert.equal(r.headers["cache-control"],"private, no-store");assert.ok(isSearchGovernance(r.json()));assert.deepEqual(calls[0][1],["fixture-account","fixture-session"]);
}));
test("unauthenticated, weak, scoped content and unsupported query cannot read governance",async()=>{
 for(const [a,status,path] of [[null,401,""],[{...actor,identity:{...actor.identity,level:"password"}},403,""],[{...actor,identity:{...actor.identity,grants:[{role:"member",scope:"self"},{role:"content-editor",scope:"news"}]}},403,""],[actor,400,"?scope=news"]])await withApp(a,data,async(app,calls)=>{const r=await app.inject("/search-governance"+path);assert.equal(r.statusCode,status);assert.equal(calls.length,0);});
});
test("database role revocation and malformed or private projection fail closed",async()=>{
 await withApp(actor,Object.assign(Error("private details"),{code:"42501"}),async app=>assert.equal((await app.inject("/search-governance")).statusCode,403));
 for(const value of [{...data,secret:"private"}, {kinds:[...kinds.slice(0,-1),kinds[0]]},{kinds:kinds.map((k,i)=>i? k:{...k,publicCount:-1})}])await withApp(actor,value,async app=>{const r=await app.inject("/search-governance");assert.equal(r.statusCode,503);assert.equal(r.json().kinds,undefined);});
});

import {safeReturnTo} from "../packages/platform-contract/identity.ts";
test("governance login return route is exact and local",()=>{assert.equal(safeReturnTo("/cms/search"),"/cms/search");for(const x of ["//evil.example/cms/search","/cms/search?next=//evil.example","/cms/search/../system"])assert.equal(safeReturnTo(x),"/member");});
