// Run with node --conditions=react-server tests/r72-public-body-adapters.mjs.
import assert from "node:assert/strict";
import {readHeritage,readHeritageDetail} from "../apps/web/lib/heritage-upstream.ts";
import {readKnowledge} from "../apps/web/lib/knowledge-upstream.ts";
import {readSearch} from "../apps/web/lib/search-upstream.ts";
import {readLanguage} from "../apps/web/lib/language-upstream.ts";
import {readHome} from "../apps/web/lib/home-upstream.ts";
import {GENERATION} from "../packages/platform-contract/status.ts";
process.env.STATUS_API_ORIGIN="http://127.0.0.1:1";
const original=globalThis.fetch;
let count=0;
function stream(status=200){
 let pulls=0,cancelled=false;
 const response=new Response(new ReadableStream({
  pull(c){pulls++;if(pulls<=12)c.enqueue(new Uint8Array(1024*1024).fill(65));else c.close();},
  cancel(){cancelled=true;}
 }),{status,headers:{"content-type":"application/json"}});
 return {response,get pulls(){return pulls},get cancelled(){return cancelled}};
}
const heritageQuery={q:"",category:"all",page:1,limit:20};
try{
 for(const [name,call] of [
  ["heritage",()=>readHeritage("culture",heritageQuery)],
  ["knowledge",()=>readKnowledge({q:"",page:1,limit:20})],
  ["search",()=>readSearch({q:"測試",page:1,limit:20})],
  ["language",()=>readLanguage({q:"測試",page:1,limit:20})],
  ["home",()=>readHome()],
 ]){
  const f=stream();let requests=0;globalThis.fetch=async()=>{requests++;return f.response;};
  assert.equal(await call(),null);
  assert.equal(requests,1,name+" requests");
  assert.equal(f.cancelled,true,name+" cancel");
  assert.ok(f.pulls<12,name+" pulls");
  console.log("PASS",name,"oversize cancelled at",f.pulls,"MiB supplied");count++;
 }
 const f=stream(404);globalThis.fetch=async()=>f.response;
 assert.deepEqual(await readHeritageDetail("culture","a".repeat(64)),{status:404,item:null});
 assert.equal(f.cancelled,true);console.log("PASS 404 status preserved and body cancelled");count++;
 const value={schemaVersion:"1.0.0",generation:GENERATION,kind:"culture",page:1,limit:20,total:0,items:[]};
 globalThis.fetch=async()=>Response.json(value);
 assert.deepEqual(await readHeritage("culture",heritageQuery),value);
 console.log("PASS valid contract preserved");count++;
 console.log("ADAPTER_PASS="+count);
}finally{globalThis.fetch=original;}
