import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerIdentityPasskey,completePasskeyLogin} from "../apps/api/src/identity-passkey.ts";

// eng-14-03 Passkey 登入完成原子路徑契約測試（in-memory SQL adapter，非資料庫或實體驗證器測試）。
// 覆蓋：計數器單調性、挑戰一次性消費、計數器樂觀鎖、Session 原子建立與整體回滾。
function clientFixture(state){
 const events=[];
 const client={
  query:async(sql,args)=>{
   events.push(sql.trim().split(/\s+/)[0]);
   if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK")return {rowCount:0,rows:[]};
   if(sql.startsWith("DELETE FROM identity.passkey_challenges")){
    if(state.challengeGone||!state.challenges.has(args[0]))return {rowCount:0,rows:[]};
    state.challenges.delete(args[0]);
    return {rowCount:1,rows:[{account_id:args[1]}]};
   }
   if(sql.startsWith("UPDATE identity.passkey_credentials")){
    if(state.counterRace)return {rowCount:0,rows:[]};
    return {rowCount:1,rows:[{id:args[0]}]};
   }
   if(sql.startsWith("INSERT INTO identity.sessions")){
    state.sessions.push({account:args[0]});
    return {rowCount:1,rows:[{id:"session-1",expiresAt:"2030-01-01T00:00:00+08:00"}]};
   }
   throw Error("unexpected tx SQL: "+sql);
  },
  release:()=>{state.released+=1;}
 };
 return {pool:{connect:async()=>client},events,state};
}
const base={accountId:"acct-1",credentialRowId:"cred-1",challenge:"c".repeat(43),token:"t".repeat(43)};

test("passkey login completion writes counter and session atomically in one transaction",async()=>{
 const {pool,events,state}=clientFixture({challenges:new Set([base.challenge]),sessions:[],released:0});
 const done=await completePasskeyLogin(pool,{...base,prevCounter:5,newCounter:9});
 assert.equal(done.ok,true);
 assert.equal(state.sessions.length,1);
 assert.equal(state.released,1);
 assert.deepEqual(events,["BEGIN","DELETE","UPDATE","INSERT","COMMIT"]);
});
test("counter not advancing is rejected before any transaction starts (clone guard)",async()=>{
 const {pool,events,state}=clientFixture({challenges:new Set([base.challenge]),sessions:[],released:0});
 const same=await completePasskeyLogin(pool,{...base,prevCounter:5,newCounter:5});
 const stale=await completePasskeyLogin(pool,{...base,prevCounter:9,newCounter:3});
 assert.equal(same.ok,false);assert.equal(same.reason,"counter-not-advancing");
 assert.equal(stale.ok,false);assert.equal(stale.reason,"counter-not-advancing");
 assert.deepEqual(events,[]);
 assert.equal(state.sessions.length,0);
});
test("zero-counter credentials (both zero) remain allowed",async()=>{
 const {pool,events,state}=clientFixture({challenges:new Set([base.challenge]),sessions:[],released:0});
 const done=await completePasskeyLogin(pool,{...base,prevCounter:0,newCounter:0});
 assert.equal(done.ok,true);
 assert.deepEqual(events,["BEGIN","DELETE","UPDATE","INSERT","COMMIT"]);
});
test("missing or expired challenge rolls back and creates no session",async()=>{
 const {pool,events,state}=clientFixture({challenges:new Set(),sessions:[],released:0});
 const done=await completePasskeyLogin(pool,{...base,prevCounter:1,newCounter:2});
 assert.equal(done.ok,false);assert.equal(done.reason,"challenge-missing-or-expired");
 assert.equal(state.sessions.length,0);
 assert.equal(state.released,1);
 assert.ok(events.includes("ROLLBACK"));
 assert.ok(!events.includes("COMMIT"));
});
test("concurrent counter race rolls back and creates no session",async()=>{
 const {pool,events,state}=clientFixture({challenges:new Set([base.challenge]),sessions:[],released:0,counterRace:true});
 const done=await completePasskeyLogin(pool,{...base,prevCounter:1,newCounter:2});
 assert.equal(done.ok,false);assert.equal(done.reason,"counter-race");
 assert.equal(state.sessions.length,0);
 assert.ok(events.includes("ROLLBACK"));
 assert.ok(!events.includes("COMMIT"));
});
test("failed authentication verification denies login and preserves the challenge for its TTL",async()=>{
 const app=Fastify();
 const id="7c9e6679-7425-40de-944b-e07fc1f90ae7";
 const challenge="A".repeat(43);
 const clientDataJSON=Buffer.from(JSON.stringify({challenge})).toString("base64url");
 const state={challenges:new Set([challenge]),sessions:[],released:0};
 const pool={
  query:async(sql)=>{
   if(sql.startsWith("SELECT id FROM identity.accounts"))return {rows:[{id}]};
   if(sql.startsWith("SELECT id,credential_id,public_key,sign_count,transports FROM identity.passkey_credentials"))
    return {rows:[{id:"cred-1",credential_id:"a".repeat(43),public_key:"AAAA",sign_count:0,transports:[]}]};
   throw Error("unexpected SQL in fixture: "+sql.slice(0,60));
  },
  connect:async()=>({query:async(sql)=>{
   if(sql==="BEGIN"||sql==="COMMIT"||sql==="ROLLBACK")return {rowCount:0,rows:[]};
   throw Error("unexpected tx SQL: "+sql.slice(0,60));
  },release:()=>{state.released+=1;}})
 };
 try{
  await registerIdentityPasskey(app,pool,async()=>({identity:{id},sessionId:"fixture-session"}),async()=>{});
  const res=await app.inject({method:"POST",url:"/login/passkey",payload:{identifier:"fixture@example.invalid",
   credential:{id:"a".repeat(43),rawId:"a".repeat(43),type:"public-key",
    response:{clientDataJSON,authenticatorData:"AAAA",signature:"AAAA",userHandle:null}}}});
  assert.equal(res.statusCode,401);
  assert.equal(res.json().code,"passkey-login-denied");
  assert.ok(state.challenges.has(challenge),"challenge must not be burned by a failed verification");
  assert.equal(state.sessions.length,0);
 }finally{await app.close();}
});
