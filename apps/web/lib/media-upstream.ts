import "server-only";
import {createHash} from "node:crypto";
import {corpusUrl,isMediaCatalog,mediaValidationEnabled,parseSingleRange,type MediaCatalog} from "../../../packages/platform-contract/media.ts";
export const mediaEnabled=()=>mediaValidationEnabled(process.env.MEDIA_VALIDATION_GENERATION);
export async function readMediaCatalog():Promise<MediaCatalog|null>{
 if(!mediaEnabled())return null;
 try{
  const base=new URL(process.env.STATUS_API_ORIGIN??"");
  if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
  const r=await fetch(new URL("/api/v1/media/validation",base),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4000),headers:{accept:"application/json"}});
  if(!r.ok||!r.headers.get("content-type")?.includes("application/json"))return null;
  const raw=await r.text();if(raw.length>32768)return null;
  const v:unknown=JSON.parse(raw);return isMediaCatalog(v)?v:null;
 }catch{return null;}
}
const baseHeaders={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const error=(status:number,extra:Record<string,string>={})=>new Response(null,{status,headers:{...baseHeaders,...extra}});
async function readExact(response:Response,n:number):Promise<ArrayBuffer>{
 const reader=response.body?.getReader();if(!reader)throw Error("empty body");
 const result=new Uint8Array(n);let used=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;if(used+value.length>n)throw Error("length exceeds expected");result.set(value,used);used+=value.length;}
  if(used!==n)throw Error("truncated body");return result.buffer;
 }finally{await reader.cancel().catch(()=>{});}
}
export async function deliverMedia(req:Request,id:string,head=false):Promise<Response>{
 if(!mediaEnabled()||!/^[a-f0-9]{64}$/.test(id))return error(404);
 const catalog=await readMediaCatalog();if(!catalog)return error(503);
 const item=catalog.items.find(i=>i.id===id);if(!item)return error(404);
 const etag='"'+item.sha256+'"';
 let range=parseSingleRange(req.headers.get("range"),item.bytes);
 const ifRange=req.headers.get("if-range");if(ifRange&&ifRange!==etag)range=null;
 if(range==="invalid")return error(416,{"content-range":"bytes */"+item.bytes});
 const headers:Record<string,string>={"accept-encoding":"identity"};
 if(range)headers.range="bytes="+range.start+"-"+range.end;
 else if(req.headers.get("if-none-match")===etag)headers["if-none-match"]=etag;
 try{
  const r=await fetch(corpusUrl(item),{method:head?"HEAD":"GET",headers,cache:"no-store",redirect:"error",signal:AbortSignal.any([req.signal,AbortSignal.timeout(10000)])});
  if(r.status===404)return error(404);
  if(r.headers.get("etag")!==etag||r.headers.get("x-pinu-audio-sha256")!==item.sha256||r.headers.get("accept-ranges")!=="bytes")return error(503);
  const common={...baseHeaders,"content-type":item.mime,"accept-ranges":"bytes","etag":etag,"x-pinu-audio-sha256":item.sha256,"x-pinu-audio-bytes":String(item.bytes)};
  if(!range&&r.status===304&&headers["if-none-match"]===etag)return new Response(null,{status:304,headers:common});
  const expected=range?206:200,n=range?range.end-range.start+1:item.bytes,cr=range?"bytes "+range.start+"-"+range.end+"/"+item.bytes:null;
  if(r.status!==expected||r.headers.get("content-type")!==item.mime||r.headers.get("content-length")!==String(n)||(cr&&r.headers.get("content-range")!==cr)||r.headers.get("content-encoding"))return error(503);
  const out={...common,"content-length":String(n),...(cr?{"content-range":cr}:{})};
  if(head)return new Response(null,{status:expected,headers:out});
  const data=await readExact(r,n);
  if(!range&&createHash("sha256").update(new Uint8Array(data)).digest("hex")!==item.sha256)return error(503);
  return new Response(data,{status:expected,headers:out});
 }catch{return error(503);}
}
