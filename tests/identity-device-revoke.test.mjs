import test from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import {createHash} from "node:crypto";
import {registerIdentityPasskey} from "../apps/api/src/identity-passkey.ts";

// eng-14-03 裝置決策路由契約測試（R62 後：路由委派 identity.decide_member_device，in-memory SQL adapter）。
// 覆蓋：approve/revoke 分流、回應碼映射（403/404/500）、輸入形狀、稽核歸屬（函式交易內寫入）。
const UUID_DEVICE="7c9e6679-7425-40de-944b-e07fc1f90ae7";
const CRED="c".repeat(43);
const ACC="7c9e6679-7425-40de-944b-e07fc1f90ae1";
const STEP="s".repeat(43);
function harness(state){
 const decideCall=async(sql,args)=>{
  if(sql.startsWith("SELECT identity.decide_member_device")){
   state.fnCalls.push(args);
   if(state.fnThrows)throw Error("fn exploded");
   return {rowCount:1,rows:[{result:state.fnResult??{ok:true,deviceId:state.deviceId,status:state.action}}]};
  }
  throw Error("unexpected SQL: "+sql.slice(0,60));
 };
 // R62 路由直接以 pool.query 呼叫決策函式（無交易內裸 SQL）。
 return {pool:{connect:async()=>{throw Error("no tx expected");},query:decideCall},state};
}
async function run(action,id,state){
 const {pool}=harness(state);
 const app=Fastify();
 const audits=[];
 try{
  await registerIdentityPasskey(app,pool,async()=>({identity:{id:ACC,level:"totp",grants:[]},sessionId:"fixture-session"}),async(_db,event)=>{audits.push(event);});
  const res=await app.inject({method:"POST",url:"/member/devices/"+id+"/"+(action==="approved"?"approve":"revoke"),payload:{stepUpToken:STEP}});
  return {res,audits};
 }finally{await app.close();}
}
test("approve via uuid id maps the function receipt (200 approved, no route-level audit)",async()=>{
 const state={action:"approved",deviceId:UUID_DEVICE,fnCalls:[],released:0};
 const {res,audits}=await run("approved",UUID_DEVICE,state);
 assert.equal(res.statusCode,200);
 assert.equal(res.json().deviceId,UUID_DEVICE);
 assert.equal(res.json().status,"approved");
 assert.deepEqual(state.fnCalls[0].slice(0,5),[ACC,"fixture-session",UUID_DEVICE,createHash("sha256").update(STEP).digest("hex"),"approved"]);
 assert.equal(typeof state.fnCalls[0][5],"string");
 assert.deepEqual(audits,[]);
});
test("revoke via credential id maps the function receipt (200 revoked)",async()=>{
 const state={action:"revoked",deviceId:CRED,fnCalls:[],released:0};
 const {res,audits}=await run("revoked",CRED,state);
 assert.equal(res.statusCode,200);
 assert.equal(res.json().deviceId,CRED);
 assert.equal(res.json().status,"revoked");
 assert.deepEqual(audits,[]);
});
test("step-up-required maps to 403",async()=>{
 const state={action:"approved",fnResult:{ok:false,reason:"step-up-required"},fnCalls:[],released:0};
 const {res}=await run("approved",UUID_DEVICE,state);
 assert.equal(res.statusCode,403);
 assert.equal(res.json().code,"step-up-required");
});
test("actor-denied maps to 403 device-actor-denied",async()=>{
 const state={action:"revoked",fnResult:{ok:false,reason:"actor-denied"},fnCalls:[],released:0};
 const {res}=await run("revoked",CRED,state);
 assert.equal(res.statusCode,403);
 assert.equal(res.json().code,"device-actor-denied");
});
test("device-not-found maps to 404 per action",async()=>{
 const a=await run("approved",UUID_DEVICE,{action:"approved",fnResult:{ok:false,reason:"device-not-found"},fnCalls:[],released:0});
 assert.equal(a.res.statusCode,404);
 assert.equal(a.res.json().code,"device-not-pending");
 const b=await run("revoked",CRED,{action:"revoked",fnResult:{ok:false,reason:"device-not-found"},fnCalls:[],released:0});
 assert.equal(b.res.statusCode,404);
 assert.equal(b.res.json().code,"device-not-found");
});
test("route rejects non-uuid id on approve and short id on revoke before the function",async()=>{
 const a=await run("approved",CRED,{action:"approved",fnCalls:[],released:0});
 assert.equal(a.res.statusCode,400);
 assert.equal(a.res.json().code,"invalid-input");
 const b=await run("revoked","short",{action:"revoked",fnCalls:[],released:0});
 assert.equal(b.res.statusCode,400);
 assert.equal(b.res.json().code,"invalid-input");
});
test("function throwing inside the call propagates as 500",async()=>{
 const state={action:"revoked",fnThrows:true,fnCalls:[],released:0};
 const {res}=await run("revoked",CRED,state);
 assert.equal(res.statusCode,500);
});
