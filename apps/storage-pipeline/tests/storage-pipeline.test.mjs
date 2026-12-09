// eng-30-04 storage-pipeline 測試：上傳掃描（magic bytes/MIME 白名單）、轉檔計畫、
// 隔離政策、撤權與邊緣快取失效計畫；真實 ffmpeg 轉檔演練另見 scripts/storage-e2e.sh。
import test from "node:test";import assert from "node:assert/strict";
import {sniff,declaredFamily,isAllowed,MIME_WHITELIST} from "../src/mime.mjs";
import {transcodePlan,ffmpegArgs} from "../src/transcode.mjs";
import {QUARANTINE_REASONS,quarantinePath,isQuarantined,restorePath} from "../src/quarantine.mjs";
import {purgePlanForEvent,revokePlan} from "../src/cache.mjs";

test("sniff detects magic bytes for whitelisted families",()=>{
 const bytes=(hex)=>Buffer.from(hex.replace(/ /g,""),"hex");
 assert.equal(sniff(bytes("5249464624000000 57415645")).mime,"audio/wav");
 assert.equal(sniff(bytes("5249464624000000 57415645")).family,"audio");
 assert.equal(sniff(bytes("4f676753020000000000000000")).mime,"audio/ogg");
 assert.equal(sniff(bytes("49443304000000000000000000")).mime,"audio/mpeg");
 assert.equal(sniff(bytes("664c6143000000000000000000")).mime,"audio/flac");
 assert.equal(sniff(bytes("00000000 66747970 4d344120")).mime,"audio/mp4");
 assert.equal(sniff(bytes("00000000 66747970 69736f6d")).mime,"video/mp4");
 assert.equal(sniff(bytes("1a45dfa3900000000000000000")).mime,"video/webm");
 assert.equal(sniff(bytes("ffd8ffe000104a4600000000")).mime,"image/jpeg");
 assert.equal(sniff(bytes("89504e470d0a1a0a00000000")).mime,"image/png");
 assert.equal(sniff(bytes("5249464624000000 5745425000")).mime,"image/webp");
 assert.equal(sniff(bytes("474946383961000000000000")).mime,"image/gif");
});
test("sniff rejects short and unknown buffers",()=>{
 assert.equal(sniff(Buffer.from([1,2,3])).mime,"unknown");
 assert.equal(sniff(Buffer.alloc(0)).mime,"unknown");
 assert.equal(sniff(null).family,"unknown");
 assert.equal(sniff(Buffer.from("plain text file content............")).family,"unknown");
});
test("declared family mapping",()=>{
 assert.equal(declaredFamily("audio/wav"),"audio");
 assert.equal(declaredFamily("audio/x-wav"),"audio");
 assert.equal(declaredFamily("audio/mp4"),"audio");
 assert.equal(declaredFamily("video/mp4"),"video");
 assert.equal(declaredFamily("video/webm"),"video");
 assert.equal(declaredFamily("image/jpeg"),"image");
 assert.equal(declaredFamily("audio/mpeg"),"audio");
 assert.equal(declaredFamily("application/pdf"),"unknown");
});
test("isAllowed enforces whitelist and same-family",()=>{
 const wav=sniff(Buffer.from("524946462400000057415645","hex")); assert.equal(isAllowed(wav,"audio/wav"),true);
 assert.equal(isAllowed(wav,"audio/x-wav"),true);
 assert.equal(isAllowed(wav,"audio/mpeg"),true); // 同族 audio 放行（模組設計：族級比對，非 codec 級）
 assert.equal(isAllowed(wav,"application/pdf"),false);
 assert.equal(isAllowed(wav,"video/mp4"),false);
 const unknown=sniff(Buffer.from("xx"));
 assert.equal(isAllowed(unknown,"audio/wav"),false);
 assert.equal(MIME_WHITELIST.has("audio/opus"),true);
 assert.equal(MIME_WHITELIST.has("audio/ogg"),true);
});
test("transcode plan emits aac+opus for wav only",()=>{
 const plan=transcodePlan("voice","recordings/r01.wav");
 assert.equal(plan.keepOriginal,true);
 assert.equal(plan.outputs.length,2);
 assert.ok(plan.outputs.some(o=>o.codec==="aac"&&o.key==="recordings/r01.m4a"));
 assert.ok(plan.outputs.some(o=>o.codec==="libopus"&&o.key==="recordings/r01.opus"));
 const skip=transcodePlan("voice","recordings/r01.mp3");
 assert.equal(skip.keepOriginal,true);
 assert.deepEqual(skip.outputs,[]);
 const bad=transcodePlan("voice","");
 assert.deepEqual(bad.outputs,[]);
});
test("ffmpegArgs builds copy-free transcode command",()=>{
 const plan=transcodePlan("voice","r01.wav");
 const args=ffmpegArgs(plan,"/tmp/in.wav","/tmp/out.m4a","aac");
 assert.ok(args.includes("-n")&&!args.includes("-y"));
 assert.equal(args[args.indexOf("-b:a")+1],"256k");
 assert.equal(args[args.indexOf("-protocol_whitelist")+1],"file,pipe");
 assert.equal(args.at(-1),"/tmp/out.m4a");
 assert.equal(ffmpegArgs(null,"a","b","aac"),null);
});
test("quarantine paths round-trip with reason whitelist",()=>{
 assert.ok(QUARANTINE_REASONS.includes("mime-mismatch"));
 const q=quarantinePath("voice/r01.wav","mime-mismatch");
 assert.equal(q,"_quarantine/mime-mismatch/voice/r01.wav");
 assert.equal(isQuarantined(q),true);
 assert.equal(restorePath(q),"voice/r01.wav");
 assert.equal(isQuarantined("voice/r01.wav"),false);
 assert.equal(restorePath("voice/r01.wav"),null);
 assert.throws(()=>quarantinePath("x","bad-reason"));
 assert.throws(()=>quarantinePath("/abs","mime-mismatch"));
 assert.throws(()=>quarantinePath("","mime-mismatch"));
});
test("purge plan derives edge urls and derived files for wav",()=>{
 const p=purgePlanForEvent({FullPath:"/buckets/voice/r01.wav",action:"update"});
 assert.equal(p.bucket,"voice");
 assert.equal(p.key,"r01.wav");
 assert.equal(p.action,"update");
 assert.equal(p.strategy,"ban");
 assert.deepEqual(p.edgeUrls,["https://media.pinuyumayan.tw/voice/r01.wav","https://media.pinuyumayan.tw/voice/r01.m4a","https://media.pinuyumayan.tw/voice/r01.opus"]);
 const plain=purgePlanForEvent({FullPath:"/buckets/voice/r01.m4a",action:"delete"});
 assert.deepEqual(plain.edgeUrls,["https://media.pinuyumayan.tw/voice/r01.m4a"]);
 const lower=purgePlanForEvent({fullPath:"/buckets/docs/r02.WAV",action:"update"});
 assert.equal(lower.edgeUrls.length,3);
});
test("purge plan rejects invalid events",()=>{
 assert.equal(purgePlanForEvent(null),null);
 assert.equal(purgePlanForEvent("nope"),null);
 assert.equal(purgePlanForEvent({FullPath:"/etc/passwd"}),null);
 assert.equal(purgePlanForEvent({FullPath:"/buckets/"}),null);
 assert.equal(purgePlanForEvent({fullPath:"/buckets/voice/"}),null);
});
test("revoke plan bans every key",()=>{
 const plan=revokePlan("voice",["r01.wav","r02.wav",""]);
 assert.equal(plan.length,2);
 assert.equal(plan[0].action,"delete");
 assert.equal(plan[0].strategy,"ban");
 assert.deepEqual(plan[0].edgeUrls,["https://media.pinuyumayan.tw/voice/r01.wav","https://media.pinuyumayan.tw/voice/r01.m4a","https://media.pinuyumayan.tw/voice/r01.opus"]);
});
