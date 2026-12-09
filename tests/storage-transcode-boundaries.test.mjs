import test from "node:test";
import assert from "node:assert/strict";
import {transcodePlan,ffmpegArgs} from "../apps/storage-pipeline/src/transcode.mjs";
test("transcode object identity rejects traversal, quarantine, malformed bucket and non-WAV",()=>{
 for(const key of ["../x.wav","a//b.wav","a/./x.wav","a\\b.wav","_quarantine/oversize/x.wav","x.mp3","\ud800.wav"]){
  assert.deepEqual(transcodePlan("voice",key).outputs,[]);
 }
 for(const bucket of ["../private","x/y","",null])assert.deepEqual(transcodePlan(bucket,"a.wav").outputs,[]);
 assert.equal(transcodePlan("voice","族語/聲音 #%.WAV").outputs.length,2);
});
test("encoder arguments fix codec, bitrate, audio-only mapping and non-overwrite",()=>{
 const plan=transcodePlan("voice","x.wav");
 for(const [codec,bitrate]of [["aac","256k"],["libopus","96k"]]){
  const args=ffmpegArgs(plan,"/private/in.wav","/private/out",codec);
  assert.equal(args[args.indexOf("-c:a")+1],codec);
  assert.equal(args[args.indexOf("-b:a")+1],bitrate);
  assert.equal(args[args.indexOf("-map")+1],"0:a:0");
  assert.equal(args[args.indexOf("-f")+1],"wav");
  assert.equal(args[args.indexOf("-protocol_whitelist")+1],"file,pipe");
  assert.ok(args.includes("-nostdin")&&args.includes("-n")&&!args.includes("-y"));
  assert.equal(args.filter(x=>x==="1").length,2);
 }
 assert.equal(ffmpegArgs(plan,"a","a","aac"),null);
 assert.equal(ffmpegArgs(plan,"https://example.org/a.wav","b","aac"),null);
 assert.equal(ffmpegArgs(plan,"file:/etc/passwd","b","aac"),null);
 assert.equal(ffmpegArgs(plan,"a","b","copy"),null);
 assert.equal(ffmpegArgs({...plan,keepOriginal:false},"a","b","aac"),null);
});
