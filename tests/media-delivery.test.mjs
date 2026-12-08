import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { corpusUrl } from "../packages/platform-contract/media.ts";
import { GENERATION } from "../packages/platform-contract/status.ts";
import { inspectValidationWav } from "../packages/platform-contract/validation-wav.ts";

const serverOnlyHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    // The bundled Next route resolves this marker to an empty server module.
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { deliverMedia,readMediaCatalog } = await import("../apps/web/lib/media-upstream.ts").finally(() => serverOnlyHook.deregister());

function pcmWav(frameCount) {
  const result=Buffer.alloc(44+frameCount*2);
  result.write("RIFF",0);
  result.writeUInt32LE(result.length-8,4);
  result.write("WAVEfmt ",8);
  result.writeUInt32LE(16,16);
  result.writeUInt16LE(1,20);
  result.writeUInt16LE(1,22);
  result.writeUInt32LE(16000,24);
  result.writeUInt32LE(32000,28);
  result.writeUInt16LE(2,32);
  result.writeUInt16LE(16,34);
  result.write("data",36);
  result.writeUInt32LE(frameCount*2,40);
  return result;
}
const wav = new Uint8Array(pcmWav(26));
const item = {
  id: "a".repeat(64),
  dialect: "Jianhe",
  mime: "audio/wav",
  bytes: wav.byteLength,
  sha256: createHash("sha256").update(wav).digest("hex"),
  durationMs: 2,
  waveform: Array(48).fill(0),
  rightsState: "source-review-required",
};
const catalog = {
  schemaVersion: "1.0.0",
  generation: GENERATION,
  scope: "validation",
  verifiedAt: "2026-12-07T00:00:00Z",
  source: { releaseId: "fb-test", commit: "b".repeat(40), licenseBlob: "c".repeat(40), licenseSha256: "d".repeat(64) },
  items: [item],
};
const etag = `"${item.sha256}"`;
const originHeaders = {
  etag,
  "x-pinu-audio-sha256": item.sha256,
  "accept-ranges": "bytes",
  "content-type": item.mime,
};
const request = (headers, method = "GET") => new Request(`https://web.invalid/api/validation/media/${item.id}`, { headers, method });

function mockCorpus(t, createOriginResponse, createCatalogResponse=()=>Response.json(catalog)) {
  const env = { ...process.env, STATUS_API_ORIGIN: "https://catalog.invalid", MEDIA_VALIDATION_GENERATION: GENERATION };
  t.mock.property(process, "env", env);
  const corpusRequests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === "https://catalog.invalid/api/v1/media/validation") return createCatalogResponse();
    assert.equal(String(url), corpusUrl(item));
    const originRequest = { ...init, headers: new Headers(init.headers) };
    corpusRequests.push(originRequest);
    return createOriginResponse(originRequest);
  });
  return corpusRequests;
}

function wholeClip(body = wav) {
  return new Response(body, { headers: { ...originHeaders, "content-length": String(item.bytes) } });
}

test("PCM validation walks padded chunks and measures complete frames from a bounded WAV",()=>{
 const synthetic=pcmWav(64000);
 const junk=Buffer.from([0x4a,0x55,0x4e,0x4b,3,0,0,0,1,2,3,0]);
 const padded=Buffer.concat([synthetic.subarray(0,36),junk,synthetic.subarray(36)]);
 padded.writeUInt32LE(padded.length-8,4);
 const expected={sampleRateHz:16000,channels:1,frameCount:64000,durationMs:4000};
 assert.deepEqual(inspectValidationWav(synthetic),expected);
 assert.deepEqual(inspectValidationWav(padded),expected);
 assert.equal(createHash("sha256").update(synthetic).digest("hex"),"f751fd7094be088dc785125e4a1a0222a17c2bd20469aa31728ca5e515ed5809");
 assert.equal(createHash("sha256").update(padded).digest("hex"),"65cfcadde2179021d04aab1ea95358c1b99b0c62757b78afd77480f450335dc2");
});

test("PCM validation rejects incomplete frames and inconsistent container or format metadata",()=>{
 const synthetic=pcmWav(64000);
 assert.equal(inspectValidationWav(synthetic.subarray(0,synthetic.length-2)),null);
 const partialFrame=Buffer.from(synthetic.subarray(0,synthetic.length-2));
 partialFrame.writeUInt32LE(partialFrame.length-8,4);
 partialFrame.writeUInt32LE(partialFrame.length-45,40);
 assert.equal(inspectValidationWav(partialFrame),null);
 const wrongByteRate=Buffer.from(synthetic);
 wrongByteRate.writeUInt32LE(1,28);
 assert.equal(inspectValidationWav(wrongByteRate),null);
});

test("PCM validation accepts the extensible integer subtype when its format fields agree",()=>{
 const synthetic=pcmWav(64000);
 const extension=Buffer.from([22,0,16,0,0,0,0,0,1,0,0,0,0,0,0x10,0,0x80,0,0,0xaa,0,0x38,0x9b,0x71]);
 const extensible=Buffer.concat([synthetic.subarray(0,36),extension,synthetic.subarray(36)]);
 extensible.writeUInt32LE(extensible.length-8,4);
 extensible.writeUInt32LE(40,16);
 extensible.writeUInt16LE(0xfffe,20);
 assert.deepEqual(inspectValidationWav(extensible),{sampleRateHz:16000,channels:1,frameCount:64000,durationMs:4000});
 extensible[44]=3;
 assert.equal(inspectValidationWav(extensible),null);
});

test("the validation route withholds a hash-verified clip whose decoded duration disagrees",async(t)=>{
 const origin=mockCorpus(t,()=>wholeClip(),()=>Response.json({...catalog,items:[{...item,durationMs:item.durationMs+1}]}));
 const result=await deliverMedia(request({range:"bytes=0-3"}),item.id);
 assert.equal(origin.length,1);
 assert.equal(result.status,503);
 assert.equal(result.headers.has("content-range"),false);
 assert.equal(result.body,null);
});

function catalogStream(chunks, headers={}) {
 const tracker={received:0,canceled:false};
 const stream=new ReadableStream({
  pull(controller){
   if(tracker.received===chunks.length){controller.close();return;}
   controller.enqueue(chunks[tracker.received++]);
  },
  cancel(){tracker.canceled=true;},
 },{highWaterMark:0});
 return {response:new Response(stream,{headers:{"content-type":"application/json; charset=UTF-8",...headers}}),tracker};
}

test("validation catalog accepts a complete UTF-8 stream at its exact byte bound", async (t)=>{
 const bytes=new TextEncoder().encode(JSON.stringify(catalog).padEnd(32*1024," "));
 const {response,tracker}=catalogStream([bytes.subarray(0,37),bytes.subarray(37)]);
 const targetCalls=mockCorpus(t,()=>wholeClip(),()=>response);
 assert.deepEqual(await readMediaCatalog(),catalog);
 assert.equal(tracker.received,2);
 assert.equal(targetCalls.length,0);
});

test("oversize or mislabeled catalog is canceled without issuing any audio request", async (t)=>{
 const chunk=new Uint8Array(16*1024);
 const oversized=catalogStream([chunk,chunk,Uint8Array.of(32),chunk]);
 const announcedOversize=catalogStream([chunk],{"content-length":"32769"});
 const wrongType=catalogStream([chunk],{"content-type":"application/jsonp"});
 const candidates=[oversized,announcedOversize,wrongType];
 const targetCalls=mockCorpus(t,()=>wholeClip(),()=>candidates.shift().response);
 for(const [entry,received] of [[oversized,3],[announcedOversize,0],[wrongType,0]]){
  const result=await deliverMedia(request({range:"bytes=0-3"}),item.id);
  assert.equal(result.status,503);
  assert.equal(result.body,null);
  assert.deepEqual(entry.tracker,{received,canceled:true});
 }
 assert.equal(targetCalls.length,0);
});

test("validation Range GET slices a locally verified whole clip and keeps 206 metadata", async (t) => {
  const calls = mockCorpus(t, () => wholeClip());
  const result = await deliverMedia(request({ range: "bytes=-4", "if-range": etag, "if-none-match": '"older,clip"' }), item.id);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.has("range"), false);
  assert.equal(calls[0].headers.has("if-none-match"), false);
  assert.equal(calls[0].headers.get("accept-encoding"), "identity");
  assert.equal(calls[0].cache, "no-store");
  assert.equal(result.status, 206);
  assert.equal(result.headers.get("content-range"), "bytes 92-95/96");
  assert.equal(result.headers.get("content-length"), "4");
  assert.equal(result.headers.get("accept-ranges"), "bytes");
  assert.equal(result.headers.get("etag"), etag);
  assert.equal(result.headers.get("x-pinu-audio-sha256"), item.sha256);
  assert.equal(result.headers.get("x-pinu-audio-bytes"), "96");
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), wav.subarray(92));
});

test("validation Range GET returns no audio when the clip fails verification", async (t) => {
  const corruptOutsideRange = wav.slice();
  corruptOutsideRange[95] ^= 1;
  const corruptInsideRange = wav.slice();
  corruptInsideRange[9] ^= 1;
  const invalid = [corruptOutsideRange, corruptInsideRange, wav.subarray(0, 95)];
  const calls = mockCorpus(t, ({ headers }) => {
    const upstreamBytes = invalid.shift();
    if (!headers.has("range")) return wholeClip(upstreamBytes);
    assert.equal(headers.get("range"), "bytes=8-11");
    return new Response(upstreamBytes.subarray(8, 12), {
      status: 206,
      headers: { ...originHeaders, "content-length": "4", "content-range": "bytes 8-11/96" },
    });
  });

  for (const attempt of ["corrupt outside range", "corrupt inside range", "truncated"]) {
    const result = await deliverMedia(request({ range: "bytes=8-11" }), item.id);
    assert.equal(result.status, 503, attempt);
    assert.equal(result.headers.has("content-range"), false);
    assert.equal(result.body, null);
  }
  assert.equal(calls.length, 3);
});

test("validation Range HEAD retains the upstream range without fetching audio", async (t) => {
  const calls = mockCorpus(t, () => new Response(null, {
    status: 206,
    headers: { ...originHeaders, "content-length": "2", "content-range": "bytes 94-95/96" },
  }));
  const result = await deliverMedia(request({ range: "bytes=94-" }, "HEAD"), item.id, true);

  assert.equal(calls[0].method, "HEAD");
  assert.equal(calls[0].headers.get("range"), "bytes=94-95");
  assert.equal(result.status, 206);
  assert.equal(result.headers.get("content-range"), "bytes 94-95/96");
  assert.equal(result.headers.get("content-length"), "2");
  assert.equal(result.body, null);
});

test("validation delivery preserves stale If-Range, ETag revalidation and unsatisfiable ranges", async (t) => {
  const calls = mockCorpus(t, ({ headers }) => headers.has("if-none-match")
    ? new Response(null, { status: 304, headers: originHeaders })
    : wholeClip());

  const stale = await deliverMedia(request({ range: "bytes=1-2", "if-range": '"stale"' }), item.id);
  assert.equal(stale.status, 200);
  assert.equal(stale.headers.has("content-range"), false);
  assert.deepEqual(new Uint8Array(await stale.arrayBuffer()), wav);

  const conditional = await deliverMedia(request({ "if-none-match": etag }), item.id);
  assert.equal(conditional.status, 304);
  assert.equal(conditional.headers.get("etag"), etag);
  assert.equal(conditional.body, null);

  const invalid = await deliverMedia(request({ range: "bytes=96-" }), item.id);
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */96");
  assert.equal(invalid.body, null);
  assert.equal(calls.length, 2);
});

test("matching ETag validators are evaluated before requested or unsatisfiable ranges", async (t) => {
  const calls = mockCorpus(t, () => new Response(null, { status: 304, headers: originHeaders }));

  const exact = await deliverMedia(request({range:"bytes=0-3","if-none-match":etag}), item.id);
  const weakList = await deliverMedia(request({range:"bytes=96-","if-none-match":`"old,clip", W/${etag}`}), item.id);
  const anyCurrent = await deliverMedia(request({range:"bytes=0-3","if-none-match":"*"}, "HEAD"), item.id, true);
  for (const result of [exact, weakList, anyCurrent]) {
    assert.equal(result.status, 304);
    assert.equal(result.headers.get("etag"), etag);
    assert.equal(result.headers.has("content-range"), false);
    assert.equal(result.body, null);
  }
  assert.deepEqual(calls.map(({method,headers})=>[method,headers.get("if-none-match"),headers.get("range")]),
    [["GET",etag,null],["GET",etag,null],["HEAD",etag,null]]);
});

test("malformed ETag lists cannot produce a 304 or bypass ordinary range checks", async (t) => {
  const calls = mockCorpus(t, () => wholeClip());
  const result = await deliverMedia(request({range:"bytes=96-","if-none-match":`"old"${etag}`}), item.id);
  assert.equal(result.status, 416);
  assert.equal(result.headers.get("content-range"), "bytes */96");
  assert.equal(calls.length, 0);
});

test("a CDN 200 still requires a verified representation before validation can return 304", async (t) => {
  const corrupt = wav.slice();
  corrupt[95] ^= 1;
  const wrongIdentity = new Response(null, {status:304,headers:{...originHeaders,etag:'"unrecognized"'}});
  const queue=[wholeClip(),wholeClip(corrupt),wrongIdentity,new Response(null,{status:404})];
  const calls = mockCorpus(t, () => queue.shift());
  const condition = request({range:"bytes=0-3","if-none-match":etag});
  for (const status of [304,503,503,404]) {
    const result=await deliverMedia(condition,item.id);
    assert.equal(result.status,status);
    assert.equal(result.body,null);
  }
  assert.equal(calls.length,4);
});
