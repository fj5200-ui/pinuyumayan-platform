import assert from "node:assert/strict";
import {test} from "node:test";
import {discardResponse,readBoundedJson} from "../apps/web/lib/bounded-json.ts";

function chunks(parts,headers={}){
 let pulls=0,cancelled=false;
 const response=new Response(new ReadableStream({
  pull(c){if(pulls<parts.length)c.enqueue(parts[pulls++]);else c.close();},
  cancel(){cancelled=true;}
 }),{headers});
 return {response,get pulls(){return pulls;},get cancelled(){return cancelled;}};
}
const enc=new TextEncoder();
test("UTF-8 split across chunks preserves Traditional Chinese and astral characters at exact original budget",async()=>{
 const raw=JSON.stringify({title:"卑南族𠮷語 Inabayan"});
 const f=chunks(Array.from(enc.encode(raw),byte=>Uint8Array.of(byte)));
 assert.deepEqual(await readBoundedJson(f.response,raw.length),JSON.parse(raw));
 assert.equal(f.response.body.locked,false);
});
test("oversized streaming body is cancelled before the remaining data arrives",async()=>{
 const f=chunks(Array.from({length:100},()=>enc.encode("x".repeat(100))));
 await assert.rejects(readBoundedJson(f.response,150),/oversized/);
 assert.ok(f.pulls<10);
 assert.equal(f.cancelled,true);
 assert.equal(f.response.body.locked,false);
});
test("oversized advertised uncompressed response is cancelled",async()=>{
 const f=chunks(Array.from({length:20},()=>enc.encode("x")),{"content-length":"1000"});
 await assert.rejects(readBoundedJson(f.response,10),/oversized/);
 assert.ok(f.pulls<3);
 assert.equal(f.cancelled,true);
});
test("a compressed wire content-length is not compared to decoded text length",async()=>{
 const f=chunks([enc.encode("{}")],{"content-length":"1000","content-encoding":"gzip"});
 assert.deepEqual(await readBoundedJson(f.response,2),{});
});
test("truncated and invalid UTF-8 is rejected without retaining a reader lock",async()=>{
 for(const bytes of [Uint8Array.of(34,0xe4,0xbd),Uint8Array.of(34,0xff,34)]){
  const f=chunks([bytes]);
  await assert.rejects(readBoundedJson(f.response,20));
  assert.equal(f.response.body.locked,false);
 }
});
test("invalid JSON fails closed; empty body is rejected",async()=>{
 const f=chunks([enc.encode("invalid")]);
 await assert.rejects(readBoundedJson(f.response,20));
 assert.equal(f.response.body.locked,false);
 await assert.rejects(readBoundedJson(new Response(null),20),/empty/);
});
test("unconsumed error responses release their streaming bodies",async()=>{
 const f=chunks(Array.from({length:20},()=>enc.encode("x")));
 await discardResponse(f.response);
 assert.equal(f.cancelled,true);
});
