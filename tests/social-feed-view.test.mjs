import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {TOPICS,parseSocialQuery,socialQueryString} from "../packages/platform-contract/social.ts";
import {registerSocial} from "../apps/api/src/social.ts";
const a="0f8065e1-8cc4-4282-b93b-54ec3fe3f46c",s="aef8065e-8cc4-4282-b93b-54ec3fe3f46c",id="e786d210-55b4-4f46-8f0e-cd570fc9c219",at="2026-12-07T09:00:00.000Z";
const entry={id,parentId:null,author:"test-member",own:false,body:"隔離測試文字",topic:"language",audience:"public",commentsEnabled:true,state:"published",version:3,updatedAt:at,publishedAt:at,reviewReason:null,reviewContext:null,likes:1,liked:false,commentCount:2,canComment:true,canReact:true};
const page={post:null,items:[entry],nextCursor:null};
test("community topic tabs map exactly to the eight V2.9 topics",()=>{
 const keys=Object.keys(TOPICS);
 assert.equal(keys.length,8);
 assert.deepEqual([...keys].sort(),["clothing","culture","general","history","language","life","ritual","songs"]);
 for(const k of keys)assert.ok(parseSocialQuery({view:"feed",topic:k}),`topic ${k} must parse`);
 assert.equal(parseSocialQuery({view:"feed",topic:"world"}),null);
});
test("topic tab query round-trips through URL serialization",()=>{
 const q=parseSocialQuery({view:"feed",filter:"latest",topic:"language",limit:"20",cursor:null});
 assert.ok(q);
 const back=parseSocialQuery(Object.fromEntries(new URLSearchParams(socialQueryString(q))));
 assert.deepEqual(back,q);
});
async function run(value,fn){const app=Fastify();const calls=[];
 registerSocial(app,{query:async(...x)=>{calls.push(x);return {rows:[{result:value}]};}},async()=>({identity:{id:a},sessionId:s}),(q,r,status,code)=>r.code(status).send({code,requestId:q.id}));
 try{await app.ready();await fn(app,calls);}finally{await app.close();}}
test("topic tab reaches the database read verbatim",async()=>{
 await run(page,async(app,calls)=>{
  const r=await app.inject("/member/social?view=feed&topic=language");
  assert.equal(r.statusCode,200);
  const sent=JSON.parse(calls[0][1][2]);
  assert.equal(sent.topic,"language");
  assert.equal(r.json().data.items[0].commentCount,2);
 });
 await run(page,async app=>{
  assert.equal((await app.inject("/member/social?view=feed&topic=world")).statusCode,400);
 });
});
