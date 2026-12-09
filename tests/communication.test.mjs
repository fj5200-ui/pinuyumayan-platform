import test from "node:test";import assert from "node:assert/strict";
import Fastify from "fastify";
import {isContactPreferences,parseCommunicationQuery,isMessageText,isCommunicationMutation,isCommunicationEnvelope,isCommunicationReceipt} from "../packages/platform-contract/communication.ts";
import {registerCommunication,communicationContext} from "../apps/api/src/communication.ts";
const a="0f8065e1-8cc4-4282-b93b-54ec3fe3f46c",s="aef8065e-8cc4-4282-b93b-54ec3fe3f46c",id="aff8065e-8cc4-4282-b93b-54ec3fe3f46c",context=communicationContext(s),stamp="2026-12-07T08:00:00.000Z";
const prefs={discoverable:false,mode:"invite",shareRead:false},q=parseCommunicationQuery({view:"settings"});
const env=(view,data)=>({schemaVersion:"1.0.0",generation:"rebuild-20261206-1820",scope:"self",context,view,data});
const conv={id,peer:"test-peer",state:"active",direction:"outgoing",updatedAt:stamp,unread:1,canSend:true,blockedBySelf:false};
test("contact consent modes and exact private query, no account override",()=>{assert.ok(isContactPreferences(prefs));assert.equal(isContactPreferences({...prefs,mode:"public"}),false);assert.equal(parseCommunicationQuery({view:"settings",accountId:a}),null);assert.equal(parseCommunicationQuery({view:"thread",id,limit:"31"}),null);assert.ok(parseCommunicationQuery({view:"lookup",handle:"test-peer"}));assert.equal(parseCommunicationQuery({view:"lookup",handle:"admin"}),null);});
test("plain text bounded and client id + session context required",()=>{assert.ok(isMessageText("族語交流\n文字"));assert.equal(isMessageText(" \n"),false);assert.equal(isMessageText("a\u202eb"),false);assert.ok(isCommunicationMutation({context,action:"send",id,clientId:a,text:"測試文字"}));assert.equal(isCommunicationMutation({context,action:"send",id,clientId:a,text:"測試文字",senderId:s}),false);assert.equal(isCommunicationMutation({action:"send",id,clientId:a,text:"測試文字"}),false);});
test("private thread validates identity, cursor and actual send/read status",()=>{const f=parseCommunicationQuery({view:"thread",id});const item={seq:"1",clientId:a,own:true,text:"test",sentAt:stamp,status:"saved"};const v=env("thread",{conversation:conv,items:[item],nextBefore:null});assert.ok(isCommunicationEnvelope(v,f));assert.equal(isCommunicationEnvelope({...v,scope:"public"},f),false);assert.equal(isCommunicationEnvelope(env("thread",{...v.data,items:[{...item,status:"delivered"}]}),f),false);assert.equal(isCommunicationEnvelope(env("thread",{...v.data,items:[item,item]}),f),false);assert.equal(isCommunicationEnvelope(env("thread",{...v.data,conversation:{...conv,peerAccountId:a}}),f),false);});
test("pending, closed and request filters cannot advertise send or another thread",()=>{const f=parseCommunicationQuery({view:"inbox",filter:"requests"});assert.ok(isCommunicationEnvelope(env("inbox",{items:[{...conv,state:"pending",direction:"incoming",canSend:false,unread:0}],nextCursor:null}),f));assert.equal(isCommunicationEnvelope(env("inbox",{items:[conv],nextCursor:null}),f),false);assert.equal(isCommunicationEnvelope(env("inbox",{items:[{...conv,state:"closed"}],nextCursor:null}),parseCommunicationQuery({view:"inbox"})),false);});
async function serve(data,fn,logged=true){const app=Fastify();const calls=[],touches=[];const query=async(...args)=>{if(["BEGIN","COMMIT","ROLLBACK"].includes(args[0])||args[0].startsWith("INSERT INTO identity.audit"))return {rows:[]};calls.push(args);if(data instanceof Error)throw data;return {rows:[{result:data}]};};registerCommunication(app,{query,connect:async()=>({query,release(){}})},async(_r,touch)=>{touches.push(touch);return logged?{identity:{id:a},sessionId:s}:null;},(q,r,status,code)=>r.code(status).send({code,requestId:q.id}));try{await app.ready();await fn(app,calls,touches);}finally{await app.close();}}
test("GET actor and no-store, no idle extension, wrong result fails closed",async()=>{await serve({version:0,ownHandle:null,preferences:prefs},async(app,calls,touches)=>{const r=await app.inject("/member/communication?view=settings");assert.equal(r.statusCode,200);assert.equal(r.headers["cache-control"],"private, no-store");assert.deepEqual(touches,[false]);assert.deepEqual(calls[0][1],[a,s,JSON.stringify(q)]);assert.ok(isCommunicationEnvelope(r.json(),q));});await serve({},async(app)=>assert.equal((await app.inject("/member/communication?view=settings")).statusCode,503));});
test("POST old-session context rejected before DB mutation; matching context exact idempotence receipt",async()=>{const b={context,action:"send",id,clientId:a,text:"測試"};await serve({changed:true,conversationId:id,messageSeq:"12"},async(app,calls,touches)=>{assert.equal((await app.inject({method:"POST",url:"/member/communication",payload:{...b,context:"b".repeat(64)}})).statusCode,409);assert.equal(calls.length,0);const r=await app.inject({method:"POST",url:"/member/communication",payload:b});assert.equal(r.statusCode,200);assert.ok(isCommunicationReceipt(r.json(),b));assert.equal(calls.length,1);assert.equal(touches.every(Boolean),true);assert.deepEqual(JSON.parse(calls[0][1][2]),{action:"send",id,clientId:a,text:"測試"});});await serve({},async(app,calls)=>{assert.equal((await app.inject("/member/communication?view=settings")).statusCode,401);assert.equal(calls.length,0);},false);});

test("inbox search is literal, bounded, optional and checked against every response item",()=>{
 const q=parseCommunicationQuery({view:"inbox",filter:"all",q:"peer"});
 assert.deepEqual(q,{view:"inbox",filter:"all",limit:20,cursor:null,q:"peer"});
 assert.equal(parseCommunicationQuery({view:"inbox",q:"%"}),null);
 assert.equal(parseCommunicationQuery({view:"inbox",q:"a".repeat(33)}),null);
 assert.equal(parseCommunicationQuery({view:"inbox",q:["peer"]}),null);
 assert.equal(parseCommunicationQuery({view:"thread",id,q:"peer"}),null);
 assert.ok(isCommunicationEnvelope(env("inbox",{items:[conv],nextCursor:null}),q));
 assert.equal(isCommunicationEnvelope(env("inbox",{items:[{...conv,peer:"other-member"}],nextCursor:null}),q),false);
});
test("inbox search passes only the authenticated actor and literal query to the DB",async()=>{
 await serve({items:[conv],nextCursor:null},async(app,calls)=>{
  const r=await app.inject("/member/communication?view=inbox&q=peer");
  assert.equal(r.statusCode,200);
  assert.deepEqual(calls[0][1],[a,s,JSON.stringify(parseCommunicationQuery({view:"inbox",q:"peer"}))]);
  assert.equal((await app.inject("/member/communication?view=inbox&q=peer&q=other")).statusCode,400);
  assert.equal((await app.inject("/member/communication?view=inbox&q=%25")).statusCode,400);
  assert.equal(calls.length,1);
 });
});
test("relationship command does not coerce non-string operation values",()=>{
 assert.ok(isCommunicationMutation({context,action:"relationship",handle:"test-peer",operation:"follow"}));
 for(const operation of [["follow"],{toString:()=>"follow"},null,1])
  assert.equal(isCommunicationMutation({context,action:"relationship",handle:"test-peer",operation}),false);
});
