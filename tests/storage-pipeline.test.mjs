import test from "node:test";import assert from "node:assert/strict";
import {sniff,isAllowed,declaredFamily,MIME_WHITELIST} from "../apps/storage-pipeline/src/mime.mjs";
import {quarantinePath,isQuarantined,restorePath,QUARANTINE_REASONS} from "../apps/storage-pipeline/src/quarantine.mjs";
import {transcodePlan,ffmpegArgs} from "../apps/storage-pipeline/src/transcode.mjs";
import {purgePlanForEvent,revokePlan} from "../apps/storage-pipeline/src/cache.mjs";
const wav=Buffer.concat([Buffer.from("RIFF"),Buffer.from([0x24,0x08,0,0]),Buffer.from("WAVEfmt ")]);
const jpg=Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xe0]),Buffer.alloc(16,0)]);
const txt=Buffer.from("hello this is not an image at all......");
test("檔頭嗅探：WAV/JPEG/文字",()=>{
 assert.deepEqual(sniff(wav),{mime:"audio/wav",family:"audio"});
 assert.equal(sniff(jpg).mime,"image/jpeg");
 assert.equal(sniff(txt).mime,"unknown");assert.equal(sniff(txt).family,"unknown");
 assert.equal(sniff(Buffer.alloc(4)).family,"unknown");
});
test("MIME 白名單：宣告型別必須與嗅探同族",()=>{
 assert.equal(isAllowed(sniff(wav),"audio/wav"),true);
 assert.equal(isAllowed(sniff(jpg),"image/jpeg"),true);
 assert.equal(isAllowed(sniff(wav),"image/jpeg"),false,"WAV 冒充 JPEG 應拒絕");
 assert.equal(isAllowed(sniff(txt),"image/jpeg"),false,"未知檔頭一律拒絕");
 assert.equal(isAllowed(sniff(wav),"application/x-msdownload"),false,"白名單外型別拒絕");
 assert.ok(MIME_WHITELIST.has("audio/opus")&&MIME_WHITELIST.has("video/mp4"));
 assert.equal(declaredFamily("audio/wav"),"audio");
});
test("隔離路徑與還原",()=>{
 assert.equal(quarantinePath("inbox/a.wav","mime-mismatch"),"_quarantine/mime-mismatch/inbox/a.wav");
 assert.equal(quarantinePath("/x.png","oversize"),"_quarantine/oversize/x.png");
 assert.throws(()=>quarantinePath("a","bogus-reason"));
 assert.throws(()=>quarantinePath("","mime-mismatch"));
 assert.equal(isQuarantined("_quarantine/scan-failed/x"),true);
 assert.equal(restorePath("_quarantine/mime-mismatch/inbox/a.wav"),"inbox/a.wav");
 assert.equal(restorePath("inbox/a.wav"),null);
 assert.ok(QUARANTINE_REASONS.includes("mime-mismatch"));
});
test("轉檔計畫：僅 WAV、雙衍生、原始保留",()=>{
 const p=transcodePlan("pinu-public","media/wav/song.wav");
 assert.equal(p.keepOriginal,true);
 assert.deepEqual(p.outputs.map(o=>o.key),["media/wav/song.m4a","media/wav/song.opus"]);
 assert.deepEqual(p.outputs.map(o=>o.codec),["aac","libopus"]);
 const np=transcodePlan("pinu-public","media/x.mp4");
 assert.equal(np.keepOriginal,true);assert.equal(np.outputs.length,0);
 assert.equal(ffmpegArgs(p,"src","dst","aac")!==null,true);
 assert.equal(ffmpegArgs(null,"src","dst","aac"),null);
});
test("撤權與快取失效計畫",()=>{
 const ev=purgePlanForEvent({FullPath:"/buckets/pinu-public/media/wav/song.wav",action:"update"});
 assert.equal(ev.bucket,"pinu-public");assert.equal(ev.key,"media/wav/song.wav");assert.equal(ev.strategy,"ban");
 assert.deepEqual(ev.edgeUrls,["https://media.pinuyumayan.tw/pinu-public/media/wav/song.wav","https://media.pinuyumayan.tw/pinu-public/media/wav/song.m4a","https://media.pinuyumayan.tw/pinu-public/media/wav/song.opus"]);
 assert.equal(purgePlanForEvent({FullPath:"/etc/other"}),null);
 assert.equal(purgePlanForEvent(null),null);
 const rp=revokePlan("pinu-private",["media/secret.wav",""]);
 assert.equal(rp.length,1);assert.equal(rp[0].action,"delete");
});
