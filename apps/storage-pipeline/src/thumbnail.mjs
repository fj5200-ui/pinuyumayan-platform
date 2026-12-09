// S3-02 (V3.2 Batch 2): thumbnail generation from verified local snapshots.
// Real FFmpeg 6.1.1 work only; synthetic fixtures in tests, never formal
// objects. A failed run removes any partial output and throws a clean code;
// no fake thumbnail is ever produced.
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {open,lstat,rm} from "node:fs/promises";
import {isAbsolute,resolve} from "node:path";
import {validBucket,validObjectKey} from "./object-path.mjs";
import {isQuarantined} from "./quarantine.mjs";

export const THUMBNAIL_WIDTH=320;
export const THUMBNAIL_HEIGHT=320;
export const THUMBNAIL_FORMAT="image/jpeg";
export const DEFAULT_THUMBNAIL_LIMITS=Object.freeze({maxInputBytes:256*1024*1024,maxOutputBytes:16*1024*1024,timeoutMs:60*1000});
const VIDEO_EXTS=new Set([".mp4",".webm"]);
const IMAGE_EXTS=new Set([".jpg",".jpeg",".png",".webp",".gif"]);
const fail=code=>{throw new Error(code);};
const safePath=p=>typeof p==="string"&&isAbsolute(p)&&!/[\u0000-\u001f\u007f]/.test(p);
const localPath=p=>typeof p==="string"&&p.length>0&&!/[\u0000-\u001f\u007f]/.test(p)&&!p.startsWith("-")&&!/^[a-z][a-z0-9+.-]*:/i.test(p);

function extOf(key){
 const i=key.lastIndexOf(".");
 return i<0?"":key.slice(i).toLowerCase();
}

export function thumbnailPlan(bucket,key){
 const result={bucket,key,keepOriginal:true,outputKey:null,width:THUMBNAIL_WIDTH,height:THUMBNAIL_HEIGHT,format:THUMBNAIL_FORMAT};
 if(!validBucket(bucket)||!validObjectKey(key)||isQuarantined(key))return result;
 const ext=extOf(key);
 if(!VIDEO_EXTS.has(ext)&&!IMAGE_EXTS.has(ext))return result;
 result.outputKey=key.slice(0,key.lastIndexOf("."))+".thumb.jpg";
 return result;
}

export function thumbnailFfmpegArgs(plan,srcPath,destPath){
 if(!plan||plan.outputKey==null||!localPath(srcPath)||!localPath(destPath)||srcPath===destPath)return null;
 return ["-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","file,pipe","-threads","1","-i",srcPath,"-frames:v","1","-vf","scale="+THUMBNAIL_WIDTH+":"+THUMBNAIL_HEIGHT+":force_original_aspect_ratio=decrease","-an","-sn","-dn","-map_metadata","-1","-q:v","3","-f","image2","-n",destPath];
}

function run(program,args,{timeoutMs}){
 return new Promise((resolveRun,reject)=>{
  const child=spawn(program,args,{shell:false,stdio:["ignore","pipe","pipe"],env:{PATH:process.env.PATH,LANG:"C",LC_ALL:"C"}});
  let size=0,out=[],done=false,failure=null;
  const finish=(error,result)=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolveRun(result);};
  const stop=code=>{failure??=new Error(code);child.kill("SIGKILL");};
  const timer=setTimeout(()=>stop("process-timeout"),timeoutMs);
  child.on("error",()=>finish(new Error("process-unavailable")));
  child.stdout.on("data",chunk=>{size+=chunk.length;if(size>65536)stop("process-output-limit");else out.push(chunk);});
  child.stderr.on("data",chunk=>{size+=chunk.length;if(size>65536)stop("process-output-limit");});
  child.on("close",code=>finish(failure??(code===0?null:new Error("process-failed")),Buffer.concat(out).toString("utf8")));
 });
}

async function probeVideo(path,timeoutMs){
 let raw;
 try{raw=await run("ffprobe",["-v","error","-protocol_whitelist","file,pipe","-show_entries","stream=codec_type,codec_name,width,height","-of","json",path],{timeoutMs});}
 catch{fail("thumbnail-invalid-input");}
 let value;
 try{value=JSON.parse(raw);}catch{fail("thumbnail-invalid-input");}
 const video=(value.streams||[]).filter(s=>s.codec_type==="video");
 if(!Array.isArray(value.streams)||video.length!==1)fail("thumbnail-invalid-input");
 return video[0];
}

async function digest(path){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const hash=createHash("sha256");
  const buffer=Buffer.alloc(65536);
  let position=0;
  while(true){
   const {bytesRead}=await file.read(buffer,0,buffer.length,position);
   if(!bytesRead)break;
   hash.update(buffer.subarray(0,bytesRead));
   position+=bytesRead;
  }
  return hash.digest("hex");
 }finally{await file.close();}
}

export async function generateThumbnail(job){
 if(!job||typeof job!=="object"||Array.isArray(job))fail("thumbnail-invalid-job");
 const plan=thumbnailPlan(job.bucket,job.key);
 if(plan.outputKey===null)fail("thumbnail-invalid-source-object");
 if(!safePath(job.sourcePath)||!safePath(job.destPath)||resolve(job.sourcePath)===resolve(job.destPath))fail("absolute-local-path-required");
 if(job.limits!==undefined&&(!job.limits||typeof job.limits!=="object"||Array.isArray(job.limits)))fail("thumbnail-invalid-limit");
 const limits={...DEFAULT_THUMBNAIL_LIMITS,...(job.limits??{})};
 for(const [key,value]of Object.entries(limits)){
  if(!(key in DEFAULT_THUMBNAIL_LIMITS)||!Number.isSafeInteger(value)||value<1||value>DEFAULT_THUMBNAIL_LIMITS[key])fail("thumbnail-invalid-limit");
 }
 let source;
 try{source=await lstat(job.sourcePath);}catch{fail("thumbnail-input-missing");}
 if(source.isSymbolicLink())fail("thumbnail-symlink-source");
 if(!source.isFile()||source.size<=0||source.size>limits.maxInputBytes)fail("thumbnail-source-size-limit");
 try{await lstat(job.destPath);fail("thumbnail-output-exists");}catch(error){if(error.message==="thumbnail-output-exists")throw error;if(error.code!=="ENOENT")throw error;}
 // Source must decode to exactly one video stream; anything else (text,
 // audio-only, corrupt) is a clean invalid-input failure, no output.
 await probeVideo(job.sourcePath,limits.timeoutMs);
 const args=thumbnailFfmpegArgs(plan,job.sourcePath,job.destPath);
 if(args===null)fail("thumbnail-invalid-source-object");
 try{await run("ffmpeg",args,{timeoutMs:limits.timeoutMs});}
 catch(error){
  await rm(job.destPath,{force:true});
  if(error.message==="process-timeout")fail("thumbnail-process-timeout");
  if(error.message==="process-unavailable")fail("thumbnail-process-unavailable");
  fail("thumbnail-ffmpeg-failed");
 }
 const out=await probeVideo(job.destPath,limits.timeoutMs);
 // probeVideo already rejects non-video input; now check the still itself.
 const width=Number(out.width),height=Number(out.height);
 if(out.codec_name!=="mjpeg"||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||width>THUMBNAIL_WIDTH||height>THUMBNAIL_HEIGHT){
  await rm(job.destPath,{force:true});
  fail("thumbnail-output-invalid");
 }
 const info=await lstat(job.destPath);
 if(!info.isFile()||info.size<=0||info.size>limits.maxOutputBytes){
  await rm(job.destPath,{force:true});
  fail("thumbnail-output-size-limit");
 }
 const sha256=await digest(job.destPath);
 return {outputPath:job.destPath,outputKey:plan.outputKey,width,height,format:THUMBNAIL_FORMAT,sha256,sizeBytes:info.size};
}
