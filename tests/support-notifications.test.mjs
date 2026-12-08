import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {NOTIFICATION_VERSION,isNotificationId,isNotificationItem,isNotificationInbox,isNotificationMutation,parseNotificationCursor,parseNotificationQuery,notificationCursor,notificationHref} from "../packages/platform-contract/notifications.ts";
import {ATTENTION_VERSION,DEFAULT_ATTENTION,isAttentionPreferences,isAttentionSnapshot,isAttentionUpdate,shouldRing} from "../packages/platform-contract/notification-preferences.ts";
import {registerNotifications} from "../apps/api/src/notifications.ts";
const id="0f8065e1-8cc4-4282-b93b-54ec3fe3f46c",sid="aef8065e-8cc4-4282-b93b-54ec3fe3f46c",at="2026-12-07T11:00:00.000Z";
const owner={id:"h:"+id+":4",event:"support_waiting",category:"support",occurredAt:at,read:false,hidden:false,target:{kind:"support-case",id}};
const staff={...owner,id:"h:"+id+":5",event:"support_member_reply",target:{kind:"support-queue",id}};
const q=parseNotificationQuery({filter:"support"});
const inbox={schemaVersion:NOTIFICATION_VERSION,generation:"rebuild-20261206-1820",scope:"self",total:1,unread:1,latest:notificationCursor(owner),nextCursor:null,query:q,items:[owner]};
test("stable support event IDs support maximum history version and bounded 74-character cursor",()=>{
 const max="h:"+id+":2147483647";assert.ok(isNotificationId(max));assert.equal((at+"~"+max).length,74);assert.deepEqual(parseNotificationCursor(at+"~"+max),{at,id:max});
 for(const value of ["h:"+id+":0","h:"+id+":01","h:"+id+":2147483648","h:"+id.toUpperCase()+":4","h:"+id+":1:extra","h:invalid:1"])assert.equal(isNotificationId(value),false,value);
 assert.ok(isNotificationId("s:1"));assert.ok(isNotificationId("c:22"));assert.ok(isNotificationMutation({action:"readAll",through:at+"~"+max}));
});
test("support event and recipient target stay bound and exclude internal bodies or account metadata",()=>{
 assert.ok(isNotificationItem(owner));assert.ok(isNotificationItem(staff));assert.equal(notificationHref(owner),"/support/cases/"+id);assert.equal(notificationHref(staff),"/cms/support/"+id);
 for(const changed of [{...owner,body:"private case text"},{...owner,event:"note"},{...owner,target:{kind:"support-queue",id}},{...owner,target:{kind:"support-case",id:sid}},{...owner,id:"c:4"},{...staff,event:"support_waiting"},{...staff,target:{kind:"https://bad.invalid",id}}])assert.equal(isNotificationItem(changed),false);
});
test("support category filter preserves snapshot, watermark and pagination invariants",()=>{
 assert.ok(isNotificationInbox(inbox,q));assert.equal(isNotificationInbox({...inbox,schemaVersion:"1.0.0"},q),false);
 assert.equal(isNotificationInbox({...inbox,query:{...q,filter:"system"}},q),false);assert.equal(isNotificationInbox({...inbox,items:[owner,owner],total:2},q),false);
 const one={...q,limit:1};assert.ok(isNotificationInbox({...inbox,query:one,nextCursor:notificationCursor(owner)},one));
 assert.ok(isNotificationMutation({action:"hide",ids:[owner.id]}));assert.equal(isNotificationMutation({action:"read",ids:[owner.id,owner.id]}),false);
});
test("support attention is independent of editorial attention, quiet hours and inbox receipt",()=>{
 const previous="2026-12-07T10:00:00.000Z~s:1",now=Date.parse("2026-12-07T19:00:00+08:00");
 assert.ok(shouldRing(previous,inbox,{...DEFAULT_ATTENTION,editorialAttention:false},now));
 assert.equal(shouldRing(previous,inbox,{...DEFAULT_ATTENTION,supportAttention:false},now),false);
 assert.equal(shouldRing(previous,inbox,{...DEFAULT_ATTENTION,quietEnabled:true,quietStart:"18:00",quietEnd:"22:00"},now),false);
 assert.equal(shouldRing(previous,inbox,null,now),false);assert.equal(shouldRing(null,inbox,DEFAULT_ATTENTION,now),false);
 assert.equal(inbox.unread,1);assert.equal(inbox.items.length,1);
 const security={...inbox,latest:at+"~s:2",items:[{...owner,id:"s:2",event:"login_success",category:"security",target:{kind:"devices",id:null}}]};
 assert.ok(shouldRing(previous,security,{...DEFAULT_ATTENTION,editorialAttention:false,supportAttention:false},now));
});
test("versioned attention contract requires support choice and rejects legacy write shapes",()=>{
 const {supportAttention,...legacy}=DEFAULT_ATTENTION;
 assert.equal(ATTENTION_VERSION,"1.1.0");assert.equal(isAttentionPreferences(legacy),false);assert.equal(isAttentionUpdate({expectedVersion:0,preferences:legacy}),false);
 const current={context:"a".repeat(64),schemaVersion:ATTENTION_VERSION,generation:"rebuild-20261206-1820",scope:"self",version:0,preferences:DEFAULT_ATTENTION};
 assert.ok(isAttentionSnapshot(current));assert.equal(isAttentionSnapshot({...current,schemaVersion:"1.0.0"}),false);assert.equal(isAttentionSnapshot({...current,preferences:{...DEFAULT_ATTENTION,supportAttention:false}}),false);
});
test("support inbox query bounds reject unknown filters and keep cursor round trip exact",()=>{
 for(const bad of [{filter:"cases"},{filter:["support","all"]},{limit:"51"},{limit:"0"},{cursor:"h:"+id+":4"},{cursor:at+"~h:"+id+":0"},{extra:"x"}])assert.equal(parseNotificationQuery(bad),null);
 assert.deepEqual(parseNotificationQuery({filter:"support",limit:"30",cursor:notificationCursor(owner)}),{filter:"support",limit:30,cursor:notificationCursor(owner)});
 assert.deepEqual(parseNotificationQuery({}),{filter:"all",limit:20,cursor:null});
 assert.deepEqual(parseNotificationCursor(notificationCursor(staff)),{at,id:staff.id});
});
test("HTTP support inbox binds authenticated actor and cannot expose invalid event projection",async()=>{
 const app=Fastify({logger:false}),calls=[];let data={total:1,unread:1,latest:inbox.latest,nextCursor:null,items:[owner]};
 registerNotifications(app,{query:async(...args)=>{calls.push(args);return {rows:[{result:data}]};}},async()=>({identity:{id},sessionId:sid}),(req,reply,status,code)=>reply.code(status).send({code,requestId:req.id}));
 try{await app.ready();const r=await app.inject("/member/notifications?filter=support");assert.equal(r.statusCode,200);assert.equal(r.headers["cache-control"],"private, no-store");assert.deepEqual(calls[0][1],[id,sid,"support",20,null,null]);assert.ok(isNotificationInbox(r.json(),q));
  data={...data,items:[{...owner,internal:true}]};assert.equal((await app.inject("/member/notifications?filter=support")).statusCode,503);
 }finally{await app.close();}
});
