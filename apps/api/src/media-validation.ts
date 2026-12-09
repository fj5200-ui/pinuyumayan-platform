import type {FastifyInstance} from "fastify";
import {open} from "node:fs/promises";
import {constants} from "node:fs";
import {createHash} from "node:crypto";
import {isMediaCatalog,mediaValidationEnabled,mediaCatalogSchema} from "../../../packages/platform-contract/media.ts";
import {apiErrorSchema} from "../../../packages/platform-contract/errors.ts";
// Bound the actual read, including a file that grows between stat and read.
const MAX_CATALOG_BYTES=32768;
async function readCatalogFile(file:string):Promise<Buffer>{
 const handle=await open(file,constants.O_RDONLY|constants.O_NONBLOCK);
 try{
  const info=await handle.stat();
  if(!info.isFile()||info.size>MAX_CATALOG_BYTES)throw Error("catalog size/type");
  const buffer=Buffer.alloc(MAX_CATALOG_BYTES+1);let used=0;
  while(used<buffer.length){const {bytesRead}=await handle.read(buffer,used,buffer.length-used,null);if(!bytesRead)break;used+=bytesRead;}
  if(used>MAX_CATALOG_BYTES)throw Error("catalog size");
  return buffer.subarray(0,used);
 }finally{await handle.close();}
}
export function registerMediaValidation(app:FastifyInstance){
 app.get("/api/v1/media/validation",{schema:{response:{200:mediaCatalogSchema,404:apiErrorSchema,503:apiErrorSchema}}},async(req,reply)=>{
  reply.header("cache-control","private, no-store");
  if(!mediaValidationEnabled(process.env.MEDIA_VALIDATION_GENERATION))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{
   const file=process.env.MEDIA_VALIDATION_CATALOG_FILE,expected=process.env.MEDIA_VALIDATION_CATALOG_SHA256;
   if(!file||!expected||!/^[a-f0-9]{64}$/.test(expected))throw Error("catalog not configured");
   const data=await readCatalogFile(file);if(createHash("sha256").update(data).digest("hex")!==expected)throw Error("catalog digest mismatch");
   const value:unknown=JSON.parse(data.toString("utf8"));if(!isMediaCatalog(value))throw Error("invalid catalog");
   return value;
  }catch{return reply.code(503).send({code:"MEDIA_UNAVAILABLE",requestId:req.id});}
 });
}
