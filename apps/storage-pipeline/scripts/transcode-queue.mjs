#!/usr/bin/env node
import {constants} from "node:fs";
import {open} from "node:fs/promises";
import {isAbsolute} from "node:path";
import pg from "pg";
import {transcodeQueue,runTranscodeQueueOnce} from "../src/transcode-queue.mjs";
const [command,...args]=process.argv.slice(2);
const controller=new AbortController();
const cancel=()=>controller.abort();
process.once("SIGTERM",cancel);process.once("SIGINT",cancel);
let client;
try{
 if(!process.env.PINU_MEDIA_DATABASE_URL)throw new Error("media-database-configuration-required");
 if(!["enqueue","run-once","status"].includes(command))throw new Error("invalid-command");
 client=new pg.Client({connectionString:process.env.PINU_MEDIA_DATABASE_URL,application_name:"pinu-private-transcode-worker",connectionTimeoutMillis:10000,query_timeout:10000,statement_timeout:10000});
 client.on("error",cancel);
 await client.connect();
 const queue=transcodeQueue(client);
 let result;
 if(command==="enqueue"){
  const [jobPath,...rest]=args;
  if(rest.length||!isAbsolute(jobPath??""))throw new Error("absolute-job-descriptor-required");
  const file=await open(jobPath,constants.O_RDONLY|constants.O_NOFOLLOW);
  let raw;
  try{
   const info=await file.stat();
   if(!info.isFile()||info.uid!==process.geteuid()||(info.mode&0o077)!==0||info.size<1||info.size>16384)throw new Error("private-job-descriptor-required");
   const buffer=Buffer.alloc(16385),{bytesRead}=await file.read(buffer,0,buffer.length,0);
   if(bytesRead>16384)throw new Error("job-descriptor-too-large");
   raw=buffer.subarray(0,bytesRead).toString("utf8");
  }finally{await file.close();}
  result=await queue.enqueue(JSON.parse(raw));
 }else if(command==="run-once"){
  const [sourceRoot,outputRoot,workerId,...rest]=args;
  if(rest.length||!sourceRoot||!outputRoot||!workerId)throw new Error("worker-configuration-required");
  result=await runTranscodeQueueOnce({queue,sourceRoot,outputRoot,workerId,signal:controller.signal});
  if(!["done","idle"].includes(result.state))process.exitCode=1;
 }else{
  const [jobId,...rest]=args;
  if(rest.length)throw new Error("invalid-job-id");
  const status=await queue.status(jobId);
  if(status===null)result={state:"not-found"};
  else{
   const {delivery,...safe}=status;
   result={...safe,...(delivery?{receiptSha256:delivery.receiptSha256}:{})};
  }
 }
 console.log(JSON.stringify(result));
}catch(error){
 const code=typeof error?.message==="string"&&/^[a-z][a-z0-9-]{0,79}$/.test(error.message)?error.message:"transcode-queue-failed";
 console.error(JSON.stringify({state:"failed",error:code}));process.exitCode=1;
}finally{
 process.removeListener("SIGTERM",cancel);process.removeListener("SIGINT",cancel);
 await client?.end().catch(()=>{});
}
