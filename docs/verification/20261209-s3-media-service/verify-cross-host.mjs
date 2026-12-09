import pg from "/srv/pinuyumayan-validation/main-takeover-s3-queue-20261209/node_modules/pg/lib/index.js";
import {readFile,writeFile} from "node:fs/promises";
import {verifyWorkerRole} from "/srv/pinuyumayan/worktrees/main-takeover-20261209-s3-service/apps/storage-pipeline/src/transcode-service.mjs";
const root="/opt/pinuyumayan/secrets/media-worker/";
const result={schema:1,observedAt:new Date().toISOString(),fixtureOnly:false,wireguardTarget:"10.77.64.12:5433",checks:[]};
for(const name of ["worker","producer"]){
 const config=JSON.parse(await readFile(root+name+"-source.json","utf8"));
 const client=new pg.Client({...config,connectionTimeoutMillis:5000,query_timeout:5000});
 try{
  await client.connect();
  const row=(await client.query("SELECT current_user,host(inet_client_addr()) AS client,host(inet_server_addr()) AS server")).rows[0];
  if(row.client!=="10.77.64.13")throw new Error("wrong-network-path");
  result.checks.push({name:name+"-tcp-scram-login",passed:true,...row});
  if(name==="worker"){await verifyWorkerRole(client);result.checks.push({name:"worker-least-privilege",passed:true});}
  for(const [test,sql] of [["private-account-read","SELECT 1 FROM identity.accounts LIMIT 1"],["direct-queue-read","SELECT 1 FROM platform_jobs.queue LIMIT 1"],...(name==="producer"?[["producer-cannot-claim","SELECT platform_jobs.claim_transcode('unauthorized-producer-probe',30)"]]:[])]){
   let code;try{await client.query(sql);}catch(error){code=error.code;}
   if(code!=="42501")throw new Error("access-boundary-failed");
   result.checks.push({name:name+"-"+test,passed:true,sqlstate:code});
  }
 }finally{await client.end().catch(()=>{});}
 const wrong=new pg.Client({...config,password:config.password+"-invalid",connectionTimeoutMillis:5000});let code;
 try{await wrong.connect();}catch(error){code=error.code;}finally{await wrong.end().catch(()=>{});}
 if(code!=="28P01")throw new Error("bad-password-not-rejected");
 result.checks.push({name:name+"-wrong-password-rejected",passed:true,sqlstate:code});
}
result.passed=result.checks.every(x=>x.passed);
await writeFile("/srv/pinuyumayan-validation/media-service-lifecycle-20261209-r2/cross-host-connect.json",JSON.stringify(result,null,2)+"\n",{mode:0o600});
console.log(JSON.stringify({passed:result.passed,checks:result.checks.length,wireguardTarget:result.wireguardTarget}));
