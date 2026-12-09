import {constants} from "node:fs";
import {open,stat,lstat,mkdir,mkdtemp,chmod,realpath,rm,link} from "node:fs/promises";
import {createHash} from "node:crypto";
import {resolve,isAbsolute,join} from "node:path";
import {spawn} from "node:child_process";
import {transcodePlan,ffmpegArgs} from "./transcode.mjs";

export const DEFAULT_LIMITS=Object.freeze({
 maxInputBytes:512*1024*1024,maxOutputBytes:256*1024*1024,
 maxDurationSeconds:6*60*60,timeoutMs:15*60*1000
});
const fail=code=>{throw new Error(code);};
const safePath=p=>typeof p==="string"&&isAbsolute(p)&&!/[\u0000-\u001f\u007f]/.test(p);
function checkJob(job){
 if(!job||typeof job!=="object"||Array.isArray(job))fail("invalid-job");
 const plan=transcodePlan(job.bucket,job.key);
 if(plan.outputs.length!==2)fail("invalid-source-object");
 if(!safePath(job.sourcePath)||!safePath(job.outputRoot))fail("absolute-local-path-required");
 if(typeof job.sourceSha256!=="string"||!/^[a-f0-9]{64}$/.test(job.sourceSha256))fail("source-sha256-required");
 if(job.limits!==undefined&&(!job.limits||typeof job.limits!=="object"||Array.isArray(job.limits)))fail("invalid-limit");
 const limits={...DEFAULT_LIMITS,...job.limits};
 for(const [key,value]of Object.entries(limits)){
  // Per-job overrides may tighten resource limits but never raise the worker ceiling.
  if(!Object.hasOwn(DEFAULT_LIMITS,key)||!Number.isSafeInteger(value)||value<1||value>DEFAULT_LIMITS[key])fail("invalid-limit");
 }
 return {plan,limits};
}
async function privateRoot(root){
 const path=resolve(root);
 try{await mkdir(path,{mode:0o700});}catch(error){if(error.code!=="EEXIST")throw error;}
 const info=await lstat(path);
 if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.uid!==process.geteuid())fail("private-output-root-required");
 if(await realpath(path)!==path)fail("symlink-output-root");
 return path;
}
async function run(program,args,{cwd,timeoutMs,signal}){
 if(signal?.aborted)throw new Error("job-aborted");
 return new Promise((resolveRun,reject)=>{
  const child=spawn(program,args,{cwd,shell:false,stdio:["ignore","pipe","pipe"],env:{PATH:process.env.PATH,LANG:"C",LC_ALL:"C"}});
  let size=0,out=[],done=false,failure=null;
  const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener("abort",aborted);error?reject(error):resolveRun(result);};
  const stop=code=>{failure??=new Error(code);child.kill("SIGKILL");};
  const timer=setTimeout(()=>stop("process-timeout"),timeoutMs);
  const aborted=()=>stop("job-aborted");
  signal?.addEventListener("abort",aborted,{once:true});
  if(signal?.aborted)aborted();
  child.on("error",()=>finish(new Error("process-unavailable")));
  child.stdout.on("data",chunk=>{
   size+=chunk.length;
   if(size>65536)stop("process-output-limit");
   else out.push(chunk);
  });
  // Do not copy input paths, metadata or process diagnostics into delivery receipts.
  child.stderr.on("data",chunk=>{
   size+=chunk.length;
   if(size>65536)stop("process-output-limit");
  });
  child.on("close",code=>finish(failure??(code===0?null:new Error("process-failed")),Buffer.concat(out).toString("utf8")));
 });
}
async function probe(path,options,format){
 const raw=await run("ffprobe",["-v","error","-protocol_whitelist","file,pipe",...(format?["-f",format]:[]),"-show_entries","format=format_name,duration:stream=codec_name,codec_type,sample_rate,channels","-of","json",path],options);
 let value;try{value=JSON.parse(raw);}catch{fail("invalid-probe");}
 const audio=value.streams?.filter(s=>s.codec_type==="audio");
 const duration=Number(value.format?.duration);
 if(!Array.isArray(value.streams)||value.streams.length!==1||audio?.length!==1||!Number.isFinite(duration)||duration<=0)fail("invalid-audio");
 const sampleRate=Number(audio[0].sample_rate),channels=audio[0].channels;
 if(!Number.isSafeInteger(sampleRate)||sampleRate<=0||!Number.isSafeInteger(channels)||channels<1)fail("invalid-audio");
 return {format:value.format.format_name,codec:audio[0].codec_name,durationSeconds:duration,sampleRate,channels};
}
async function digest(path){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const hash=createHash("sha256");
  const buffer=Buffer.alloc(65536);let position=0;
  while(true){
   const {bytesRead}=await file.read(buffer,0,buffer.length,position);
   if(!bytesRead)break;
   hash.update(buffer.subarray(0,bytesRead));position+=bytesRead;
  }
  return hash.digest("hex");
 }finally{await file.close();}
}
async function snapshot(source,destination,expected,limit,signal){
 if(signal?.aborted)throw new Error("job-aborted");
 if(await realpath(source)!==resolve(source))fail("symlink-source");
 // FIFO/device inputs must not block the worker before the regular-file check.
 const input=await open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let output;
 try{
  const before=await input.stat();
  if(!before.isFile()||before.size<=0||before.size>limit)fail("source-size-limit");
  output=await open(destination,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
  const hash=createHash("sha256");let bytes=0;
  const buffer=Buffer.alloc(65536);
  while(true){
   if(signal?.aborted)throw new Error("job-aborted");
   const {bytesRead}=await input.read(buffer,0,buffer.length,bytes);
   if(!bytesRead)break;
   if(bytes+bytesRead>limit)fail("source-size-limit");
   hash.update(buffer.subarray(0,bytesRead));
   let written=0;
   while(written<bytesRead){
    const result=await output.write(buffer,written,bytesRead-written,bytes+written);
    if(result.bytesWritten<=0)fail("snapshot-write-failed");
    written+=result.bytesWritten;
   }
   bytes+=bytesRead;
  }
  await output.sync();
  const after=await input.stat();
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)fail("source-changed");
  const sha256=hash.digest("hex");
  if(sha256!==expected)fail("source-sha256-mismatch");
  return {bytes,sha256};
 }finally{
  if(output)await output.close();
  await input.close();
 }
}

/**
 * Process one explicitly named local WAV snapshot into a private receipt-backed
 * delivery directory. No bucket listing, upload, deletion, publication or purge.
 * Consumers must require receipt.json; directories without it are incomplete.
 */
export async function executeTranscodeJob(job,{signal}={}){
 if(signal?.aborted)throw new Error("job-aborted");
 const {plan,limits}=checkJob(job);
 const root=await privateRoot(job.outputRoot);
 const id=createHash("sha256").update(JSON.stringify([job.bucket,job.key,job.sourceSha256])).digest("hex");
 const directory=join(root,id);
 try{await mkdir(directory,{mode:0o700});}catch(error){
  if(error.code==="EEXIST")fail("output-exists");
  throw error;
 }
 let stage;
 try{
  stage=await mkdtemp(join(directory,".staging-"));
  const source=join(stage,"source.wav");
  const integrity=await snapshot(job.sourcePath,source,job.sourceSha256,limits.maxInputBytes,signal);
  const options={cwd:stage,timeoutMs:limits.timeoutMs,signal};
  const sourceAudio=await probe(source,options,"wav");
  if(sourceAudio.format!=="wav"||sourceAudio.durationSeconds>limits.maxDurationSeconds)fail("source-format-or-duration");
  const outputs=[];
  for(const output of plan.outputs){
   const filename=output.codec==="aac"?"audio.m4a":"audio.opus";
   const path=join(stage,filename);
   const args=ffmpegArgs(plan,source,path,output.codec);
   if(!args)fail("invalid-transcode-plan");
   args.splice(args.length-1,0,"-fs",String(limits.maxOutputBytes));
   await run("ffmpeg",args,options);
   await chmod(path,0o600);
   const persisted=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
   try{await persisted.sync();}finally{await persisted.close();}
   const info=await stat(path),audio=await probe(path,options,output.codec==="aac"?"mov":"ogg");
   const expectedCodec=output.codec==="libopus"?"opus":"aac";
   const expectedFormat=output.codec==="libopus"?"ogg":"m4a";
   if(!info.isFile()||info.size<=0||info.size>limits.maxOutputBytes)fail("output-size-limit");
   if(audio.codec!==expectedCodec||!audio.format?.split(",").includes(expectedFormat)||audio.channels!==sourceAudio.channels||Math.abs(audio.durationSeconds-sourceAudio.durationSeconds)>0.25)fail("output-probe-mismatch");
   outputs.push({key:output.key,file:filename,contentType:output.contentType,bytes:info.size,sha256:await digest(path),...audio});
  }
  if(signal?.aborted)throw new Error("job-aborted");
  // Link with exclusive destinations. Neither ffmpeg nor finalization overwrites.
  for(const output of outputs)await link(join(stage,output.file),join(directory,output.file));
  const receipt={
   schema:1,state:"ready",createdAt:new Date().toISOString(),keepOriginal:true,
   publishAllowed:false,source:{bucket:job.bucket,key:job.key,...integrity,...sourceAudio},outputs
  };
  const receiptText=JSON.stringify(receipt,null,2)+"\n";
  const receiptStage=join(directory,".receipt-prepared.json");
  const receiptFile=await open(receiptStage,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
  try{await receiptFile.writeFile(receiptText);await receiptFile.sync();}finally{await receiptFile.close();}
  await rm(stage,{recursive:true});
  await link(receiptStage,join(directory,"receipt.json"));
  // A committed receipt stays valid even if redundant-link cleanup fails.
  await rm(receiptStage).catch(()=>{});
  return {directory,receipt,receiptSha256:createHash("sha256").update(receiptText).digest("hex")};
 }catch(error){
  // directory was created exclusively by this invocation; the source is outside it.
  await rm(directory,{recursive:true,force:true});
  throw error;
 }
}
