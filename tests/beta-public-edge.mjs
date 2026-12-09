import http from "node:http";
import https from "node:https";
import assert from "node:assert/strict";

const origin=new URL(process.env.BETA_EDGE_ORIGIN??"http://edge:8080");
assert(["http:","https:"].includes(origin.protocol));
assert(!origin.username&&!origin.password&&origin.pathname==="/");
const host=process.env.BETA_EDGE_HOST??"beta-api.pinuyumayan.tw";
const checks=[];
function request(path,method="GET",extra={}) {
 return new Promise((resolve,reject)=>{
  const req=(origin.protocol==="https:"?https:http).request({
   protocol:origin.protocol,hostname:origin.hostname,port:origin.port||undefined,
   method,path,headers:{host,accept:"application/json",...extra},timeout:6000,
  },res=>{
   const chunks=[];let size=0;
   res.on("data",c=>{size+=c.length;if(size>1024*1024){res.destroy(new Error("bounded edge response exceeded"));return;}chunks.push(c);});
   res.on("end",()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString("utf8")}));
   res.on("error",reject);
  });
  req.on("timeout",()=>req.destroy(new Error("edge request timeout")));
  req.on("error",reject);req.end();
 });
}
async function check(name,path,status,{method="GET",proxied=true,validate,headers={}}={}){
 const r=await request(path,method,headers);
 assert.equal(r.status,status,name);
 assert.equal(r.headers["x-content-type-options"],"nosniff",name+" nosniff");
 assert.match(String(r.headers["cache-control"]),/no-store/,name+" no-store");
 if(proxied)assert.match(String(r.headers["x-request-id"]),/^[a-f0-9-]{36}$/i,name+" correlation");
 else assert.equal(r.headers["x-request-id"],undefined,name+" rejected before API");
 if(validate)validate(r);
 checks.push({name,path,method,status:r.status,proxied});
}
const generation="rebuild-20261206-1820";
await check("root maps actual readiness","/",200,{validate:r=>assert.equal(JSON.parse(r.body).ready,true)});
await check("health reaches candidate","/healthz",200,{validate:r=>assert.equal(JSON.parse(r.body).generation,generation)});
await check("HEAD readiness has no body","/healthz",200,{method:"HEAD",validate:r=>assert.equal(r.body,"")});
for(const path of ["/api/v1/service-status","/api/v1/config/public","/api/v1/home/public"]){
 await check("published service/config "+path,path,200,{validate:r=>assert.equal(JSON.parse(r.body).generation,generation)});
}
for(const path of ["/api/v1/language/public","/api/v1/content/news","/api/v1/content/events","/api/v1/content/knowledge","/api/v1/heritage/culture","/api/v1/heritage/places","/api/v1/search/public","/geo/tribes","/geo/places","/geo/layers","/heritage/index"]){
 await check("rights-filtered empty projection "+path,path,200,{validate:r=>{const j=JSON.parse(r.body);assert.equal(j.generation,generation);assert.equal(j.total,0);assert.deepEqual(j.items,[]);}});
}
const sha="a".repeat(64);
for(const path of ["/api/v1/language/public/"+sha,"/api/v1/content/news/absent-reviewed-route","/api/v1/heritage/culture/"+sha]){
 await check("missing public item remains API404 "+path,path,404);
}
for(const path of [
 "/api/v1/identity/login","/api/v1/identity/me","/api/v1/identity/member/profile",
 "/api/v1/native/identity/login","/api/v1/native/member/communication?view=settings",
 "/api/v1/language/validation","/api/v1/language/validation/"+sha,
 "/api/v1/media/validation","/heritage/admin/badges","/api/v1/members/public/test-user",
 "/api/v1/language/public/../../identity/me",
 "/api/v1/language/public/%2e%2e/%2e%2e/identity/me",
 "/api/v1/language/public%2f..%2fvalidation",
 "/api/v1/%69dentity/me","/api/v1/%2569dentity/me",
 "//api/v1/identity/me","/api/v1/identity%2fme",
 "/api/v1/config/public;../identity/me","/api/v1/config/public/","/unknown",
]){
 await check("closed sensitive or ambiguous path "+path,path,404,{proxied:false,headers:{
  authorization:"Bearer "+"a".repeat(43),cookie:"pinu_session=attempt","x-pinu-bff-key":"b".repeat(64),
  "x-pinu-generation":generation,
 }});
}
for(const method of ["POST","PUT","PATCH","DELETE","OPTIONS"]){
 await check("public mutation method blocked "+method,"/api/v1/config/public",404,{method,proxied:false});
}
await check("private query cannot switch language scope","/api/v1/language/public?scope=validation",400);
console.log(JSON.stringify({schema:1,generation,origin:origin.origin,checkedAt:new Date().toISOString(),passed:checks.length,total:checks.length,checks},null,2));
