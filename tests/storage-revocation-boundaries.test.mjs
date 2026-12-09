import test from "node:test";
import assert from "node:assert/strict";
import {purgePlanForEvent,revokePlan} from "../apps/storage-pipeline/src/cache.mjs";
import {quarantinePath,restorePath,isQuarantined} from "../apps/storage-pipeline/src/quarantine.mjs";
test("purge rejects path traversal, empty segments, backslashes, control chars and invalid bucket",()=>{
 for(const key of ["../private/x.wav","./a.wav","x//y.wav","x\\y.wav","x\u0000.wav","\ud800.wav"]){
  assert.equal(purgePlanForEvent({FullPath:"/buckets/public/"+key}),null);
  assert.deepEqual(revokePlan("public",[key]),[]);
 }
 assert.equal(purgePlanForEvent({FullPath:"/buckets/../private/x.wav"}),null);
 assert.deepEqual(revokePlan("a/b",["x.wav"]),[]);
});
test("purge encodes each object segment, retaining literal unicode, percent, query and fragment characters",()=>{
 const p=purgePlanForEvent({FullPath:"/buckets/public/資料/a?#%聲.wav"});
 assert.deepEqual(p.edgeUrls,["https://media.pinuyumayan.tw/public/%E8%B3%87%E6%96%99/a%3F%23%25%E8%81%B2.wav","https://media.pinuyumayan.tw/public/%E8%B3%87%E6%96%99/a%3F%23%25%E8%81%B2.m4a","https://media.pinuyumayan.tw/public/%E8%B3%87%E6%96%99/a%3F%23%25%E8%81%B2.opus"]);
 assert.equal(new URL(p.edgeUrls[0]).search,"");
 assert.equal(new URL(p.edgeUrls[0]).hash,"");
});
test("explicit revocation includes both WAV derivatives, deduplicates keys, and leaves non-WAV independent",()=>{
 const p=revokePlan("public",["x.WAV","x.WAV","y.png",""]);
 assert.equal(p.length,2);
 assert.deepEqual(p[0].edgeUrls,["https://media.pinuyumayan.tw/public/x.WAV","https://media.pinuyumayan.tw/public/x.m4a","https://media.pinuyumayan.tw/public/x.opus"]);
 assert.equal(p[0].action,"delete");
 assert.deepEqual(p[1].edgeUrls,["https://media.pinuyumayan.tw/public/y.png"]);
 assert.deepEqual(revokePlan("public",null),[]);
});
test("event actions are limited to known lifecycle changes",()=>{
 for(const action of ["create","update","delete"])assert.equal(purgePlanForEvent({FullPath:"/buckets/public/x",action}).action,action);
 for(const action of ["unexpected",false,42])assert.equal(purgePlanForEvent({FullPath:"/buckets/public/x",action}),null);
});
test("quarantine rejects unsafe and nested keys",()=>{
 for(const k of ["../x","a/../x","a//x","_quarantine","_quarantine/oversize/x","x\\y"])assert.throws(()=>quarantinePath(k,"oversize"));
 assert.equal(isQuarantined(null),false);
});
test("restore refuses unknown reasons and ambiguous/nested keys",()=>{
 for(const k of ["_quarantine/unknown/x","_quarantine/oversize/../x","_quarantine/oversize/_quarantine/x","_quarantine/oversize/","_quarantine"])assert.equal(restorePath(k),null);
 const key="族語/聲音 #%.wav";
 assert.equal(restorePath(quarantinePath(key,"mime-mismatch")),key);
});
