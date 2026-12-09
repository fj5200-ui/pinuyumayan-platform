import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {CMS_ROUTES,existsPageForRoute} from "../apps/web/lib/cms-nav.ts";

function runtime(callback){
 const root=mkdtempSync(join(tmpdir(),"pinu-cms-runtime-"));
 const start=join(root,"apps/web");
 const old=process.env.NODE_ENV;
 process.env.NODE_ENV="production";
 mkdirSync(join(start,".next/server"),{recursive:true});
 try{callback({root,start,manifest:join(start,".next/server/app-paths-manifest.json")});}
 finally{
  if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;
  rmSync(root,{recursive:true,force:true});
 }
}
test("CMS route registry is available independently of runtime docs and source files",()=>{
 assert.equal(CMS_ROUTES.length,83);
 runtime(({start,manifest})=>{
  writeFileSync(manifest,JSON.stringify({"/cms/events/page":"app/cms/events/page.js"}));
  assert.equal(existsPageForRoute("cms-events",start),true);
 });
});
test("compiled route manifest does not make a planned page available",()=>{
 runtime(({start,manifest})=>{
  writeFileSync(manifest,JSON.stringify({"/cms/events/page":"app/cms/events/page.js"}));
  assert.equal(existsPageForRoute("cms-culture",start),false);
 });
});
test("production ignores leftover source files when compiled route is absent",()=>{
 runtime(({start,manifest})=>{
  mkdirSync(join(start,"app/cms/culture"),{recursive:true});
  writeFileSync(join(start,"app/cms/culture/page.tsx"),"not compiled");
  writeFileSync(manifest,"{}");
  assert.equal(existsPageForRoute("cms-culture",start),false);
 });
});
test("missing or invalid production manifest fails closed",()=>{
 runtime(({start,manifest})=>{
  assert.equal(existsPageForRoute("cms-events",start),false);
  for(const value of ["not json","null","[]",'{"\\/cms/events/page":"../../outside.js"}']){
   writeFileSync(manifest,value);
   assert.equal(existsPageForRoute("cms-events",start),false);
  }
 });
});
test("only registered CMS route IDs can be marked available",()=>{
 runtime(({start,manifest})=>{
  writeFileSync(manifest,JSON.stringify({"/cms/unknown/page":"app/cms/unknown/page.js"}));
  assert.equal(existsPageForRoute("cms-unknown",start),false);
  assert.equal(existsPageForRoute("../../events",start),false);
 });
});
