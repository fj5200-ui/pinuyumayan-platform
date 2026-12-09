// S3-02 (V3.2 Batch 2): real FFmpeg thumbnail generation from synthetic
// fixtures only. No formal objects, no real media.
import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtemp,writeFile,readFile,lstat,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {thumbnailPlan,thumbnailFfmpegArgs,generateThumbnail,THUMBNAIL_WIDTH,THUMBNAIL_HEIGHT} from "../src/thumbnail.mjs";

const run=promisify(execFile);
const fixture=async fn=>{
 const root=await mkdtemp(join(tmpdir(),"pinu-thumb-"));
 try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
};
async function makeVideo(path){
 await run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc2=size=640x360:rate=10:duration=2","-c:v","libx264","-pix_fmt","yuv420p","-an","-y",path]);
}
async function makeImage(path){
 await run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=red:s=640x360:d=1","-frames:v","1","-y",path]);
}
async function probeImage(path){
 const {stdout}=await run("ffprobe",["-v","error","-show_entries","stream=codec_type,codec_name,width,height","-of","json",path]);
 return JSON.parse(stdout);
}
async function sha256(path){
 const hash=createHash("sha256");
 hash.update(await readFile(path));
 return hash.digest("hex");
}

test("thumbnail plan derives a .thumb.jpg key for video and image only",()=>{
 const v=thumbnailPlan("public","clips/a.mp4");
 assert.equal(v.outputKey,"clips/a.thumb.jpg");
 assert.equal(v.width,THUMBNAIL_WIDTH);
 assert.equal(v.height,THUMBNAIL_HEIGHT);
 assert.equal(v.format,"image/jpeg");
 assert.equal(v.keepOriginal,true);
 assert.equal(thumbnailPlan("public","photos/p.png").outputKey,"photos/p.thumb.jpg");
 assert.equal(thumbnailPlan("private-media","inbox/r01.wav").outputKey,null);
 assert.equal(thumbnailPlan("public","_quarantine/mime-mismatch/x.mp4").outputKey,null);
 assert.equal(thumbnailPlan("a/b","x.mp4").outputKey,null);
 assert.equal(thumbnailPlan("public","").outputKey,null);
});

test("thumbnail ffmpeg args are copy-free, file-only and never overwrite",()=>{
 const plan=thumbnailPlan("public","clips/a.mp4");
 const args=thumbnailFfmpegArgs(plan,"/tmp/in.mp4","/tmp/out.jpg");
 assert.ok(args.includes("-n")&&!args.includes("-y"));
 assert.equal(args[args.indexOf("-protocol_whitelist")+1],"file,pipe");
 assert.ok(args.includes("scale=320:320:force_original_aspect_ratio=decrease"));
 assert.equal(args.at(-1),"/tmp/out.jpg");
 assert.equal(thumbnailFfmpegArgs(null,"a","b"),null);
 assert.equal(thumbnailFfmpegArgs(plan,"/tmp/in.mp4","/tmp/in.mp4"),null);
});

test("generates a real 320x180 jpeg thumbnail from a synthetic video",()=>fixture(async root=>{
 const src=join(root,"a.mp4"),dest=join(root,"a.thumb.jpg");
 await makeVideo(src);
 const out=await generateThumbnail({bucket:"public",key:"clips/a.mp4",sourcePath:src,destPath:dest});
 assert.equal(out.width,320);
 assert.equal(out.height,180);
 assert.equal(out.format,"image/jpeg");
 assert.equal(out.outputKey,"clips/a.thumb.jpg");
 assert.ok(out.sizeBytes>0);
 assert.equal(out.sha256,await sha256(dest));
 const head=await readFile(dest);
 assert.equal(head[0],0xff);
 assert.equal(head[1],0xd8);
 assert.equal(head[2],0xff);
 const probe=await probeImage(dest);
 assert.equal(probe.streams[0].codec_name,"mjpeg");
 assert.equal(probe.streams[0].width,320);
 assert.equal(probe.streams[0].height,180);
}));

test("generates a real thumbnail from a synthetic still image",()=>fixture(async root=>{
 const src=join(root,"p.png"),dest=join(root,"p.thumb.jpg");
 await makeImage(src);
 const out=await generateThumbnail({bucket:"public",key:"photos/p.png",sourcePath:src,destPath:dest});
 assert.equal(out.width,320);
 assert.equal(out.height,180);
 assert.equal(out.sha256,await sha256(dest));
}));

test("missing input fails cleanly and creates no output",()=>fixture(async root=>{
 const dest=join(root,"a.thumb.jpg");
 await assert.rejects(generateThumbnail({bucket:"public",key:"clips/a.mp4",sourcePath:join(root,"nope.mp4"),destPath:dest}),/thumbnail-input-missing/);
 await assert.rejects(lstat(dest));
}));

test("invalid input fails cleanly and creates no output",()=>fixture(async root=>{
 const src=join(root,"a.mp4"),dest=join(root,"a.thumb.jpg");
 await writeFile(src,"this is not media at all, just plain text........");
 await assert.rejects(generateThumbnail({bucket:"public",key:"clips/a.mp4",sourcePath:src,destPath:dest}),/thumbnail-invalid-input/);
 await assert.rejects(lstat(dest));
}));

test("audio-only source is not a thumbnail source",()=>fixture(async root=>{
 const src=join(root,"r01.wav"),dest=join(root,"r01.thumb.jpg");
 await run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=1","-y",src]);
 await assert.rejects(generateThumbnail({bucket:"private-media",key:"inbox/r01.wav",sourcePath:src,destPath:dest}),/thumbnail-invalid-source-object/);
 await assert.rejects(lstat(dest));
}));

test("existing destination is never overwritten",()=>fixture(async root=>{
 const src=join(root,"a.mp4"),dest=join(root,"a.thumb.jpg");
 await makeVideo(src);
 await writeFile(dest,"keep me");
 await assert.rejects(generateThumbnail({bucket:"public",key:"clips/a.mp4",sourcePath:src,destPath:dest}),/thumbnail-output-exists/);
 assert.equal(await readFile(dest,"utf8"),"keep me");
}));
