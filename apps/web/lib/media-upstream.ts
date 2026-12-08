import "server-only";
import {createHash} from "node:crypto";
import {corpusUrl,isMediaCatalog,mediaValidationEnabled,parseSingleRange,type MediaCatalog} from "../../../packages/platform-contract/media.ts";
import {inspectValidationWav} from "../../../packages/platform-contract/validation-wav.ts";
const mediaCatalogLimitBytes=32*1024;
export const mediaEnabled=()=>mediaValidationEnabled(process.env.MEDIA_VALIDATION_GENERATION);
export async function readMediaCatalog():Promise<MediaCatalog|null>{
 if(!mediaEnabled())return null;
 let response:Response|undefined;
 try{
  const base=new URL(process.env.STATUS_API_ORIGIN??"");
  if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
  response=await fetch(new URL("/api/v1/media/validation",base),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000),headers:{accept:"application/json"}});
  const type=response.headers.get("content-type")?.split(";",1)[0].trim().toLowerCase();
  if(!response.ok||type!=="application/json"||Number(response.headers.get("content-length"))>mediaCatalogLimitBytes)return null;
  const raw=new TextDecoder("utf-8",{fatal:true}).decode(await readBoundedBytes(response,mediaCatalogLimitBytes));
  const v:unknown=JSON.parse(raw);return isMediaCatalog(v)?v:null;
 }catch{return null;}
 finally{if(response?.body&&!response.body.locked)await response.body.cancel().catch(()=>{});}
}
const baseHeaders={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const error=(status:number,extra:Record<string,string>={})=>new Response(null,{status,headers:{...baseHeaders,...extra}});
function matchesIfNoneMatch(value: string | null, etag: string) {
 if (value === null) return false;
 if (value.trim() === "*") return true;
 const tokens = value.match(/(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"|,|[ \t]+/g);
 if (!tokens || tokens.join("") !== value) return false;
 let needsComma = false;
 let matches = false;
 for (const token of tokens) {
  if (token === ",") {
   needsComma = false;
   continue;
  }
  if (token[0] === " " || token[0] === "\t") continue;
  if (needsComma) return false;
  needsComma = true;
  if (token === etag || token === `W/${etag}`) matches = true;
 }
 return matches;
}
async function readBoundedBytes(response:Response,n:number){
 const reader=response.body?.getReader();if(!reader)throw Error("empty body");
 const result=new Uint8Array(n);let used=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;if(used+value.length>n)throw Error("length exceeds expected");result.set(value,used);used+=value.length;}
  return result.subarray(0,used);
 }finally{await reader.cancel().catch(()=>{});}
}
export async function deliverMedia(req:Request,id:string,head=false):Promise<Response>{
 if(!mediaEnabled()||!/^[a-f0-9]{64}$/.test(id))return error(404);
 const catalog=await readMediaCatalog();if(!catalog)return error(503);
 const item=catalog.items.find(i=>i.id===id);if(!item)return error(404);
 const etag='"'+item.sha256+'"';
 // Revalidate the selected representation before resolving its requested range.
 const revalidate = matchesIfNoneMatch(req.headers.get("if-none-match"), etag);
 const ifRange = req.headers.get("if-range");
 const range = revalidate || (ifRange !== null && ifRange !== etag)
  ? null
  : parseSingleRange(req.headers.get("range"), item.bytes);
 if(range==="invalid")return error(416,{"content-range":"bytes */"+item.bytes});

 const headers = new Headers({"accept-encoding":"identity"});
 // The catalog's SHA-256 covers the whole validation clip, including bytes outside a requested range.
 const upstreamRange = head ? range : null;
 if (upstreamRange) headers.set("range", `bytes=${upstreamRange.start}-${upstreamRange.end}`);
 if (revalidate) headers.set("if-none-match", etag);

 let upstream: Response | undefined;
 try {
  upstream = await fetch(corpusUrl(item), {
   method: head ? "HEAD" : "GET",
   headers,
   cache: "no-store",
   redirect: "error",
   signal: AbortSignal.any([req.signal, AbortSignal.timeout(10000)]),
  });
  if (upstream.status === 404) return error(404);
  if (upstream.headers.get("etag") !== etag ||
      upstream.headers.get("x-pinu-audio-sha256") !== item.sha256 ||
      upstream.headers.get("accept-ranges") !== "bytes") return error(503);

  const common = {
   ...baseHeaders,
   "content-type": item.mime,
   "accept-ranges": "bytes",
   etag,
   "x-pinu-audio-sha256": item.sha256,
   "x-pinu-audio-bytes": String(item.bytes),
  };
  const notModified = () => new Response(null, {status: 304, headers: common});
  if (upstream.status === 304 && revalidate) {
   return notModified();
  }

  const contentRange = range ? `bytes ${range.start}-${range.end}/${item.bytes}` : null;
  const length = range ? range.end - range.start + 1 : item.bytes;
  if (upstream.status !== (upstreamRange ? 206 : 200) ||
      upstream.headers.get("content-type") !== item.mime ||
      upstream.headers.get("content-length") !== String(upstreamRange ? length : item.bytes) ||
      upstream.headers.get("content-range") !== (upstreamRange ? contentRange : null) ||
      upstream.headers.get("content-encoding")) return error(503);

  const responseHeaders = {...common, "content-length": String(length)};
  const response = {
   status: range ? 206 : 200,
   headers: contentRange ? {...responseHeaders, "content-range": contentRange} : responseHeaders,
  };
  if (head) return revalidate ? notModified() : new Response(null, response);

  const data = await readBoundedBytes(upstream, item.bytes);
  if (data.length !== item.bytes || createHash("sha256").update(data).digest("hex") !== item.sha256) return error(503);
  if (inspectValidationWav(data)?.durationMs !== item.durationMs) return error(503);
  if (revalidate) return notModified();
  return new Response(data.subarray(range?.start ?? 0, range ? range.end + 1 : item.bytes), response);
 } catch {
  return error(503);
 } finally {
  if (upstream?.body && !upstream.body.locked) await upstream.body.cancel().catch(() => {});
 }
}
