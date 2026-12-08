import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerIdentityPasskey,completePasskeyLogin} from "../apps/api/src/identity-passkey.ts";

// Adapter contract tests; real SQL atomicity is independently exercised in the DB fixture.
const base={accountId:"acct-1",credentialRowId:"cred-1",challenge:"c".repeat(43),token:"t".repeat(43)};
function completionFixture(result){
 const calls=[];
 return {calls,pool:{query:async(sql,args)=>{calls.push([sql,args]);return {rows:[{result}]};}}};
}
test("passkey completion delegates to one locked database function and returns database expiry",async()=>{
 const success={ok:true,sessionId:"session-1",expiresAt:"2030-01-01T00:00:00+08:00"};
 const {pool,calls}=completionFixture(success);
 assert.deepEqual(await completePasskeyLogin(pool,{...base,prevCounter:5,newCounter:9}),success);
 assert.equal(calls.length,1);
 assert.match(calls[0][0],/SELECT identity\.complete_passkey_login/);
 assert.deepEqual(calls[0][1].slice(0,5),[base.accountId,base.credentialRowId,5,9,base.challenge]);
 assert.match(calls[0][1][5],/^[a-f0-9]{64}$/);
 assert.notEqual(calls[0][1][5],base.token);
});
test("invalid or non-advancing counters never invoke completion",async()=>{
 const {pool,calls}=completionFixture(undefined);
 for(const [prevCounter,newCounter] of [[5,5],[9,3],[-1,1],[0,NaN],[0,4294967296],[0,1.1]]){
  assert.deepEqual(await completePasskeyLogin(pool,{...base,prevCounter,newCounter}),{ok:false,reason:"counter-not-advancing"});
 }
 assert.equal(calls.length,0);
});
test("zero counters remain supported by the atomic database path",async()=>{
 const {pool,calls}=completionFixture({ok:true,sessionId:"session-1",expiresAt:"2030-01-01T00:00:00Z"});
 assert.equal((await completePasskeyLogin(pool,{...base,prevCounter:0,newCounter:0})).ok,true);
 assert.equal(calls.length,1);
});
test("database denials propagate without constructing a successful receipt",async()=>{
 for(const reason of ["challenge-missing-or-expired","counter-race","account-inactive"]){
  const {pool,calls}=completionFixture({ok:false,reason});
  assert.deepEqual(await completePasskeyLogin(pool,{...base,prevCounter:1,newCounter:2}),{ok:false,reason});
  assert.equal(calls.length,1);
 }
});
test("missing or malformed database receipt is rejected",async()=>{
 for(const result of [undefined,{ok:true,sessionId:"session-1"},{ok:true,sessionId:"session-1",expiresAt:"bad"}]){
  const {pool}=completionFixture(result);
  await assert.rejects(completePasskeyLogin(pool,{...base,prevCounter:1,newCounter:2}),/invalid passkey completion receipt/);
 }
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
