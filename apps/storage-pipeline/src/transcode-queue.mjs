import {constants} from "node:fs";
import {open,lstat,realpath,mkdir} from "node:fs/promises";
import {resolve,isAbsolute,join,sep,dirname} from "node:path";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {transcodePlan} from "./transcode.mjs";
import {executeTranscodeJob,DEFAULT_LIMITS} from "./transcode-worker.mjs";

const fail=code=>{throw new Error(code);};
const hex=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const uuid=value=>typeof value==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const id=value=>typeof value==="string"&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
const path=value=>typeof value==="string"&&isAbsolute(value)&&resolve(value)===value&&value.length<=4096&&!/[\u0000-\u001f\u007f]/.test(value);
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const codeFor=error=>typeof error?.message==="string"&&/^[a-z][a-z0-9-]{0,79}$/.test(error.message)?error.message:"transcode-job-failed";

export function validateQueuedTranscodeJob(job){
 if(!job||typeof job!=="object"||Array.isArray(job)||Object.keys(job).sort().join(",")!=="bucket,key,sourcePath,sourceSha256")fail("invalid-queued-job");
 if(transcodePlan(job.bucket,job.key).outputs.length!==2||job.key.length>1024||!path(job.sourcePath)||!hex(job.sourceSha256))fail("invalid-queued-job");
 return {...job};
}

/** The caller supplies a dedicated connected pg client with the appropriate
 * producer/worker role. SQL values are always bound parameters. */
export function transcodeQueue(client){
 if(typeof client?.query!=="function")fail("queue-client-required");
 const call=async(name,args)=>{
  const result=await client.query("SELECT platform_jobs."+name+"("+args.map((_,i)=>"$"+(i+1)).join(",")+") AS value",args);
  if(result.rows.length!==1)fail("invalid-queue-response");
  return result.rows[0].value;
 };
 const identity=(jobId,token)=>{if(!id(jobId)||!uuid(token))fail("invalid-lease-identity");};
 return Object.freeze({
  enqueue:async(job,maxAttempts=5)=>{
   validateQueuedTranscodeJob(job);
   if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>20)fail("invalid-max-attempts");
   return call("enqueue_transcode",[job,maxAttempts]);
  },
  claim:async(worker,seconds=120)=>{
   if(typeof worker!=="string"||!/^[A-Za-z0-9._:-]{1,80}$/.test(worker)||!Number.isInteger(seconds)||seconds<30||seconds>3600)fail("invalid-transcode-lease");
   const claim=await call("claim_transcode",[worker,seconds]);
   if(claim===null)return null;
   if(!claim||!id(claim.id)||!uuid(claim.token)||!Number.isInteger(claim.attempt)||claim.attempt<1||!Number.isFinite(Date.parse(claim.leaseUntil)))fail("invalid-queue-response");
   validateQueuedTranscodeJob(claim.job);
   return claim;
  },
  heartbeat:async(jobId,token,seconds)=>{identity(jobId,token);return call("heartbeat_transcode",[jobId,token,seconds]);},
  complete:async(jobId,token,delivery)=>{identity(jobId,token);return call("complete_transcode",[jobId,token,delivery]);},
  fail:async(jobId,token,error)=>{identity(jobId,token);return call("fail_transcode",[jobId,token,codeFor(error)]);},
  status:async jobId=>{if(!id(jobId))fail("invalid-job-id");return call("transcode_status",[jobId]);}
 });
}

async function syncDirectory(directory){
 const handle=await open(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{await handle.sync();}finally{await handle.close();}
}
async function privateDirectory(directory,create=false){
 if(!path(directory))fail("invalid-private-directory");
 let created=false;
 if(create){try{await mkdir(directory,{mode:0o700});created=true;}catch(error){if(error.code!=="EEXIST")throw error;}}
 const info=await lstat(directory);
 if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==process.geteuid()||(info.mode&0o077)!==0||await realpath(directory)!==directory)fail("private-directory-required");
 if(created)await syncDirectory(dirname(directory));
}
async function privateDigest(filename,maxBytes,signal,read=false){
 const file=await open(filename,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const before=await file.stat();
  if(!before.isFile()||before.uid!==process.geteuid()||(before.mode&0o077)!==0||before.size<1||before.size>maxBytes)fail("invalid-private-artifact");
  const hash=createHash("sha256"),buffer=Buffer.alloc(65536),chunks=[];
  let bytes=0;
  while(true){
   if(signal?.aborted)fail("job-aborted");
   const got=await file.read(buffer,0,buffer.length,bytes);
   if(!got.bytesRead)break;
   bytes+=got.bytesRead;if(bytes>maxBytes)fail("artifact-size-limit");
   hash.update(buffer.subarray(0,got.bytesRead));
   if(read)chunks.push(Buffer.from(buffer.subarray(0,got.bytesRead)));
  }
  const after=await file.stat();
  if(bytes!==before.size||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)fail("artifact-changed");
  return {bytes,sha256:hash.digest("hex"),...(read?{content:Buffer.concat(chunks)}:{})};
 }finally{await file.close();}
}
export function transcodeAttemptRoot(outputRoot,claim){
 if(!path(outputRoot)||!id(claim?.id)||!uuid(claim?.token))fail("invalid-lease-identity");
 return join(outputRoot,"job-"+claim.id+"-"+claim.token);
}

/** Re-open and hash both private artifacts and receipt before acknowledging DB.
 * The committed DB delivery is authoritative; orphan attempts never imply ready. */
export async function verifyQueuedDelivery(delivery,job,attemptRoot,{limits=DEFAULT_LIMITS,signal}={}){
 validateQueuedTranscodeJob(job);
 const expected=join(attemptRoot,sha(JSON.stringify([job.bucket,job.key,job.sourceSha256])));
 if(delivery?.directory!==expected||!hex(delivery.receiptSha256))fail("invalid-delivery-directory");
 await privateDirectory(attemptRoot);await privateDirectory(expected);
 const receiptFile=await privateDigest(join(expected,"receipt.json"),32768,signal,true);
 if(receiptFile.sha256!==delivery.receiptSha256)fail("receipt-sha256-mismatch");
 let receipt;try{receipt=JSON.parse(receiptFile.content.toString("utf8"));}catch{fail("invalid-delivery-receipt");}
 if(!isDeepStrictEqual(receipt,delivery.receipt)||receipt.schema!==1||receipt.state!=="ready"||receipt.publishAllowed!==false||receipt.keepOriginal!==true||
  receipt.source?.bucket!==job.bucket||receipt.source?.key!==job.key||receipt.source?.sha256!==job.sourceSha256||!Array.isArray(receipt.outputs)||receipt.outputs.length!==2)fail("invalid-delivery-receipt");
 const plan=transcodePlan(job.bucket,job.key);
 for(let i=0;i<2;i++){
  const output=receipt.outputs[i],planned=plan.outputs[i];
  if(output.file!==(i===0?"audio.m4a":"audio.opus")||output.key!==planned.key||output.codec!==(i===0?"aac":"opus")||output.contentType!==planned.contentType||
   !hex(output.sha256)||!Number.isSafeInteger(output.bytes)||output.bytes<1)fail("invalid-delivery-output");
  const actual=await privateDigest(join(expected,output.file),limits.maxOutputBytes??DEFAULT_LIMITS.maxOutputBytes,signal);
  if(actual.bytes!==output.bytes||actual.sha256!==output.sha256)fail("output-sha256-mismatch");
 }
 // Persist directory entries before the independent database transaction commits.
 await syncDirectory(expected);await syncDirectory(attemptRoot);await syncDirectory(dirname(attemptRoot));
 return {directory:expected,receipt,receiptSha256:receiptFile.sha256};
}

export async function runTranscodeQueueOnce({queue,workerId,sourceRoot,outputRoot,leaseSeconds=120,limits=DEFAULT_LIMITS,signal}){
 await privateDirectory(sourceRoot);await privateDirectory(outputRoot,true);
 if(outputRoot===sourceRoot||outputRoot.startsWith(sourceRoot+sep)||sourceRoot.startsWith(outputRoot+sep))fail("source-output-roots-overlap");
 if(signal?.aborted)return {state:"cancelled"};
 const claim=await queue.claim(workerId,leaseSeconds);
 if(!claim)return {state:"idle"};
 const controller=new AbortController();
 const abort=()=>controller.abort();
 signal?.addEventListener("abort",abort,{once:true});
 if(signal?.aborted)abort();
 let timer,stopped=false,leaseLost=false,heartbeat=Promise.resolve(),completing=false;
 const stop=async()=>{stopped=true;clearTimeout(timer);await heartbeat;};
 const schedule=()=>{timer=setTimeout(()=>{
  heartbeat=(async()=>{
   try{if(await queue.heartbeat(claim.id,claim.token,leaseSeconds)!==true){leaseLost=true;controller.abort();}}
   catch{leaseLost=true;controller.abort();}
   if(!stopped&&!leaseLost)schedule();
  })();
 },Math.max(1000,Math.floor(leaseSeconds*1000/3)));};
 schedule();
 try{
  const source=await realpath(claim.job.sourcePath);
  if(source!==claim.job.sourcePath||!source.startsWith(sourceRoot+sep))fail("source-outside-private-root");
  if(controller.signal.aborted)fail("job-aborted");
  const attemptRoot=transcodeAttemptRoot(outputRoot,claim);
  // A fresh attempt token never overwrites a previous or abandoned output tree.
  await mkdir(attemptRoot,{mode:0o700});
  const result=await executeTranscodeJob({...claim.job,outputRoot:attemptRoot,limits},{signal:controller.signal});
  const delivery=await verifyQueuedDelivery(result,claim.job,attemptRoot,{limits,signal:controller.signal});
  await stop();
  if(controller.signal.aborted)fail("job-aborted");
  completing=true;
  const acknowledged=await queue.complete(claim.id,claim.token,delivery);
  if(acknowledged!==true)return {state:"lease-lost",jobId:claim.id,attempt:claim.attempt};
  return {state:"done",jobId:claim.id,attempt:claim.attempt,receiptSha256:delivery.receiptSha256};
 }catch(error){
  await stop();
  if(completing)return {state:"completion-unconfirmed",jobId:claim.id,attempt:claim.attempt,error:"queue-completion-unconfirmed"};
  const code=leaseLost?"lease-lost":signal?.aborted?"job-aborted":codeFor(error);
  let acknowledged=false;
  try{acknowledged=await queue.fail(claim.id,claim.token,new Error(code))===true;}catch{}
  return {state:leaseLost?"lease-lost":"failed",jobId:claim.id,attempt:claim.attempt,error:code,failureRecorded:acknowledged};
 }finally{signal?.removeEventListener("abort",abort);}
}
