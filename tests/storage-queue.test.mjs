import test from "node:test";
import assert from "node:assert/strict";
import {validateQueuedTranscodeJob,transcodeAttemptRoot,transcodeQueue} from "../apps/storage-pipeline/src/transcode-queue.mjs";
const job={bucket:"private-test",key:"inbox/族語 #%.WAV",sourcePath:"/private/source.wav",sourceSha256:"a".repeat(64)};
test("queued transcode descriptor retains object identity and rejects paths or unapproved fields",()=>{
 assert.deepEqual(validateQueuedTranscodeJob(job),job);
 for(const change of [{key:"_quarantine/mime-mismatch/a.wav"},{key:"../a.wav"},{key:"a//b.wav"},{key:"a.mp3"},{sourcePath:"../a.wav"},{sourcePath:"/private/../outside.wav"},{sourceSha256:"A".repeat(64)},{outputRoot:"/tmp"},{limits:{timeoutMs:1}},{sourcePath:null}]){
  assert.throws(()=>validateQueuedTranscodeJob({...job,...change}),/invalid-queued-job/);
 }
 const missing={...job};delete missing.sourceSha256;
 assert.throws(()=>validateQueuedTranscodeJob(missing),/invalid-queued-job/);
 assert.deepEqual(validateQueuedTranscodeJob({...job,bucket:"V_1"}).bucket,"V_1");
});
test("attempt output is fenced by both persisted job id and a fresh UUID",()=>{
 const first={id:"12",token:"01234567-89ab-4def-8123-456789abcdef"};
 assert.equal(transcodeAttemptRoot("/private/out",first),"/private/out/job-12-01234567-89ab-4def-8123-456789abcdef");
 assert.notEqual(transcodeAttemptRoot("/private/out",first),transcodeAttemptRoot("/private/out",{...first,token:"01234567-89ab-4def-8123-456789abcdee"}));
 for(const bad of [{...first,id:"../12"},{...first,id:"9223372036854775808"},{...first,token:"../../other"}])assert.throws(()=>transcodeAttemptRoot("/private/out",bad),/invalid-lease-identity/);
});
test("queue adapter rejects malformed lease replies before opening source paths",async()=>{
 const client={async query(){return {rows:[{value:{id:"1",token:"bad",attempt:1,leaseUntil:new Date().toISOString(),job}}]};}};
 const queue=transcodeQueue(client);
 await assert.rejects(queue.claim("worker"),/invalid-queue-response/);
 await assert.rejects(queue.heartbeat("0","01234567-89ab-4def-8123-456789abcdef",120),/invalid-lease-identity/);
});
