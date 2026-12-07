import test from "node:test";
import assert from "node:assert/strict";
import {registerSearch} from "../apps/api/src/search.ts";
import {createPlatformApi} from "../apps/api/src/request-boundary.ts";

async function withApi(fn){
 const app=createPlatformApi();
 app.get("/probe",async()=>({ready:true}));
 app.get("/public",async(_,reply)=>reply.header("cache-control","public, max-age=0, must-revalidate").header("etag",'"v1"').send({ready:true}));
 app.get("/failure",async(_,reply)=>{reply.header("cache-control","public, max-age=300").header("etag",'"stale"');throw Error("PRIVATE_ERROR_DETAIL");});
 app.get("/denied",async(_,reply)=>reply.header("cache-control","public").header("etag",'"stale"').code(403).send({code:"FORBIDDEN"}));
 app.post("/input",{schema:{body:{type:"object",required:["value"],properties:{value:{type:"string"}},additionalProperties:false}}},async()=>({ok:true}));
 try{await app.ready();await fn(app);}finally{await app.close();}
}
function checkError(r,status,code){
 assert.equal(r.statusCode,status);
 assert.equal(r.headers["cache-control"],"no-store");
 assert.equal(r.headers.etag,undefined);
 assert.equal(r.headers["x-content-type-options"],"nosniff");
 assert.match(r.headers["x-request-id"],/^[a-f0-9-]{36}$/);
 assert.deepEqual(r.json(),{code,requestId:r.headers["x-request-id"]});
}
test("server-owned request IDs ignore caller input and remain distinct",()=>withApi(async app=>{
 const results=await Promise.all(Array.from({length:12},()=>app.inject({url:"/probe",headers:{"x-request-id":"attacker-chosen"}})));
 assert.equal(new Set(results.map(r=>r.headers["x-request-id"])).size,12);
 for(const r of results){assert.equal(r.statusCode,200);assert.match(r.headers["x-request-id"],/^[a-f0-9-]{36}$/);assert.equal(r.headers["cache-control"],"no-store");}
}));
test("public success retains explicit cache policy, explicit denial cannot cache",()=>withApi(async app=>{
 const ok=await app.inject("/public");assert.equal(ok.headers.etag,'"v1"');assert.match(ok.headers["cache-control"],/^public/);
 const denied=await app.inject("/denied");assert.equal(denied.statusCode,403);assert.equal(denied.headers["cache-control"],"no-store");assert.equal(denied.headers.etag,undefined);
}));
test("unhandled failure and missing route have safe correlated errors",()=>withApi(async app=>{
 const fail=await app.inject("/failure");checkError(fail,503,"STATUS_UNAVAILABLE");assert.ok(!fail.body.includes("PRIVATE_ERROR_DETAIL"));
 checkError(await app.inject("/missing"),404,"NOT_FOUND");
}));
test("malformed, oversized, unsupported and schema-invalid input are rejected",()=>withApi(async app=>{
 const send=(payload,type="application/json")=>app.inject({method:"POST",url:"/input",headers:{"content-type":type},payload});
 checkError(await send("{"),400,"INVALID_REQUEST");
 checkError(await send("{}"),400,"INVALID_REQUEST");
 checkError(await send(JSON.stringify({value:"x".repeat(66000)})),413,"PAYLOAD_TOO_LARGE");
 checkError(await send("x","application/x-unknown"),415,"UNSUPPORTED_MEDIA_TYPE");
 assert.equal((await send('{"value":"ok"}')).statusCode,200);
}));

test("actual registered search route shares correlated refusal and no-store policy",async()=>{
 const app=createPlatformApi();registerSearch(app,{query:async()=>{throw Error("private-db-error")}});
 try{const bad=await app.inject("/api/v1/search/public?scope=private");assert.equal(bad.statusCode,400);assert.equal(bad.json().requestId,bad.headers["x-request-id"]);assert.equal(bad.headers["cache-control"],"no-store");
 const failed=await app.inject("/api/v1/search/public?q=test");assert.equal(failed.statusCode,503);assert.equal(failed.json().requestId,failed.headers["x-request-id"]);assert.ok(!failed.body.includes("private-db-error"));}finally{await app.close();}
});
