import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { corpusUrl } from "../packages/platform-contract/media.ts";
import { GENERATION } from "../packages/platform-contract/status.ts";

const serverOnlyHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    // The bundled Next route resolves this marker to an empty server module.
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { deliverMedia,readMediaCatalog } = await import("../apps/web/lib/media-upstream.ts").finally(() => serverOnlyHook.deregister());

const wav = Uint8Array.from({ length: 96 }, (_, index) => index);
const item = {
  id: "a".repeat(64),
  dialect: "Jianhe",
  mime: "audio/wav",
  bytes: wav.byteLength,
  sha256: createHash("sha256").update(wav).digest("hex"),
  durationMs: 1,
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
  const result = await deliverMedia(request({ range: "bytes=-4", "if-range": etag, "if-none-match": etag }), item.id);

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
