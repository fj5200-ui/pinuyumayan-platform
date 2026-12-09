// S3-01 (V3.2 Batch 2): fail-closed public/private read boundary.
import test from "node:test";
import assert from "node:assert/strict";
import {authorizeRead,VISIBILITIES} from "../src/read-access.mjs";

const pub={bucket:"public",key:"clips/a.mp4",visibility:"public",exists:true};
const priv={bucket:"private-media",key:"inbox/r01.wav",visibility:"private",exists:true};

test("public object is readable without authorisation",()=>{
 const r=authorizeRead(pub);
 assert.equal(r.allowed,true);
 assert.equal(r.status,200);
 assert.equal(r.reason,"allowed");
});

test("private object is readable only when authorised",()=>{
 assert.deepEqual(authorizeRead(priv,{authorized:true}),{allowed:true,status:200,reason:"allowed"});
 for(const opts of [undefined,{},{authorized:false},{authorized:"yes"},{authorized:1}]){
  const r=authorizeRead(priv,opts);
  assert.equal(r.allowed,false);
  assert.equal(r.status,403);
  assert.equal(r.reason,"denied");
 }
});

test("missing object is 404 for everyone and leaks no existence",()=>{
 for(const record of [{...pub,exists:false},{...priv,exists:false},{...pub,exists:undefined}]){
  assert.equal(authorizeRead(record).status,404);
  assert.equal(authorizeRead(record,{authorized:true}).status,404);
  assert.equal(authorizeRead(record).allowed,false);
 }
});

test("unknown visibility fails closed even when authorised",()=>{
 const r=authorizeRead({...pub,visibility:"internal"},{authorized:true});
 assert.equal(r.allowed,false);
 assert.equal(r.status,403);
 assert.equal(r.reason,"denied");
});

test("invalid bucket, key or record never allows a read",()=>{
 for(const record of [null,undefined,"x",[],{...pub,bucket:"a/b"},{...pub,bucket:""},{...pub,key:"../x"},{...pub,key:""},{...pub,key:"a//b"}]){
  const r=authorizeRead(record,{authorized:true});
  assert.equal(r.allowed,false);
  assert.equal(r.status,404);
 }
 assert.deepEqual(VISIBILITIES,["public","private"]);
});
