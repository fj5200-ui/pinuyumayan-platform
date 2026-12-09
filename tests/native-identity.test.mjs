import test from "node:test";
import assert from "node:assert/strict";
import {createPlatformApi} from "../apps/api/src/request-boundary.ts";
import {registerNativeIdentity} from "../apps/api/src/identity-native.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
import {nativeSession,isNativeSession,isNativeLogin,isNativePasswordLogin} from "../packages/platform-contract/native-identity.ts";
const identity={id:"ab8da9a2-c4b5-41f6-a8e7-dbeadca21117",displayName:"Native fixture",level:"password",grants:[{role:"member",scope:"self"}],expiresAt:"2026-12-09T16:00:00.000Z",validationOnly:true};
const sessionId="bb8da9a2-c4b5-41f6-a8e7-dbeadca21117",token="a".repeat(43),body={identifier:"native@validation.invalid",password:"validation-password-123"};
const headers={"x-pinu-generation":GENERATION};
async function fixture(t,overrides={}){
 const app=createPlatformApi(),calls={login:0,actor:0,logout:0};
 const h={fail:(q,r,status,code)=>r.code(status).send({code,requestId:q.id}),
 login:async(q,r,native)=>{calls.login++;assert.equal(native,true);return {...nativeSession(identity,sessionId),token};},
 actor:async q=>{calls.actor++;return {identity,sessionId};},
 logout:async()=>{calls.logout++;return {ok:true};},...overrides};
 await app.register(async a=>registerNativeIdentity(a,h),{prefix:"/api/v1/native/identity"});
 await app.ready();t.after(()=>app.close());return {app,calls};
}
function check(r,status,code){
 assert.equal(r.statusCode,status);assert.match(r.headers["cache-control"],/private, no-store/);
 assert.equal(r.headers["access-control-allow-origin"],undefined);assert.equal(r.headers["set-cookie"],undefined);
 if(code){const v=r.json();assert.equal(v.code,code);assert.match(v.requestId,/^[0-9a-f-]{36}$/);assert.deepEqual(Object.keys(v).sort(),["code","requestId"]);}
}
test("native login and session receipts reject scope/version/credential confusion",()=>{
 const s=nativeSession(identity,sessionId),l={...s,token};
 assert.ok(isNativeSession(s));assert.ok(isNativeLogin(l));
 for(const bad of [{...s,token},{...s,generation:"wrong"},{...s,sessionId:token},{...s,identity:{...identity,validationOnly:false}},{...s,identity:{...identity,token}}])assert.equal(isNativeSession(bad),false);
 for(const bad of [{...l,token:"x"},{...l,role:"admin"},{...l,schemaVersion:"2.0.0"}])assert.equal(isNativeLogin(bad),false);
 assert.ok(isNativePasswordLogin(body));assert.ok(isNativePasswordLogin({...body,otp:"123456"}));
 for(const bad of [{identifier:body.identifier,recoveryCode:"2345-6789"},{...body,sessionId},{...body,password:"short"},{...body,otp:"12345"}])assert.equal(isNativePasswordLogin(bad),false);
});
test("password/TOTP native login delegates only the exact bounded credential body",async t=>{
 const {app,calls}=await fixture(t);
 const r=await app.inject({method:"POST",url:"/api/v1/native/identity/login",headers,payload:body});
 check(r,200);assert.ok(isNativeLogin(r.json()));assert.equal(calls.login,1);assert.equal(calls.actor,0);
});
test("browser ambient credentials and BFF secrets never reach native handlers",async t=>{
 const {app,calls}=await fixture(t);
 for(const [name,value] of Object.entries({cookie:"pinu_session="+token,origin:"https://beta.pinuyumayan.tw","sec-fetch-site":"same-origin","sec-fetch-dest":"empty","sec-fetch-user":"?1","x-pinu-bff-key":"b".repeat(64)})){
  check(await app.inject({method:"POST",url:"/api/v1/native/identity/login",headers:{...headers,[name]:value},payload:body}),403,"FORBIDDEN");
  check(await app.inject({method:"GET",url:"/api/v1/native/identity/me",headers:{...headers,authorization:"Bearer "+token,[name]:value}}),403,"FORBIDDEN");
 }
 assert.deepEqual(calls,{login:0,actor:0,logout:0});
});
test("query credentials and incompatible generation fail before authentication",async t=>{
 const {app,calls}=await fixture(t);
 check(await app.inject({method:"POST",url:"/api/v1/native/identity/login?token="+token,headers,payload:body}),400,"INVALID_QUERY");
 for(const h of [{},{"x-pinu-generation":"wrong"}])check(await app.inject({method:"POST",url:"/api/v1/native/identity/login",headers:h,payload:body}),409,"GENERATION_MISMATCH");
 assert.equal(calls.login,0);
});
test("recovery/login bearer injection and oversized payloads are refused",async t=>{
 const {app,calls}=await fixture(t);
 for(const payload of [{identifier:body.identifier,recoveryCode:"2345-6789"},{...body,actorId:identity.id}]){
  check(await app.inject({method:"POST",url:"/api/v1/native/identity/login",headers,payload}),400,"INVALID_INPUT");
 }
 check(await app.inject({method:"POST",url:"/api/v1/native/identity/login",headers:{...headers,authorization:"Bearer "+token},payload:body}),400,"INVALID_INPUT");
 check(await app.inject({method:"POST",url:"/api/v1/native/identity/login",headers,payload:{...body,password:"x".repeat(9000)}}),413,"PAYLOAD_TOO_LARGE");
 assert.equal(calls.login,0);
});
test("me requires an exact opaque bearer and never returns it",async t=>{
 const {app,calls}=await fixture(t);
 for(const authorization of [undefined,"Basic "+token,"Bearer short","bearer "+token,"Bearer "+token+" "]){
  check(await app.inject({method:"GET",url:"/api/v1/native/identity/me",headers:{...headers,...(authorization?{authorization}:{})}}),401,"AUTH_REQUIRED");
 }
 const r=await app.inject({method:"GET",url:"/api/v1/native/identity/me",headers:{...headers,authorization:"Bearer "+token,"sec-fetch-mode":"cors"}});
 check(r,200);assert.ok(isNativeSession(r.json()));assert.equal(calls.actor,1);assert.equal(r.body.includes(token),false);
});
test("unknown or revoked sessions fail closed without identity data",async t=>{
 const {app}=await fixture(t,{actor:async()=>null});
 check(await app.inject({method:"GET",url:"/api/v1/native/identity/me",headers:{...headers,authorization:"Bearer "+token}}),401,"AUTH_REQUIRED");
});
test("logout accepts only an authenticated empty object and delegates revocation",async t=>{
 const {app,calls}=await fixture(t);
 const h={...headers,authorization:"Bearer "+token};
 for(const payload of [{sessionId},[],null])check(await app.inject({method:"POST",url:"/api/v1/native/identity/logout",headers:h,payload}),400,"INVALID_INPUT");
 check(await app.inject({method:"POST",url:"/api/v1/native/identity/logout",headers:h,payload:{}}),200);
 assert.equal(calls.logout,1);
});
test("native scope cannot access Web-only registration recovery CMS or Passkey",async t=>{
 const {app,calls}=await fixture(t);
 for(const path of ["/register","/sessions","/cms/system","/account/recovery/generate","/passkey/login/options"]){
  const r=await app.inject({method:"POST",url:"/api/v1/native/identity"+path,headers,payload:{}});
  assert.equal(r.statusCode,404);assert.equal(r.json().code,"NOT_FOUND");
 }
 assert.deepEqual(calls,{login:0,actor:0,logout:0});
});
