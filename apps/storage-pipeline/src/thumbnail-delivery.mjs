// S3-03 (V3.2 Batch 3): thumbnail store-and-deliver through the local
// test store, following the existing receipt.json conventions of the
// transcode worker (schema 1, state "ready", keepOriginal true,
// publishAllowed false). Synthetic fixtures only; never formal objects.
//
// A stored object is one private directory under a private 0700 store
// root, named by sha256(JSON([bucket, key, sourceSha256])) — the same id
// scheme as the transcode worker, so one source maps to one directory.
// The directory holds thumbnail.jpg plus receipt.json; the receipt is
// the only index entry. A directory without receipt.json is incomplete
// and never deliverable.
//
// Public delivery goes through the existing authorizeRead fail-closed
// check: the receipt records the source object's visibility and the
// thumbnail inherits it, so a private object's thumbnail is 403 to an
// unauthorised caller. A missing or malformed receipt is 404 for
// everyone, leaking no existence. A stored thumbnail whose bytes no
// longer match the receipt is an integrity failure, never served.
//
// Production SeaweedFS wiring is NOT in this module: the S3 gateway on
// this host (127.0.0.1:18333, SeaweedFS 30GB 4.56) denies anonymous
// access, no S3 credentials are available to this batch,
// autoCreateBucket is false, and no thumbnail bucket has been
// provisioned. Uploading receipt-backed thumbnails to SeaweedFS and
// serving them from the public media endpoint needs a MAIN decision
// (see README).
import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {open,lstat,mkdir,mkdtemp,chmod,realpath,rm,link} from "node:fs/promises";
import {isAbsolute,resolve,join} from "node:path";
import {validBucket,validObjectKey} from "./object-path.mjs";
import {authorizeRead,VISIBILITIES} from "./read-access.mjs";
import {generateThumbnail,thumbnailPlan,THUMBNAIL_FORMAT,THUMBNAIL_WIDTH,THUMBNAIL_HEIGHT,DEFAULT_THUMBNAIL_LIMITS} from "./thumbnail.mjs";

export const THUMBNAIL_FILE="thumbnail.jpg";
export const THUMBNAIL_RECEIPT_SCHEMA=1;
export const THUMBNAIL_MAX_BYTES=DEFAULT_THUMBNAIL_LIMITS.maxOutputBytes;

const fail=code=>{throw new Error(code);};
const deny=(status,reason)=>({allowed:false,status,reason});
const safePath=p=>typeof p==="string"&&isAbsolute(p)&&!/[\u0000-\u001f\u007f]/.test(p);
const shaRe=/^[a-f0-9]{64}$/;

export function thumbnailStoreId(bucket,key,sourceSha256){
 if(!validBucket(bucket)||!validObjectKey(key)||typeof sourceSha256!=="string"||!shaRe.test(sourceSha256))return null;
 return createHash("sha256").update(JSON.stringify([bucket,key,sourceSha256])).digest("hex");
}

async function privateRoot(root){
 const path=resolve(root);
 try{await mkdir(path,{mode:0o700});}catch(error){if(error.code!=="EEXIST")throw error;}
 const info=await lstat(path);
 if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.uid!==process.geteuid())fail("private-output-root-required");
 if(await realpath(path)!==path)fail("symlink-output-root");
 return path;
}

async function snapshot(source,destination,expected,limit){
 let resolved;
 try{resolved=await realpath(source);}catch(error){if(error.code==="ENOENT")fail("thumbnail-input-missing");throw error;}
 if(resolved!==resolve(source))fail("thumbnail-symlink-source");
 const input=await open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let output;
 try{
  const before=await input.stat();
  if(!before.isFile()||before.size<=0||before.size>limit)fail("thumbnail-source-size-limit");
  output=await open(destination,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
  const hash=createHash("sha256");let bytes=0;
  const buffer=Buffer.alloc(65536);
  while(true){
   const {bytesRead}=await input.read(buffer,0,buffer.length,bytes);
   if(!bytesRead)break;
   if(bytes+bytesRead>limit)fail("thumbnail-source-size-limit");
   hash.update(buffer.subarray(0,bytesRead));
   let written=0;
   while(written<bytesRead){
    const result=await output.write(buffer,written,bytesRead-written,bytes+written);
    if(result.bytesWritten<=0)fail("thumbnail-snapshot-write-failed");
    written+=result.bytesWritten;
   }
   bytes+=bytesRead;
  }
  await output.sync();
  const after=await input.stat();
  if(before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)fail("thumbnail-source-changed");
  const sha256=hash.digest("hex");
  if(sha256!==expected)fail("thumbnail-source-sha256-mismatch");
  return {bytes,sha256};
 }finally{
  if(output)await output.close();
  await input.close();
 }
}

/**
 * Store a synthetic video/image fixture object and its generated
 * thumbnail in the local test store. The source is snapshotted and
 * hash-verified, the thumbnail is generated from the snapshot only,
 * and the receipt records the thumbnail key, SHA-256, dimensions and
 * format. A failed run removes its own directory; nothing partial is
 * left deliverable. No bucket listing, upload, deletion, publication
 * or purge. Consumers must require receipt.json.
 */
export async function storeThumbnail(job){
 if(!job||typeof job!=="object"||Array.isArray(job))fail("thumbnail-invalid-job");
 const plan=thumbnailPlan(job.bucket,job.key);
 if(plan.outputKey===null)fail("thumbnail-invalid-source-object");
 if(!VISIBILITIES.includes(job.visibility))fail("thumbnail-invalid-visibility");
 if(typeof job.sourceSha256!=="string"||!shaRe.test(job.sourceSha256))fail("thumbnail-source-sha256-required");
 if(!safePath(job.sourcePath)||!safePath(job.storeRoot))fail("absolute-local-path-required");
 if(job.limits!==undefined&&(!job.limits||typeof job.limits!=="object"||Array.isArray(job.limits)))fail("thumbnail-invalid-limit");
 const limits={...DEFAULT_THUMBNAIL_LIMITS,...(job.limits??{})};
 for(const [key,value]of Object.entries(limits)){
  if(!(key in DEFAULT_THUMBNAIL_LIMITS)||!Number.isSafeInteger(value)||value<1||value>DEFAULT_THUMBNAIL_LIMITS[key])fail("thumbnail-invalid-limit");
 }
 const root=await privateRoot(job.storeRoot);
 const id=thumbnailStoreId(job.bucket,job.key,job.sourceSha256);
 const directory=join(root,id);
 try{await mkdir(directory,{mode:0o700});}catch(error){
  if(error.code==="EEXIST")fail("thumbnail-output-exists");
  throw error;
 }
 let stage;
 try{
  stage=await mkdtemp(join(directory,".staging-"));
  const stagedSource=join(stage,"source");
  const stagedThumb=join(stage,THUMBNAIL_FILE);
  const integrity=await snapshot(job.sourcePath,stagedSource,job.sourceSha256,limits.maxInputBytes);
  const thumb=await generateThumbnail({bucket:job.bucket,key:job.key,sourcePath:stagedSource,destPath:stagedThumb,limits});
  await chmod(stagedThumb,0o600);
  await link(stagedThumb,join(directory,THUMBNAIL_FILE));
  const receipt={
   schema:THUMBNAIL_RECEIPT_SCHEMA,state:"ready",createdAt:new Date().toISOString(),
   keepOriginal:true,publishAllowed:false,visibility:job.visibility,
   source:{bucket:job.bucket,key:job.key,...integrity},
   thumbnail:{key:thumb.outputKey,file:THUMBNAIL_FILE,contentType:thumb.format,width:thumb.width,height:thumb.height,bytes:thumb.sizeBytes,sha256:thumb.sha256}
  };
  const receiptText=JSON.stringify(receipt,null,2)+"\n";
  const receiptStage=join(directory,".receipt-prepared.json");
  const receiptFile=await open(receiptStage,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
  try{await receiptFile.writeFile(receiptText);await receiptFile.sync();}finally{await receiptFile.close();}
  await rm(stage,{recursive:true});
  await link(receiptStage,join(directory,"receipt.json"));
  // A committed receipt stays valid even if redundant-link cleanup fails.
  await rm(receiptStage).catch(()=>{});
  return {directory,receipt,receiptSha256:createHash("sha256").update(receiptText).digest("hex"),thumbnail:receipt.thumbnail};
 }catch(error){
  await rm(directory,{recursive:true,force:true});
  throw error;
 }
}

function validReceipt(receipt,bucket,key){
 if(!receipt||typeof receipt!=="object"||Array.isArray(receipt))return false;
 if(receipt.schema!==THUMBNAIL_RECEIPT_SCHEMA||receipt.state!=="ready")return false;
 if(!VISIBILITIES.includes(receipt.visibility))return false;
 if(receipt.keepOriginal!==true||receipt.publishAllowed!==false)return false;
 const source=receipt.source,thumb=receipt.thumbnail;
 if(!source||typeof source!=="object")return false;
 if(source.bucket!==bucket||source.key!==key)return false;
 if(typeof source.sha256!=="string"||!shaRe.test(source.sha256))return false;
 if(!Number.isSafeInteger(source.bytes)||source.bytes<=0)return false;
 if(!thumb||typeof thumb!=="object")return false;
 if(thumb.key!==thumbnailPlan(bucket,key).outputKey)return false;
 if(thumb.file!==THUMBNAIL_FILE||thumb.contentType!==THUMBNAIL_FORMAT)return false;
 if(!Number.isSafeInteger(thumb.width)||thumb.width<=0||thumb.width>THUMBNAIL_WIDTH)return false;
 if(!Number.isSafeInteger(thumb.height)||thumb.height<=0||thumb.height>THUMBNAIL_HEIGHT)return false;
 if(!Number.isSafeInteger(thumb.bytes)||thumb.bytes<=0||thumb.bytes>THUMBNAIL_MAX_BYTES)return false;
 if(typeof thumb.sha256!=="string"||!shaRe.test(thumb.sha256))return false;
 return true;
}

/**
 * Deliver a stored thumbnail through the authorizeRead fail-closed
 * check. Returns {allowed:false,status,reason} with no content when
 * the object is missing (404, whether or not the caller is authorised)
 * or a private/unpublished thumbnail is requested without authorisation (403).
 * On success returns the verified bytes plus key, format, dimensions,
 * size and SHA-256. A stored thumbnail whose bytes no longer match
 * its receipt throws thumbnail-delivery-integrity-failed instead of
 * serving corrupt bytes.
 */
export async function deliverThumbnail(job){
 if(!job||typeof job!=="object"||Array.isArray(job))return deny(404,"not-found");
 if(!safePath(job.storeRoot))return deny(404,"not-found");
 const id=thumbnailStoreId(job.bucket,job.key,job.sourceSha256);
 if(id===null)return deny(404,"not-found");
 const directory=join(resolve(job.storeRoot),id);
 let receipt;
 try{
  for(const path of [resolve(job.storeRoot),directory]){
   const info=await lstat(path);
   if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o077)!==0||info.uid!==process.geteuid()||await realpath(path)!==path)return deny(404,"not-found");
  }
 }catch{return deny(404,"not-found");}
 try{
  const handle=await open(join(directory,"receipt.json"),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const stat=await handle.stat();
   if(!stat.isFile()||stat.size<=0||stat.size>16384)return deny(404,"not-found");
   const buf=Buffer.alloc(stat.size);
   const {bytesRead}=await handle.read(buf,0,buf.length,0);
   if(bytesRead!==stat.size)return deny(404,"not-found");
   receipt=JSON.parse(buf.toString("utf8"));
  }finally{await handle.close();}
 }catch{return deny(404,"not-found");}
 if(!validReceipt(receipt,job.bucket,job.key)||receipt.source.sha256!==job.sourceSha256)return deny(404,"not-found");
 const thumbPath=join(directory,THUMBNAIL_FILE);
 let info;
 try{info=await lstat(thumbPath);}catch{info=null;}
 const exists=info!==null&&info.isFile()&&!info.isSymbolicLink();
 const decision=authorizeRead({bucket:job.bucket,key:receipt.thumbnail.key,visibility:receipt.publishAllowed===true?receipt.visibility:"private",exists},{authorized:job.authorized===true});
 if(!decision.allowed)return {allowed:false,status:decision.status,reason:decision.reason};
 // Authorised: serve only bytes that still match the receipt.
 let handle;
 try{handle=await open(thumbPath,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}
 catch{fail("thumbnail-delivery-integrity-failed");}
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size<=0||stat.size>THUMBNAIL_MAX_BYTES||stat.size!==receipt.thumbnail.bytes)fail("thumbnail-delivery-integrity-failed");
  const bytes=Buffer.alloc(stat.size);
  const {bytesRead}=await handle.read(bytes,0,bytes.length,0);
  if(bytesRead!==stat.size)fail("thumbnail-delivery-integrity-failed");
  const sha256=createHash("sha256").update(bytes).digest("hex");
  if(sha256!==receipt.thumbnail.sha256)fail("thumbnail-delivery-integrity-failed");
  return {allowed:true,status:200,reason:"allowed",key:receipt.thumbnail.key,format:receipt.thumbnail.contentType,width:receipt.thumbnail.width,height:receipt.thumbnail.height,sizeBytes:stat.size,sha256,bytes};
 }finally{await handle.close();}
}
