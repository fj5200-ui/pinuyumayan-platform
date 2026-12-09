import test,{before,after,afterEach} from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile,mkdtemp,mkdir,rm,readdir,stat,symlink,chmod} from "node:fs/promises";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {spawn,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import pg from "pg";
import {transcodeQueue,runTranscodeQueueOnce,transcodeAttemptRoot,verifyQueuedDelivery} from "../src/transcode-queue.mjs";
import {executeTranscodeJob} from "../src/transcode-worker.mjs";
let config,space,sourceRoot,outputRoot,source,sourceSha,admin,producer,worker,second,identity,unknown;
let qProducer,qWorker,qSecond;
const clients=[],children=new Set(),originalPath=process.env.PATH;
const hash=data=>createHash("sha256").update(data).digest("hex");
const wait=ms=>new Promise(resolveWait=>setTimeout(resolveWait,ms));
const job=key=>({bucket:"private-test",key:key+".wav",sourcePath:source,sourceSha256:sourceSha});
const runSync=(name,args,options={})=>{
 const result=spawnSync(name,args,{encoding:"utf8",timeout:20000,...options});
 assert.equal(result.status,0,result.stderr);return result;
};
const connect=async name=>{
 const client=new pg.Client({connectionString:config[name],connectionTimeoutMillis:5000,query_timeout:10000,statement_timeout:10000});
 await client.connect();clients.push(client);return client;
};
const runOne=(queue=qWorker,options={})=>runTranscodeQueueOnce({queue,workerId:"s3-e2e",sourceRoot,outputRoot,leaseSeconds:30,...options});
const adminState=async id=>(await admin.query("SELECT status,attempts,lease_token::text,delivery,last_error FROM platform_jobs.queue WHERE id=$1",[id])).rows[0];
const expire=async id=>admin.query("UPDATE platform_jobs.queue SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1 AND status='running'",[id]);
before(async()=>{
 assert.ok(process.env.PINU_QUEUE_FIXTURE_CONFIG,"explicit fixture configuration required");
 config=JSON.parse(await readFile(process.env.PINU_QUEUE_FIXTURE_CONFIG,"utf8"));
 assert.equal(config.onlyFixture,true);
 const databaseName=config.databaseName??"pinu_queue_e2e";
 assert.ok(["pinu_queue_e2e","pinu_status"].includes(databaseName));
 admin=await connect("admin");assert.equal((await admin.query("SELECT current_database() AS db")).rows[0].db,databaseName);
 producer=await connect("producer");worker=await connect("worker");second=await connect("worker");
 identity=await connect("identity");unknown=await connect("unknown");
 qProducer=transcodeQueue(producer);qWorker=transcodeQueue(worker);qSecond=transcodeQueue(second);
 space=await mkdtemp(join(tmpdir(),"pinu-queue-e2e-"));
 sourceRoot=join(space,"sources");outputRoot=join(space,"outputs");
 await mkdir(sourceRoot,{mode:0o700});await mkdir(outputRoot,{mode:0o700});
 source=join(sourceRoot,"source.wav");
 runSync("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-f","lavfi","-i","sine=frequency=440:duration=0.4","-ar","24000","-ac","1","-n",source]);
 sourceSha=hash(await readFile(source));
});
afterEach(async()=>{
 process.env.PATH=originalPath;
 // This database belongs exclusively to the runner's disposable container.
 await admin?.query("UPDATE platform_jobs.queue SET status='failed',lease_token=NULL,lease_owner=NULL,lease_until=NULL,delivery=NULL WHERE media_identity IS NOT NULL AND status IN ('queued','running')");
});
after(async()=>{
 for(const child of children)child.kill("SIGKILL");
 await Promise.all(clients.map(client=>client.end()));
 if(space)await rm(space,{recursive:true,force:true});
});
test("producer idempotency survives independent connections and rejects changed identity payload",async()=>{
 const other=await connect("producer"),queue=transcodeQueue(other),input=job("dedupe/族語 #%");
 const [a,b]=await Promise.all([qProducer.enqueue(input),queue.enqueue(input)]);
 assert.equal(a.id,b.id);
 assert.equal((await admin.query("SELECT count(*)::int AS n FROM platform_jobs.queue WHERE id=$1",[a.id])).rows[0].n,1);
 await assert.rejects(qProducer.enqueue({...input,sourcePath:join(sourceRoot,"different.wav")}),error=>error.code==="23505");
 await assert.rejects(qProducer.enqueue(input,2),error=>error.code==="23505");
 const quoted=await qProducer.enqueue(job("quoted/x');SELECT 1;--"));
 assert.ok(quoted.id);
});
test("runtime roles and legacy functions cannot take or complete protected jobs",async()=>{
 const item=await qProducer.enqueue(job("acl"));
 await assert.rejects(producer.query("SELECT platform_jobs.claim_transcode('x',30)"),e=>e.code==="42501");
 await assert.rejects(worker.query("SELECT platform_jobs.enqueue_transcode($1,5)",[job("forbidden")]),e=>e.code==="42501");
 for(const client of [identity,producer,worker,unknown]){
  await assert.rejects(client.query("SELECT * FROM platform_jobs.queue"),e=>e.code==="42501");
 }
 await assert.rejects(identity.query("SELECT platform_jobs.claim_transcode('x',30)"),e=>e.code==="42501");
 await assert.rejects(unknown.query("SELECT platform_jobs.claim_transcode('x',30)"),e=>e.code==="42501");
 assert.equal((await identity.query("SELECT (platform_jobs.claim('transcode','legacy',30)).id AS id")).rows[0].id,null);
 const claimed=await qWorker.claim("proper",30);
 assert.equal(claimed.id,item.id);
 assert.equal((await identity.query("SELECT platform_jobs.complete($1) AS v",[item.id])).rows[0].v,null);
 assert.equal((await identity.query("SELECT platform_jobs.fail($1,'error') AS v",[item.id])).rows[0].v,false);
 assert.equal((await adminState(item.id)).status,"running");
});
test("other existing queue kinds and old transcode rows preserve their functions",async()=>{
 const id=(await identity.query("SELECT platform_jobs.enqueue('reindex',$1) AS id",[{target:"places"}])).rows[0].id;
 const found=(await identity.query("SELECT (platform_jobs.claim('reindex','legacy',30)).id AS id")).rows[0].id;
 assert.equal(found,id);
 assert.equal((await identity.query("SELECT platform_jobs.complete($1) AS ok",[id])).rows[0].ok,true);
 const legacy=(await admin.query("INSERT INTO platform_jobs.queue(kind,payload) VALUES('transcode','{}') RETURNING id")).rows[0].id;
 assert.equal((await identity.query("SELECT (platform_jobs.claim('transcode','legacy',30)).id AS id")).rows[0].id,legacy);
 assert.equal((await identity.query("SELECT platform_jobs.complete($1) AS ok",[legacy])).rows[0].ok,true);
 await assert.rejects(identity.query("SELECT platform_jobs.enqueue('transcode','{}')"),e=>e.code==="22023");
});
test("two actual workers claim one job once and commit verified private dual outputs",async()=>{
 const input=job("real-concurrent"),queued=await qProducer.enqueue(input);
 const results=await Promise.all([runOne(),runOne(qSecond,{workerId:"second"})]);
 assert.equal(results.filter(x=>x.state==="done").length,1);
 assert.equal(results.filter(x=>x.state==="idle").length,1);
 const state=await qProducer.status(queued.id);
 assert.equal(state.status,"done");assert.equal(state.attempts,1);
 assert.equal(state.delivery.receipt.publishAllowed,false);
 assert.equal(state.delivery.receipt.outputs.length,2);
 assert.equal(hash(await readFile(source)),sourceSha);
 for(const output of state.delivery.receipt.outputs){
  const file=join(state.delivery.directory,output.file);
  assert.equal(hash(await readFile(file)),output.sha256);
  assert.equal((await stat(file)).mode&0o777,0o600);
 }
 const same=await qProducer.enqueue(input);assert.equal(same.id,queued.id);assert.equal(same.status,"done");
 assert.equal((await runOne()).state,"idle");
});
test("SQL refuses incomplete or publication-enabled receipts and accepts exact acknowledgement replay",async()=>{
 const input=job("receipt-guard"),queued=await qProducer.enqueue(input),claim=await qWorker.claim("guard",30);
 const result=await executeTranscodeJob({...input,outputRoot:transcodeAttemptRoot(outputRoot,claim)});
 for(const mutate of [
  x=>delete x.receipt.publishAllowed,
  x=>x.receipt.publishAllowed=true,
  x=>x.receipt.outputs.pop(),
  x=>delete x.receipt.outputs[0].sha256,
  x=>x.receipt.outputs[1].file="audio.m4a",
  x=>delete x.receipt.schema,
  x=>x.directory=x.directory.replace(/job-[0-9]+-/,"job-999999-")
 ]){
  const bad=structuredClone(result);mutate(bad);
  await assert.rejects(qWorker.complete(queued.id,claim.token,bad),e=>e.code==="22023");
  assert.equal((await adminState(queued.id)).status,"running");
 }
 assert.equal(await qWorker.complete(queued.id,claim.token,result),true);
 assert.equal(await qWorker.complete(queued.id,claim.token,result),true);
 const other=structuredClone(result);other.receiptSha256="0".repeat(64);
 assert.equal(await qWorker.complete(queued.id,claim.token,other),false);
});
test("a lost completion reply remains unconfirmed while the real committed job is deduplicated",async()=>{
 const queued=await qProducer.enqueue(job("commit-reply-lost"));
 const queue={...qWorker,complete:async(...args)=>{assert.equal(await qWorker.complete(...args),true);throw new Error("simulated-reply-loss");}};
 const result=await runOne(queue);
 assert.equal(result.state,"completion-unconfirmed");
 const stored=await qProducer.status(queued.id);
 assert.equal(stored.status,"done");assert.equal(stored.delivery.receipt.publishAllowed,false);
 assert.equal((await runOne()).state,"idle");
});
test("expired lease is fenced from heartbeat, failure and completion after a new worker claims",async()=>{
 const input=job("fence"),queued=await qProducer.enqueue(input),first=await qWorker.claim("first",30);
 await expire(queued.id);
 assert.equal(await qWorker.heartbeat(queued.id,first.token,30),false);
 const next=await qSecond.claim("next",30);
 assert.equal(next.id,queued.id);assert.equal(next.attempt,2);assert.notEqual(next.token,first.token);
 assert.equal(await qWorker.fail(queued.id,first.token,new Error("late-failure")),false);
 assert.equal(await qWorker.complete(queued.id,first.token,{}),false);
 assert.equal((await adminState(queued.id)).lease_token,next.token);
 assert.equal(await qSecond.heartbeat(next.id,next.token,30),true);
});
test("failed second encoder requeues safely and a restarted CLI worker completes the next attempt",async()=>{
 const queued=await qProducer.enqueue(job("retry"));
 const bin=join(space,"fail-bin");await mkdir(bin,{mode:0o700});
 const ffmpeg=runSync("sh",["-c","command -v ffmpeg"]).stdout.trim();
 await writeFile(join(bin,"ffmpeg"),"#!/bin/sh\nfor arg in \"$@\"; do\n if [ \"$arg\" = libopus ]; then exit 42; fi\ndone\nexec "+ffmpeg+" \"$@\"\n",{mode:0o700});
 process.env.PATH=bin+":"+originalPath;
 const failed=await runOne();
 process.env.PATH=originalPath;
 assert.equal(failed.state,"failed");assert.equal(failed.failureRecorded,true);
 assert.equal(failed.error,"process-failed");
 const state=await qProducer.status(queued.id);
 assert.equal(state.status,"queued");assert.equal(state.delivery,null);
 await admin.query("UPDATE platform_jobs.queue SET run_after=clock_timestamp()-interval '1 second' WHERE id=$1",[queued.id]);
 const cli=resolve(new URL("../scripts/transcode-queue.mjs",import.meta.url).pathname);
 const result=runSync(process.execPath,[cli,"run-once",sourceRoot,outputRoot,"restarted-cli"],{env:{...process.env,PINU_MEDIA_DATABASE_URL:config.worker}});
 const completed=JSON.parse(result.stdout);
 assert.equal(completed.state,"done");assert.equal(completed.attempt,2);
 assert.equal((await qProducer.status(queued.id)).delivery.receipt.publishAllowed,false);
});
test("a process killed after writing receipt is recovered without publishing or overwriting its abandoned attempt",async()=>{
 const input=job("killed-after-receipt"),queued=await qProducer.enqueue(input);
 const child=spawn(process.execPath,[new URL("./transcode-queue-crash-child.mjs",import.meta.url).pathname,outputRoot],{stdio:["ignore","pipe","pipe"],env:process.env});
 children.add(child);
 const crash=await new Promise((accept,reject)=>{
  let out="",err="";const timer=setTimeout(()=>reject(new Error("crash-child-timeout")),15000);
  child.stderr.on("data",b=>{err+=b;});
  child.on("error",e=>{clearTimeout(timer);reject(e);});
  child.on("exit",(code,signal)=>{if(!out.includes("\n")){clearTimeout(timer);reject(new Error("crash-child-ended:"+code+":"+signal+":"+err));}});
  child.stdout.on("data",b=>{out+=b;if(out.includes("\n")){clearTimeout(timer);accept(JSON.parse(out.split("\n")[0]));}});
 });
 const exited=new Promise(resolveExit=>child.once("close",(code,signal)=>resolveExit({code,signal})));
 child.kill("SIGKILL");assert.equal((await exited).signal,"SIGKILL");children.delete(child);
 assert.equal(crash.claim.id,queued.id);
 assert.equal((await qProducer.status(queued.id)).delivery,null);
 assert.equal((await adminState(queued.id)).status,"running");
 const oldReceipt=await readFile(join(crash.result.directory,"receipt.json"));
 await expire(queued.id);
 const recovered=await runOne(qSecond,{workerId:"recover-after-crash"});
 assert.equal(recovered.state,"done");assert.equal(recovered.attempt,2);
 const final=await qProducer.status(queued.id);
 assert.notEqual(final.delivery.directory,crash.result.directory);
 assert.deepEqual(await readFile(join(crash.result.directory,"receipt.json")),oldReceipt);
 assert.equal(await qWorker.complete(queued.id,crash.claim.token,crash.result),false);
});
test("lost lease aborts a live FFmpeg child and cannot mark its attempt successful", {timeout:20000},async()=>{
 const queued=await qProducer.enqueue(job("abort-child"));
 const bin=join(space,"slow-bin");await mkdir(bin,{mode:0o700});
 await writeFile(join(bin,"ffmpeg"),"#!/bin/sh\nexec /usr/bin/sleep 20\n",{mode:0o700});
 process.env.PATH=bin+":"+originalPath;
 const running=runOne();
 for(let i=0;i<30;i++){if((await adminState(queued.id)).status==="running")break;await wait(50);}
 await wait(200);
 await expire(queued.id);
 const replacement=await qSecond.claim("replacement",30);
 assert.equal(replacement.id,queued.id);
 const outcome=await running;
 process.env.PATH=originalPath;
 assert.equal(outcome.state,"lease-lost");assert.equal(outcome.failureRecorded,false);
 const state=await adminState(queued.id);
 assert.equal(state.status,"running");assert.equal(state.lease_token,replacement.token);assert.equal(state.delivery,null);
});
test("artifact tampering is rejected by the acknowledgement verifier",async()=>{
 const input=job("tamper"),queued=await qProducer.enqueue(input),claim=await qWorker.claim("tamper-check",30);
 const attemptRoot=transcodeAttemptRoot(outputRoot,claim);
 const result=await executeTranscodeJob({...input,outputRoot:attemptRoot});
 await writeFile(join(result.directory,"audio.opus"),"changed",{mode:0o600});
 await assert.rejects(verifyQueuedDelivery(result,input,attemptRoot),/output-sha256-mismatch/);
 assert.equal((await qProducer.status(queued.id)).delivery,null);
});
test("attempt exhaustion stops automatic retries and abandoned exhausted jobs fail closed",async()=>{
 const bad={...job("max-failure"),sourceSha256:"0".repeat(64)};
 const queued=await qProducer.enqueue(bad,1),result=await runOne();
 assert.equal(result.state,"failed");assert.equal((await qProducer.status(queued.id)).status,"failed");
 assert.equal((await runOne()).state,"idle");
 const second=await qProducer.enqueue(job("max-abandoned"),1);
 await qWorker.claim("dies",30);await expire(second.id);
 assert.equal(await qSecond.claim("recover",30),null);
 assert.equal((await qProducer.status(second.id)).status,"failed");
 assert.equal((await qProducer.status(second.id)).lastError,"lease-expired");
});
test("source allowlist, private root permissions and symlink checks fail before acknowledgement",async()=>{
 const outside=join(space,"outside.wav");await writeFile(outside,await readFile(source),{mode:0o600});
 const queued=await qProducer.enqueue({...job("outside"),sourcePath:outside},1);
 const outcome=await runOne();assert.equal(outcome.error,"source-outside-private-root");
 assert.equal((await qProducer.status(queued.id)).delivery,null);
 const linked=join(sourceRoot,"linked.wav");await symlink(source,linked);
 const linkJob=await qProducer.enqueue({...job("linked"),sourcePath:linked},1);
 assert.equal((await runOne()).error,"source-outside-private-root");
 assert.equal((await qProducer.status(linkJob.id)).status,"failed");
 const permissions=await qProducer.enqueue(job("permissions"));
 await chmod(sourceRoot,0o755);
 await assert.rejects(runOne(),/private-directory-required/);
 await chmod(sourceRoot,0o700);
 assert.equal((await qProducer.status(permissions.id)).attempts,0);
});
test("database enqueue rejects malformed descriptors and honours the existing bucket/key contract",async()=>{
 for(const change of [{sourceSha256:null},{extra:1},{key:"a//b.wav"},{key:"_quarantine/mime-mismatch/x.wav"},{sourcePath:"/tmp/../x.wav"}]){
  await assert.rejects(producer.query("SELECT platform_jobs.enqueue_transcode($1,5)",[{...job("bad-db"),...change}]),e=>e.code==="22023");
 }
 const accepted=await qProducer.enqueue({...job("upper/音檔.WAV"),bucket:"V_1"});
 assert.ok(accepted.id);
 assert.equal(hash(await readFile(source)),sourceSha);
});
