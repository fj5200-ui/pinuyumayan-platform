import Fastify from "fastify";
import {registerNotificationsRealtime} from "../apps/api/src/notifications-realtime.ts";
import test from "node:test";import assert from "node:assert/strict";
import {isNotificationPoll,isUnreadCount,isPushTokenInput,isPushDeviceList,isPushReceipt,isPushRevokeReceipt} from "../packages/platform-contract/notifications.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
const base={schemaVersion:"1.1.0",generation:GENERATION,scope:"self"};
const ev=(id,at="2026-12-08T02:00:00.123Z",event="publish")=>({id,event,category:event.startsWith("support")?"support":"system",occurredAt:at,read:false,hidden:false,target:{kind:"news",id:"7c9e6679-7425-40de-944b-e07fc1f90ae7"}});
const CUR_A="2026-12-08T02:00:00.123Z~c:12";
const CUR_B="2026-12-08T02:00:05.456Z~c:13";
test("notification poll receipt contract",()=>{
 assert.equal(isNotificationPoll({...base,unread:2,latest:CUR_B,events:[ev("c:12","2026-12-08T02:00:00.123Z"),ev("c:13","2026-12-08T02:00:05.456Z")],nextCursor:CUR_B}),true);
 assert.equal(isNotificationPoll({...base,unread:0,latest:null,events:[],nextCursor:null}),true);
 assert.equal(isNotificationPoll({...base,unread:1,latest:CUR_B,events:[ev("c:13","2026-12-08T02:00:05.456Z")],nextCursor:CUR_B}),true);
 assert.equal(isNotificationPoll({...base,unread:-1,latest:null,events:[],nextCursor:null}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:null,events:[ev("c:13","2026-12-08T02:00:05.456Z")],nextCursor:CUR_B}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:CUR_B,events:[ev("c:13","2026-12-08T02:00:05.456Z"),ev("c:12","2026-12-08T02:00:06.456Z")],nextCursor:CUR_B}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:CUR_B,events:[ev("c:13")],nextCursor:null}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:CUR_B,events:[ev("c:13")],nextCursor:CUR_A}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:CUR_B,events:[],nextCursor:CUR_B}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:CUR_B,events:[ev("c:13")],extra:1}),false);
 assert.equal(isNotificationPoll({...base,scope:"other",unread:0,latest:null,events:[],nextCursor:null}),false);
 assert.equal(isNotificationPoll(null),false);
});
test("unread count receipt contract",()=>{
 assert.equal(isUnreadCount({...base,unread:3}),true);
 assert.equal(isUnreadCount({...base,unread:0}),true);
 assert.equal(isUnreadCount({...base,unread:"3"}),false);
 assert.equal(isUnreadCount({...base,unread:3,extra:1}),false);
 assert.equal(isUnreadCount({schemaVersion:"1.0.0",generation:GENERATION,scope:"self",unread:3}),false);
 assert.equal(isUnreadCount(null),false);
});
test("push token input contract",()=>{
 const tok="f".repeat(152);
 assert.equal(isPushTokenInput({token:tok,platform:"android"}),true);
 assert.equal(isPushTokenInput({token:tok,platform:"ios",label:"主打瓦裡置"}),true);
 assert.equal(isPushTokenInput({token:tok,platform:"web"}),true);
 assert.equal(isPushTokenInput({token:"short",platform:"android"}),false);
 assert.equal(isPushTokenInput({token:"x".repeat(4097),platform:"android"}),false);
 assert.equal(isPushTokenInput({token:tok,platform:"blackberry"}),false);
 assert.equal(isPushTokenInput({token:tok,platform:"android",label:"  "} ),false);
 assert.equal(isPushTokenInput({token:tok,platform:"android",label:"a\nb"}),false);
 assert.equal(isPushTokenInput({token:tok,platform:"android",extra:1}),false);
 assert.equal(isPushTokenInput({token:123,platform:"android"}),false);
 assert.equal(isPushTokenInput(null),false);
});
test("push device list receipt contract",()=>{
 const d={platform:"android",label:"主打瓦裡置",tokenHash:"abcdef0123456789",registeredAt:"2026-12-08T02:00:00.123Z",lastSeenAt:"2026-12-08T03:00:00.123Z"};
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:[d]}),true);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:[{...d,label:null}]}),true);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:[{...d,tokenHash:"FULLHASH"}]}),false);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:[{...d,platform:"winphone"}]}),false);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:new Array(9).fill(d)}),false);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:[{...d,registeredAt:"bad"}]}),false);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION,devices:[]}),true);
 assert.equal(isPushDeviceList({schemaVersion:"1.1.0",generation:GENERATION}),false);
});
test("push receipt contracts",()=>{
 assert.equal(isPushReceipt({schemaVersion:"1.1.0",generation:GENERATION,registered:3}),true);
 assert.equal(isPushReceipt({schemaVersion:"1.1.0",generation:GENERATION,registered:9}),false);
 assert.equal(isPushReceipt({schemaVersion:"1.1.0",generation:GENERATION,scope:"self",registered:3}),false);
 assert.equal(isPushRevokeReceipt({schemaVersion:"1.1.0",generation:GENERATION,revoked:1}),true);
 assert.equal(isPushRevokeReceipt({schemaVersion:"1.1.0",generation:GENERATION,revoked:0}),true);
 assert.equal(isPushRevokeReceipt({schemaVersion:"1.1.0",generation:GENERATION,revoked:-1}),false);
});

test("support poll receipt requires visible unique events and a canonical cursor",()=>{
 const id="h:7c9e6679-7425-40de-944b-e07fc1f90ae7:4";
 const item={id,event:"support_waiting",category:"support",occurredAt:"2026-12-08T02:00:00.123Z",read:false,hidden:false,target:{kind:"support-case",id:"7c9e6679-7425-40de-944b-e07fc1f90ae7"}};
 const cur=item.occurredAt+"~"+id;
 const receipt={...base,unread:1,latest:cur,events:[item],nextCursor:cur};
 assert.equal(isNotificationPoll(receipt),true);
 assert.equal(isNotificationPoll({...receipt,events:[{...item,hidden:true}]}),false);
 const newer={...item,occurredAt:"2026-12-08T02:00:01.123Z"};
 assert.equal(isNotificationPoll({...receipt,events:[item,newer],latest:newer.occurredAt+"~"+id,nextCursor:newer.occurredAt+"~"+id}),false);
 assert.equal(isNotificationPoll({...base,unread:1,latest:null,events:[],nextCursor:null}),false);
});

test("poll HTTP route validates scope, query and support-cursor page bounds",async()=>{
 const app=Fastify({logger:false});
 const account="7c9e6679-7425-40de-944b-e07fc1f90ae7";
 const session="9c9e6679-7425-40de-944b-e07fc1f90ae7";
 const first={id:"h:"+account+":4",event:"support_waiting",category:"support",occurredAt:"2026-12-08T02:00:00.123Z",read:false,hidden:false,target:{kind:"support-case",id:account}};
 const second={...first,id:"h:"+account+":6",event:"support_reply"};
 const firstCur=first.occurredAt+"~"+first.id,secondCur=second.occurredAt+"~"+second.id;
 let value={unread:2,latest:secondCur,events:[second],nextCursor:secondCur};
 let logged=true;const calls=[];
 registerNotificationsRealtime(app,{query:async(...args)=>{calls.push(args);return {rows:[{result:value}]};}},async(_req,touch)=>{assert.equal(touch,false);return logged?{identity:{id:account},sessionId:session}:null;},(q,r,status,code)=>r.code(status).send({code,requestId:q.id}));
 const path="/member/notifications/poll";
 try{
  for(const query of ["?limit=1e0","?limit=01","?limit=1&limit=2","?limit=51","?unknown=1","?after=bad","?after=x&after=y"])
   assert.equal((await app.inject(path+query)).statusCode,400);
  assert.equal(calls.length,0);
  logged=false;assert.equal((await app.inject(path)).statusCode,401);assert.equal(calls.length,0);logged=true;
  const query="?limit=1&after="+encodeURIComponent(firstCur);
  const r=await app.inject(path+query);
  assert.equal(r.statusCode,200);assert.equal(r.headers["cache-control"],"private, no-store");
  assert.deepEqual(calls[0][1],[account,session,first.occurredAt,first.id,1]);
  assert.equal(r.json().nextCursor,secondCur);
  value={unread:2,latest:secondCur,events:[first],nextCursor:firstCur};
  assert.equal((await app.inject(path+query)).statusCode,503);
  value={unread:2,latest:secondCur,events:[first,second],nextCursor:secondCur};
  assert.equal((await app.inject(path+"?limit=1")).statusCode,503);
 }finally{await app.close();}
});
