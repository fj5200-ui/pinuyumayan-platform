// S3-03 (V3.2 Batch 3): thumbnail store-and-deliver end to end over the
// local test store. Synthetic fixtures only; no formal objects, no
// SeaweedFS writes.
import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtemp,readFile,writeFile,lstat,readdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {storeThumbnail,deliverThumbnail,thumbnailStoreId,THUMBNAIL_FILE} from "../src/thumbnail-delivery.mjs";

const run=promisify(execFile);
const fixture=async fn=>{const root=await mkdtemp(join(tmpdir(),"pinu-thumb-deliver-"));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}};
async function makeVideo(path){
 await run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=size=640x360:rate=10:duration=2","-c:v","libx264","-pix_fmt","yuv420p","-an","-y",path]);
}
async function sha256(path){const hash=createHash("sha256");hash.update(await readFile(path));return hash.digest("hex");}
async function probeImage(path){
 const {stdout}=await run("ffprobe",["-v","error","-show_entries","stream=codec_type,codec_name,width,height","-of","json",path]);
 return JSON.parse(stdout);
}

test("public source: unpublished derivative requires authorisation; verified delivery",()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"a.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src);
 const stored=await storeThumbnail({bucket:"public",key:"clips/a.mp4",visibility:"public",sourcePath:src,sourceSha256,storeRoot});
 assert.equal(stored.thumbnail.key,"clips/a.thumb.jpg");
 assert.equal(stored.thumbnail.file,THUMBNAIL_FILE);
 assert.equal(stored.thumbnail.contentType,"image/jpeg");
 assert.equal(stored.thumbnail.width,320);
 assert.equal(stored.thumbnail.height,180);
 assert.ok(stored.thumbnail.bytes>0);
 assert.equal(stored.thumbnail.sha256,await sha256(join(stored.directory,THUMBNAIL_FILE)));
 assert.equal(stored.receipt.schema,1);
 assert.equal(stored.receipt.state,"ready");
 assert.equal(stored.receipt.keepOriginal,true);
 assert.equal(stored.receipt.publishAllowed,false);
 assert.equal(stored.receipt.visibility,"public");
 assert.equal(stored.receipt.source.sha256,sourceSha256);
 assert.equal(stored.directory,join(storeRoot,thumbnailStoreId("public","clips/a.mp4",sourceSha256)));
 const dirInfo=await lstat(stored.directory);
 assert.equal(dirInfo.mode&0o777,0o700);
 const fileInfo=await lstat(join(stored.directory,THUMBNAIL_FILE));
 assert.equal(fileInfo.mode&0o777,0o600);
 // A public source does not make an unpublished derivative public.
 assert.equal((await deliverThumbnail({storeRoot,bucket:"public",key:"clips/a.mp4",sourceSha256})).status,403);
 const delivered=await deliverThumbnail({storeRoot,bucket:"public",key:"clips/a.mp4",sourceSha256,authorized:true});
 assert.equal(delivered.allowed,true);
 assert.equal(delivered.status,200);
 assert.equal(delivered.key,"clips/a.thumb.jpg");
 assert.equal(delivered.format,"image/jpeg");
 assert.equal(delivered.width,320);
 assert.equal(delivered.height,180);
 assert.equal(delivered.sha256,stored.thumbnail.sha256);
 assert.equal(delivered.sizeBytes,stored.thumbnail.bytes);
 assert.equal(delivered.bytes[0],0xff);
 assert.equal(delivered.bytes[1],0xd8);
 // Delivered bytes re-probe as the same 320x180 mjpeg still.
 const outPath=join(root,"delivered.jpg");
 await writeFile(outPath,delivered.bytes);
 const probe=await probeImage(outPath);
 assert.equal(probe.streams[0].codec_name,"mjpeg");
 assert.equal(probe.streams[0].width,320);
 assert.equal(probe.streams[0].height,180);
}));

test("private object: thumbnail denied without authorisation, delivered with it",()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"b.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src);
 const stored=await storeThumbnail({bucket:"private-media",key:"inbox/b.mp4",visibility:"private",sourcePath:src,sourceSha256,storeRoot});
 assert.equal(stored.receipt.visibility,"private");
 for(const opts of [undefined,{authorized:false},{authorized:"yes"}]){
  const denied=await deliverThumbnail({storeRoot,bucket:"private-media",key:"inbox/b.mp4",sourceSha256,...(opts??{})});
  assert.equal(denied.allowed,false);
  assert.equal(denied.status,403);
  assert.equal(denied.reason,"denied");
  assert.equal("bytes" in denied,false);
 }
 const delivered=await deliverThumbnail({storeRoot,bucket:"private-media",key:"inbox/b.mp4",sourceSha256,authorized:true});
 assert.equal(delivered.allowed,true);
 assert.equal(delivered.sha256,stored.thumbnail.sha256);
}));

test("missing object and wrong source hash are 404 for everyone",()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"c.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src);
 await storeThumbnail({bucket:"public",key:"clips/c.mp4",visibility:"public",sourcePath:src,sourceSha256,storeRoot});
 const missing=await deliverThumbnail({storeRoot,bucket:"public",key:"clips/nope.mp4",sourceSha256});
 assert.deepEqual({allowed:missing.allowed,status:missing.status,reason:missing.reason},{allowed:false,status:404,reason:"not-found"});
 const wrongHash=await deliverThumbnail({storeRoot,bucket:"public",key:"clips/c.mp4",sourceSha256:"0".repeat(64),authorized:true});
 assert.equal(wrongHash.status,404);
 const missingRoot=await deliverThumbnail({storeRoot:join(root,"no-store"),bucket:"public",key:"clips/c.mp4",sourceSha256,authorized:true});
 assert.equal(missingRoot.status,404);
}));

test("duplicate store is rejected and the first delivery stays valid",()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"d.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src);
 const job={bucket:"public",key:"clips/d.mp4",visibility:"public",sourcePath:src,sourceSha256,storeRoot};
 await storeThumbnail(job);
 await assert.rejects(storeThumbnail(job),/thumbnail-output-exists/);
 const delivered=await deliverThumbnail({storeRoot,bucket:"public",key:"clips/d.mp4",sourceSha256,authorized:true});
 assert.equal(delivered.allowed,true);
}));

test("tampered stored thumbnail fails delivery closed, never served",()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"e.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src);
 const stored=await storeThumbnail({bucket:"public",key:"clips/e.mp4",visibility:"public",sourcePath:src,sourceSha256,storeRoot});
 await writeFile(join(stored.directory,THUMBNAIL_FILE),"tampered bytes, not a jpeg................");
 await assert.rejects(deliverThumbnail({storeRoot,bucket:"public",key:"clips/e.mp4",sourceSha256,authorized:true}),/thumbnail-delivery-integrity-failed/);
}));

test("invalid jobs fail with clean codes and store nothing",()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"f.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src);
 const base={bucket:"public",key:"clips/f.mp4",visibility:"public",sourcePath:src,sourceSha256,storeRoot};
 await assert.rejects(storeThumbnail({...base,visibility:"internal"}),/thumbnail-invalid-visibility/);
 await assert.rejects(storeThumbnail({...base,sourceSha256:"xyz"}),/thumbnail-source-sha256-required/);
 await assert.rejects(storeThumbnail({...base,sourceSha256:"0".repeat(64)}),/thumbnail-source-sha256-mismatch/);
 await assert.rejects(storeThumbnail({...base,key:"inbox/f.wav"}),/thumbnail-invalid-source-object/);
 await assert.rejects(storeThumbnail({...base,key:"_quarantine/mime-mismatch/f.mp4"}),/thumbnail-invalid-source-object/);
 await assert.rejects(storeThumbnail({...base,sourcePath:join(root,"gone.mp4")}),/thumbnail-input-missing/);
 assert.deepEqual(await readdir(storeRoot),[]);
}));

test("store id is stable per source and changes with the source hash",()=>{
 const a=thumbnailStoreId("public","clips/a.mp4","a".repeat(64));
 assert.equal(a,thumbnailStoreId("public","clips/a.mp4","a".repeat(64)));
 assert.notEqual(a,thumbnailStoreId("public","clips/a.mp4","b".repeat(64)));
 assert.equal(thumbnailStoreId("public","clips/a.mp4","zz"),null);
 assert.equal(thumbnailStoreId("a/b","clips/a.mp4","a".repeat(64)),null);
});

test("thumbnail limits cannot exceed the server ceiling; FIFO source fails closed", {timeout:5000},()=>fixture(async root=>{
 const storeRoot=join(root,"store");
 const src=join(root,"fifo.mp4");
 await run("mkfifo",[src]);
 const job={bucket:"private",key:"fifo.mp4",visibility:"private",sourcePath:src,sourceSha256:"a".repeat(64),storeRoot};
 await assert.rejects(storeThumbnail({...job,limits:{timeoutMs:60001}}),/thumbnail-invalid-limit/);
 await assert.rejects(storeThumbnail(job),/thumbnail-source-size-limit/);
}));

test("receipt for a different source hash and oversized receipt cannot be delivered",()=>fixture(async root=>{
 const storeRoot=join(root,"store"),src=join(root,"a.mp4");
 await makeVideo(src);
 const sourceSha256=await sha256(src),job={bucket:"public",key:"clips/a.mp4",visibility:"public",sourcePath:src,sourceSha256,storeRoot};
 const stored=await storeThumbnail(job),p=join(stored.directory,"receipt.json");
 const forged=JSON.parse(await readFile(p,"utf8"));forged.source.sha256="b".repeat(64);
 await writeFile(p,JSON.stringify(forged));
 assert.equal((await deliverThumbnail(job)).status,404);
 await writeFile(p,"x".repeat(16385));
 assert.equal((await deliverThumbnail(job)).status,404);
}));
