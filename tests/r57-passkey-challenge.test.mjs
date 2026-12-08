import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {registerIdentityPasskey} from "../apps/api/src/identity-passkey.ts";

// Use actual WebAuthn options generator and Fastify routes with an in-memory SQL adapter.
// This is a route/unit contract test, not a database or physical authenticator test.
test("register and login store the exact server-generated challenge returned to the client",async()=>{
 const app=Fastify();
 const id="7c9e6679-7425-40de-944b-e07fc1f90ae7";
 const captured=[];
 const pool={query:async(sql,args)=>{
  if(sql.startsWith("SELECT count(*)::int AS n FROM identity.passkey_challenges"))return {rows:[{n:0}]};
  if(sql.startsWith("SELECT credential_id,transports FROM identity.passkey_credentials"))return {rows:[{credential_id:"a".repeat(43),transports:[]}]};
  if(sql.startsWith("SELECT id FROM identity.accounts"))return {rows:[{id}]};
  if(sql.startsWith("INSERT INTO identity.passkey_challenges")){captured.push(args);return {rowCount:1,rows:[]};}
  throw Error("unexpected SQL in fixture");
 }};
 try{
  await registerIdentityPasskey(app,pool,async()=>({identity:{id},sessionId:"fixture-session"}),async()=>{});
  const reg=await app.inject({method:"POST",url:"/register/passkey/options"});
  assert.equal(reg.statusCode,200);
  const login=await app.inject({method:"POST",url:"/login/passkey/options",payload:{identifier:"fixture@example.invalid"}});
  assert.equal(login.statusCode,200);
  assert.deepEqual(captured,[[reg.json().challenge,id,"register"],[login.json().challenge,id,"login"]]);
  assert.notEqual(reg.json().challenge,login.json().challenge);
  assert.match(reg.json().challenge,/^[A-Za-z0-9_-]{32,256}$/);
 }finally{await app.close();}
});
test("malformed registration client data fails as 400 before database challenge consumption",async()=>{
 const app=Fastify();
 let queries=0;
 try{
  await registerIdentityPasskey(app,{query:async()=>{queries++;throw Error("unexpected DB query");}},async()=>({identity:{id:"fixture"},sessionId:"fixture-session"}),async()=>{});
  const response=await app.inject({method:"POST",url:"/register/passkey",payload:{credential:{id:"a".repeat(43),response:{clientDataJSON:"not-json",attestationObject:"x"}}}});
  assert.equal(response.statusCode,400);
  assert.equal(queries,0);
 }finally{await app.close();}
});
