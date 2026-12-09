import test,{before,after} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,readdir,stat,chmod,symlink,mkdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {executeTranscodeJob,DEFAULT_LIMITS} from "../src/transcode-worker.mjs";
let workspace,source,sha;
const hash=data=>createHash("sha256").update(data).digest("hex");
const run=(command,args,options={})=>{
 const result=spawnSync(command,args,{encoding:"utf8",timeout:20000,...options});
 assert.equal(result.status,0,result.stderr);
 return result;
};
before(async()=>{
 workspace=await mkdtemp(join(tmpdir(),"pinu-transcode-e2e-"));
 source=join(workspace,"source.wav");
 run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=0.8","-ar","24000","-ac","1","-metadata","title=private-source-label","-n",source]);
 sha=hash(await readFile(source));
});
after(async()=>{if(workspace)await rm(workspace,{recursive:true,force:true});});
const job=name=>({bucket:"private-test",key:"inbox/族語 #%.wav",sourcePath:source,sourceSha256:sha,outputRoot:join(workspace,name)});
test("one real source creates verified AAC/Opus, private receipt and unchanged original",async()=>{
 const result=await executeTranscodeJob(job("success"));
 assert.equal(result.receipt.state,"ready");
 assert.equal(result.receipt.publishAllowed,false);
 assert.equal(result.receipt.source.sha256,sha);
 assert.equal(result.receipt.outputs.length,2);
 assert.equal(hash(await readFile(source)),sha);
 assert.equal((await stat(result.directory)).mode&0o777,0o700);
 for(const output of result.receipt.outputs){
  const path=join(result.directory,output.file);
  assert.equal((await stat(path)).mode&0o777,0o600);
  assert.equal(hash(await readFile(path)),output.sha256);
  const p=JSON.parse(run("ffprobe",["-v","error","-show_entries","stream=codec_name,channels:format=duration:format_tags","-of","json",path]).stdout);
  assert.equal(p.streams[0].codec_name,output.codec);
  assert.ok(Math.abs(Number(p.format.duration)-0.8)<0.1);
  assert.ok(!JSON.stringify(p).includes("private-source-label"));
 }
 const receiptBytes=await readFile(join(result.directory,"receipt.json"));
 assert.equal(hash(receiptBytes),result.receiptSha256);
 assert.equal((await stat(join(result.directory,"receipt.json"))).mode&0o777,0o600);
 assert.deepEqual((await readdir(result.directory)).sort(),["audio.m4a","audio.opus","receipt.json"]);
 await assert.rejects(executeTranscodeJob(job("success")),/output-exists/);
 assert.equal(hash(await readFile(join(result.directory,"receipt.json"))),result.receiptSha256);
 assert.equal(hash(await readFile(source)),sha);
});
test("source checksum mismatch removes incomplete delivery and preserves source",async()=>{
 const input={...job("bad-sha"),sourceSha256:"0".repeat(64)};
 await assert.rejects(executeTranscodeJob(input),/source-sha256-mismatch/);
 assert.deepEqual(await readdir(input.outputRoot),[]);
 assert.equal(hash(await readFile(source)),sha);
});
test("non-WAV bytes cannot masquerade as a WAV object",async()=>{
 const path=join(workspace,"invalid.wav");
 await writeFile(path,"not an audio file\n",{mode:0o600});
 const input={...job("bad-file"),sourcePath:path,sourceSha256:hash(await readFile(path))};
 await assert.rejects(executeTranscodeJob(input),/process-failed|invalid-audio|source-format-or-duration/);
 assert.deepEqual(await readdir(input.outputRoot),[]);
});
test("symlink source and permissive output root are refused",async()=>{
 const linkPath=join(workspace,"symlink.wav");
 await symlink(source,linkPath);
 const input={...job("linked"),sourcePath:linkPath};
 await assert.rejects(executeTranscodeJob(input),/symlink-source/);
 assert.deepEqual(await readdir(input.outputRoot),[]);
 const openRoot=join(workspace,"readable");
 await mkdir(openRoot,{mode:0o755});await chmod(openRoot,0o755);
 await assert.rejects(executeTranscodeJob({...job("unused"),outputRoot:openRoot}),/private-output-root-required/);
 assert.deepEqual(await readdir(openRoot),[]);
});
test("input and duration budgets stop processing before delivery",async()=>{
 for(const [name,limits]of [["small-input",{maxInputBytes:100}],["short-duration",{maxDurationSeconds:1}]]){
  const input={...job(name),limits};
  if(name==="short-duration"){
   const longSource=join(workspace,"long.wav");
   run("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=1.2","-n",longSource]);
   input.sourcePath=longSource;input.sourceSha256=hash(await readFile(longSource));
  }
  await assert.rejects(executeTranscodeJob(input),/source-size-limit|source-format-or-duration/);
  assert.deepEqual(await readdir(input.outputRoot),[]);
 }
});
test("CLI handles a second-encoder failure without a partial delivery",async()=>{
 const bin=join(workspace,"fail-second-bin");await mkdir(bin,{mode:0o700});
 const ffmpeg=run("sh",["-c","command -v ffmpeg"]).stdout.trim();
 const ffprobe=run("sh",["-c","command -v ffprobe"]).stdout.trim();
 const wrapper="#!/bin/sh\nfor arg in \"$@\"; do\n if [ \"$arg\" = libopus ]; then exit 42; fi\ndone\nexec "+ffmpeg+" \"$@\"\n";
 await writeFile(join(bin,"ffmpeg"),wrapper,{mode:0o700});
 await symlink(ffprobe,join(bin,"ffprobe"));
 const input=job("second-failed");
 const descriptor=join(workspace,"job.json");await writeFile(descriptor,JSON.stringify(input),{mode:0o600});
 const cli=resolve(new URL("../scripts/transcode-one.mjs",import.meta.url).pathname);
 const result=spawnSync(process.execPath,[cli,descriptor],{encoding:"utf8",timeout:20000,env:{...process.env,PATH:bin}});
 assert.equal(result.status,1,result.stderr);
 assert.equal(JSON.parse(result.stderr).error,"process-failed");
 assert.deepEqual(await readdir(input.outputRoot),[]);
 assert.equal(hash(await readFile(source)),sha);
});
test("CLI processes an explicit job and emits a verifiable receipt",async()=>{
 const descriptor=join(workspace,"cli-success.json");
 await writeFile(descriptor,JSON.stringify(job("cli")),{mode:0o600});
 const cli=resolve(new URL("../scripts/transcode-one.mjs",import.meta.url).pathname);
 const result=run(process.execPath,[cli,descriptor]);
 const outcome=JSON.parse(result.stdout);
 assert.equal(outcome.receipt.publishAllowed,false);
 assert.equal(hash(await readFile(join(outcome.directory,"receipt.json"))),outcome.receiptSha256);
});

test("concurrent jobs for the same source cannot replace each other's delivery",async()=>{
 const input=job("concurrent");
 const results=await Promise.allSettled([executeTranscodeJob(input),executeTranscodeJob(input)]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 const failed=results.find(x=>x.status==="rejected");
 assert.equal(failed.reason.message,"output-exists");
 const good=results.find(x=>x.status==="fulfilled").value;
 assert.equal(hash(await readFile(join(good.directory,"receipt.json"))),good.receiptSha256);
 assert.equal((await readdir(input.outputRoot)).length,1);
});
test("small derivative budget fails closed without ready receipt",async()=>{
 const input={...job("small-output"),limits:{maxOutputBytes:128}};
 await assert.rejects(executeTranscodeJob(input),/output-size-limit|output-probe-mismatch|process-failed|invalid-audio/);
 assert.deepEqual(await readdir(input.outputRoot),[]);
 assert.equal(hash(await readFile(source)),sha);
});

test("untrusted job cannot raise worker ceilings or use inherited limit keys",async()=>{
 for(const [key,max] of Object.entries(DEFAULT_LIMITS)){
  const input={...job("oversize-"+key),limits:{[key]:max+1}};
  await assert.rejects(executeTranscodeJob(input),/invalid-limit/);
  await assert.rejects(stat(input.outputRoot),{code:"ENOENT"});
 }
 await assert.rejects(executeTranscodeJob({...job("inherited-limit"),limits:{constructor:1}}),/invalid-limit/);
});

test("FIFO and directory source are rejected without waiting for a writer",async()=>{
 const fifo=join(workspace,"input.fifo");run("mkfifo",[fifo]);
 const dir=join(workspace,"input-directory");await mkdir(dir);
 for(const [name,path] of [["fifo",fifo],["directory",dir]]){
  const input={...job(name),sourcePath:path};
  // A child timeout is deliberate: a blocked open would otherwise strand the test.
  const descriptor=join(workspace,name+".json");await writeFile(descriptor,JSON.stringify(input),{mode:0o600});
  const cli=resolve(new URL("../scripts/transcode-one.mjs",import.meta.url).pathname);
  const child=spawnSync(process.execPath,[cli,descriptor],{encoding:"utf8",timeout:3000});
  assert.equal(child.error,undefined);assert.equal(child.status,1,child.stderr);
  assert.equal(JSON.parse(child.stderr).error,"source-size-limit");
  assert.deepEqual(await readdir(input.outputRoot),[]);
 }
});
