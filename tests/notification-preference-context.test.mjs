import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerNotificationPreferences} from "../apps/api/src/notification-preferences.ts";
import {communicationContext} from "../apps/api/src/communication.ts";
import {ATTENTION_VERSION,DEFAULT_ATTENTION,isAttentionSnapshot,isAttentionUpdate} from "../packages/platform-contract/notification-preferences.ts";
const A="0f8065e1-8cc4-4282-b93b-54ec3fe3f46c",B="0f8065e2-8cc4-4282-b93b-54ec3fe3f46c",SA="aef8065e-8cc4-4282-b93b-54ec3fe3f46c",SB="bef8065e-8cc4-4282-b93b-54ec3fe3f46c";
const row={schemaVersion:ATTENTION_VERSION,generation:"rebuild-20261206-1820",scope:"self",version:0,preferences:DEFAULT_ATTENTION};
const actorA={identity:{id:A},sessionId:SA},actorB={identity:{id:B},sessionId:SB};
async function fixture(fn){
 const rows=new Map([A,B].map(a=>[a,{...row,preferences:{...DEFAULT_ATTENTION}}])),queries=[],touches=[];let current=actorA,override=null;
 const app=Fastify({logger:false});registerNotificationPreferences(app,{query:async(sql,args)=>{queries.push([sql,args]);const a=args[0];if(sql.includes("save_preferences")){assert.equal(rows.get(a).version,args[2]);rows.set(a,{...rows.get(a),version:args[2]+1,preferences:JSON.parse(args[3])});}return {rows:[{result:rows.get(a)}]};}},async(q,touch)=>{touches.push(touch);return override?override(touch):current;},(q,r,status,code)=>r.code(status).send({code,requestId:q.id}));
 try{await app.ready();await fn({app,rows,queries,touches,setActor:a=>{current=a;},setOverride:f=>{override=f;}});}finally{await app.close();}
}
test("GET binds preference snapshot to current opaque session context without extending idle time",async()=>fixture(async({app,queries,touches})=>{
 const r=await app.inject("/member/notification-preferences");assert.equal(r.statusCode,200);assert.equal(r.json().context,communicationContext(SA));assert.ok(isAttentionSnapshot(r.json()));assert.deepEqual(touches,[false]);assert.deepEqual(queries[0][1],[A,SA]);assert.equal(r.headers["cache-control"],"private, no-store");
}));
test("cross-tab account switch rejects A draft under B same-version session before touching or writing",async()=>fixture(async({app,rows,queries,touches,setActor})=>{
 const old=(await app.inject("/member/notification-preferences")).json();setActor(actorB);queries.length=0;touches.length=0;
 const r=await app.inject({method:"POST",url:"/member/notification-preferences",payload:{context:old.context,expectedVersion:old.version,preferences:{...old.preferences,supportAttention:false}}});
 assert.equal(r.statusCode,409);assert.equal(r.json().code,"SESSION_CHANGED");assert.equal(queries.length,0);assert.deepEqual(touches,[false]);assert.deepEqual(rows.get(A),row);assert.deepEqual(rows.get(B),row);
}));
test("same member re-login also invalidates previous session draft",async()=>fixture(async({app,queries,touches,setActor})=>{
 setActor({...actorA,sessionId:SB});const r=await app.inject({method:"POST",url:"/member/notification-preferences",payload:{context:communicationContext(SA),expectedVersion:0,preferences:DEFAULT_ATTENTION}});
 assert.equal(r.statusCode,409);assert.equal(r.json().code,"SESSION_CHANGED");assert.equal(queries.length,0);assert.deepEqual(touches,[false]);
}));
test("fresh B snapshot saves only B preferences and returns matching context",async()=>fixture(async({app,rows,queries,touches,setActor})=>{
 setActor(actorB);const fresh=(await app.inject("/member/notification-preferences")).json();queries.length=0;touches.length=0;
 const desired={...fresh.preferences,supportAttention:false};const r=await app.inject({method:"POST",url:"/member/notification-preferences",payload:{context:fresh.context,expectedVersion:fresh.version,preferences:desired}});
 assert.equal(r.statusCode,200);assert.equal(r.json().context,fresh.context);assert.equal(r.json().version,1);assert.deepEqual(rows.get(A),row);assert.deepEqual(rows.get(B).preferences,desired);assert.deepEqual(touches,[false,true]);assert.equal(queries.length,1);assert.equal(queries[0][1][0],B);
}));
test("missing or malformed context is rejected before actor and database access",async()=>fixture(async({app,queries,touches})=>{
 for(const context of [undefined,"",SA,"A".repeat(64),"a".repeat(63)]){
  const r=await app.inject({method:"POST",url:"/member/notification-preferences",payload:{...(context===undefined?{}:{context}),expectedVersion:0,preferences:DEFAULT_ATTENTION}});assert.equal(r.statusCode,400);
 }
 assert.equal(queries.length,0);assert.equal(touches.length,0);assert.equal(isAttentionUpdate({expectedVersion:0,preferences:DEFAULT_ATTENTION}),false);assert.equal(isAttentionSnapshot(row),false);
}));
test("session revoked or changed during revalidation never reaches preference SQL",async()=>fixture(async({app,queries,setOverride})=>{
 const payload={context:communicationContext(SA),expectedVersion:0,preferences:DEFAULT_ATTENTION};
 setOverride(touch=>touch?null:actorA);assert.equal((await app.inject({method:"POST",url:"/member/notification-preferences",payload})).statusCode,401);
 setOverride(touch=>touch?actorB:actorA);const changed=await app.inject({method:"POST",url:"/member/notification-preferences",payload});assert.equal(changed.statusCode,409);assert.equal(changed.json().code,"SESSION_CHANGED");assert.equal(queries.length,0);
}));
