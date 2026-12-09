#!/usr/bin/env node
import {constants} from "node:fs";
import {open} from "node:fs/promises";
import {isAbsolute} from "node:path";
import {executeTranscodeJob} from "../src/transcode-worker.mjs";
const [jobPath,...rest]=process.argv.slice(2);
if(!jobPath||!isAbsolute(jobPath)||rest.length){
 console.error("usage: node transcode-one.mjs /absolute/path/to/private-job.json");
 process.exitCode=2;
}else{
 try{
  const handle=await open(jobPath,constants.O_RDONLY|constants.O_NOFOLLOW);
  let data;
  try{
   const info=await handle.stat();
   if(!info.isFile()||info.size>16384)throw new Error("job-descriptor-too-large");
   const buffer=Buffer.alloc(16385);
   const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
   if(bytesRead>16384)throw new Error("job-descriptor-too-large");
   data=buffer.subarray(0,bytesRead).toString("utf8");
  }finally{await handle.close();}
  const result=await executeTranscodeJob(JSON.parse(data));
  console.log(JSON.stringify(result));
 }catch(error){
  const code=/^[a-z][a-z0-9-]+$/.test(error.message)?error.message:"transcode-job-failed";
  console.error(JSON.stringify({state:"failed",error:code}));
  process.exitCode=1;
 }
}
