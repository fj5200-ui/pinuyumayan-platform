#!/usr/bin/env node
import {readFile} from "node:fs/promises";
import {join,isAbsolute} from "node:path";
import pg from "pg";
import {serviceConfig,readPrivateCredential,readServiceHealth,runTranscodeService,safeError} from "../src/transcode-service.mjs";

const [command,configPath,...extra]=process.argv.slice(2);
const abort=new AbortController();
const stop=()=>abort.abort();
process.once("SIGTERM",stop);process.once("SIGINT",stop);
try{
 if(!["run","health"].includes(command)||extra.length||!isAbsolute(configPath??""))throw new Error("service-config-file-required");
 const bytes=await readFile(configPath);
 if(bytes.length>16384)throw new Error("service-config-too-large");
 const config=serviceConfig(JSON.parse(bytes.toString("utf8")));
 if(command==="health"){
  const health=await readServiceHealth(config.stateRoot);
  console.log(JSON.stringify(health));if(!health.ready)process.exitCode=1;
 }else{
  const credentialRoot=process.env.CREDENTIALS_DIRECTORY;
  if(!isAbsolute(credentialRoot??""))throw new Error("systemd-credential-directory-required");
  const connectionString=await readPrivateCredential(join(credentialRoot,"database-url"));
  const connect=async()=>{
   const client=new pg.Client({connectionString,application_name:"pinu-private-transcode-service",connectionTimeoutMillis:10000,query_timeout:10000,statement_timeout:10000});
   try{await client.connect();return client;}catch(error){await client.end().catch(()=>{});throw error;}
  };
  const result=await runTranscodeService({config,connect,signal:abort.signal,report:value=>console.log(JSON.stringify(value))});
  console.log(JSON.stringify(result));
 }
}catch(error){
 console.error(JSON.stringify({event:"service-failed",error:safeError(error)}));
 process.exitCode=safeError(error)==="unsafe-worker-database-role"?78:1;
}finally{
 process.removeListener("SIGTERM",stop);process.removeListener("SIGINT",stop);
}
