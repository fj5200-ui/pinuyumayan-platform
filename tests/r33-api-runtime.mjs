import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import pg from "pg";
import {totp} from "../apps/api/src/identity-crypto.ts";
import {isCmsOverviewForSpace} from "../packages/platform-contract/identity.ts";
const secret=async name=>(await readFile("/fixture-secrets/"+name,"utf8")).trim();
const accounts=JSON.parse(await secret("browser-accounts.json"));
const key=await secret("bff"), origin="http://r33-api:4281";
const db=new pg.Client({host:"status-db",database:"pinu_status",user:"status_reader_writer",password:await secret("status")});
const results=[];
function check(name,condition){assert.ok(condition,name);results.push({name,passed:true});}
async function req(path,headers={},init={}){return fetch(origin+path,{...init,headers:{...headers,...init.headers},redirect:"manual",signal:AbortSignal.timeout(8000)});}
function correlated(r,j){return /^[a-f0-9-]{36}$/.test(r.headers.get("x-request-id")??"")&&r.headers.get("x-request-id")===j.requestId&&/no-store/.test(r.headers.get("cache-control")??"");}
try{
 await db.connect();
 let r=await req("/api/v1/identity/cms/system",{"x-request-id":"caller-supplied"});
 let j=await r.json();check("missing BFF key denied; caller ID cannot override server ID",r.status===403&&correlated(r,j)&&j.requestId!=="caller-supplied");
 r=await req("/api/v1/identity/cms/system",{"x-pinu-bff-key":key});j=await r.json();check("anonymous private CMS denied",r.status===401&&correlated(r,j));
 for(const [body,ct,status,code] of [["{","application/json",400,"INVALID_REQUEST"],["x","application/x-unknown",415,"UNSUPPORTED_MEDIA_TYPE"],[JSON.stringify({value:"x".repeat(66000)}),"application/json",413,"PAYLOAD_TOO_LARGE"]]){
  r=await req("/api/v1/identity/login",{"x-pinu-bff-key":key,"content-type":ct},{method:"POST",body});j=await r.json();check("actual HTTP request boundary "+status,r.status===status&&j.code===code&&correlated(r,j));
 }
 r=await req("/api/v1/config/public",{"x-request-id":"caller-supplied"});const rev=await r.json(),etag=r.headers.get("etag"),id=r.headers.get("x-request-id");
 check("public configuration real database read and request correlation",r.status===200&&rev.revision===2&&!!etag&&id!=="caller-supplied"&&/public/.test(r.headers.get("cache-control")??""));
 r=await req("/api/v1/config/public",{"if-none-match":etag});check("conditional public 304 retains unique request ID",r.status===304&&r.headers.get("x-request-id")!==id&&!!r.headers.get("x-request-id"));
 const acct=accounts.apiOperator;const remain=30000-Date.now()%30000;if(remain<3000)await new Promise(res=>setTimeout(res,remain+150));
 r=await req("/api/v1/identity/login",{"x-pinu-bff-key":key,"content-type":"application/json"},{method:"POST",body:JSON.stringify({identifier:acct.identifier,password:acct.password,otp:totp(acct.seed).generate()})});
 j=await r.json();check("isolated operator establishes actual TOTP session",r.status===200&&j.identity?.level==="totp"&&typeof j.token==="string");
 const headers={"x-pinu-bff-key":key,authorization:"Bearer "+j.token};
 const q=()=>db.query("SELECT (SELECT revision FROM platform_config.public_active) AS config,(SELECT revision FROM platform_home.public_active) AS home,(SELECT count(*) FROM monitoring.service_observations WHERE checked_at>clock_timestamp()-interval '10 minutes') AS samples");
 const before=(await q()).rows[0];r=await req("/api/v1/identity/cms/system",headers);j=await r.json();const after=(await q()).rows[0];
 check("system CMS reads actual scoped revision and monitoring values from database",r.status===200&&isCmsOverviewForSpace(j,"system")&&j.configurationRevision===Number(before.config)&&j.homeRevision===Number(before.home)&&j.records[0].value>=Number(before.samples)&&j.records[0].value<=Number(after.samples)&&j.records[0].value>=3&&/private.*no-store/.test(r.headers.get("cache-control")??""));
 r=await req("/api/v1/identity/cms/collaboration",headers);j=await r.json();check("system role denied collaboration",r.status===403&&correlated(r,j));
 r=await req("/api/v1/search/public?scope=private");j=await r.json();check("actual public search rejects private scope",r.status===400&&correlated(r,j));
 r=await req("/api/v1/nonexistent");j=await r.json();check("unknown route correlates safe error",r.status===404&&correlated(r,j));
 await writeFile("/out/api-runtime.json",JSON.stringify({scope:"disposable API HTTP plus actual PostgreSQL; no production account or write",sourceCommit:process.env.R33_SOURCE_COMMIT,verifiedAt:new Date().toISOString(),results,passed:results.length,total:results.length},null,2)+"\n");
 console.log("PASS isolated API runtime "+results.length);
}catch(e){console.error("FAIL isolated API runtime:",e.name,e.message);process.exitCode=1;}finally{await db.end().catch(()=>{});}
