import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {tmpdir} from "node:os";
import {join} from "node:path";
import Fastify from "fastify";
import {registerMediaValidation} from "../apps/api/src/media-validation.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";

test("private media catalog fails closed for oversize, directory and digest mismatch",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"pinu-media-boundary-"));
 const app=Fastify();registerMediaValidation(app);
 const keys=["MEDIA_VALIDATION_GENERATION","MEDIA_VALIDATION_CATALOG_FILE","MEDIA_VALIDATION_CATALOG_SHA256"];
 const before=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const valid=await readFile(new URL("../docs/verification/20261207-media-r05/media-validation-catalog.json",import.meta.url));
 const good=join(dir,"catalog.json"),large=join(dir,"large.json");await writeFile(good,valid);await writeFile(large,Buffer.alloc(32769,32));
 const digest=b=>createHash("sha256").update(b).digest("hex");
 try{
  process.env.MEDIA_VALIDATION_GENERATION=GENERATION;
  for(const [file,sha,status] of [[good,digest(valid),200],[good,"0".repeat(64),503],[large,digest(Buffer.alloc(32769,32)),503],[dir,digest(valid),503]]){
   process.env.MEDIA_VALIDATION_CATALOG_FILE=file;process.env.MEDIA_VALIDATION_CATALOG_SHA256=sha;
   const r=await app.inject({method:"GET",url:"/api/v1/media/validation"});
   assert.equal(r.statusCode,status);assert.equal(r.headers["cache-control"],"private, no-store");
  }
  delete process.env.MEDIA_VALIDATION_GENERATION;
  assert.equal((await app.inject({method:"GET",url:"/api/v1/media/validation"})).statusCode,404);
 }finally{await app.close();for(const k of keys){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}await rm(dir,{recursive:true,force:true});}
});
