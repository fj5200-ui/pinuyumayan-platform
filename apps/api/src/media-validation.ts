import type {FastifyInstance} from "fastify";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {isMediaCatalog,mediaValidationEnabled,mediaCatalogSchema} from "../../../packages/platform-contract/media.ts";
import {apiErrorSchema} from "../../../packages/platform-contract/errors.ts";
export function registerMediaValidation(app:FastifyInstance){
 app.get("/api/v1/media/validation",{schema:{response:{200:mediaCatalogSchema,404:apiErrorSchema,503:apiErrorSchema}}},async(req,reply)=>{
  reply.header("cache-control","private, no-store");
  if(!mediaValidationEnabled(process.env.MEDIA_VALIDATION_GENERATION))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{
   const file=process.env.MEDIA_VALIDATION_CATALOG_FILE,expected=process.env.MEDIA_VALIDATION_CATALOG_SHA256;
   if(!file||!expected||!/^[a-f0-9]{64}$/.test(expected))throw Error("catalog not configured");
   const data=await readFile(file);if(data.length>32768||createHash("sha256").update(data).digest("hex")!==expected)throw Error("catalog digest mismatch");
   const value:unknown=JSON.parse(data.toString("utf8"));if(!isMediaCatalog(value))throw Error("invalid catalog");
   return value;
  }catch{return reply.code(503).send({code:"MEDIA_UNAVAILABLE",requestId:req.id});}
 });
}
