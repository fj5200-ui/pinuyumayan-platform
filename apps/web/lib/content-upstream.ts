import "server-only";
import {isPublicItem,isPublicResult,matchesEventVillage,matchesEventVillagesResult,queryString,type EventVillageResult,type Kind,type PublicQuery,type PublicResult,type PublicItem} from "../../../packages/platform-contract/content.ts";
import {isCalendarDays,type EventCalendarFilters} from "../../../packages/platform-contract/calendar.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
async function get(path:string){
 const u=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw Error("invalid origin");
 const r=await fetch(new URL(path,u),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000),headers:{accept:"application/json"}});
 const maxBytes=3000000;
 try{
  if(!r.ok)return {status:r.status,data:null};
  if(Number(r.headers.get("content-length"))>maxBytes)throw Error("oversized result");
  const reader=r.body?.getReader();if(!reader)throw Error("empty result");
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const parts:string[]=[];let used=0;
  try{
   for(;;){
    const {done,value}=await reader.read();if(done)break;
    used+=value.byteLength;if(used>maxBytes)throw Error("oversized result");
    parts.push(decoder.decode(value,{stream:true}));
   }
   parts.push(decoder.decode());
   return {status:r.status,data:JSON.parse(parts.join("")) as unknown};
  }finally{await reader.cancel().catch(()=>{});}
 }finally{if(r.body&&!r.body.locked)await r.body.cancel().catch(()=>{});}
}
export async function readContent(q:PublicQuery):Promise<PublicResult|null>{try{const r=await get("/api/v1/content/"+q.kind+"?"+queryString(q));return r.status===200&&isPublicResult(r.data)&&r.data.kind===q.kind&&r.data.page===q.page&&r.data.limit===q.limit&&r.data.items.length===Math.min(q.limit,Math.max(0,r.data.total-(q.page-1)*q.limit))&&r.data.items.every(item=>matchesEventVillage(item,q))?r.data:null;}catch{return null;}}
export async function readContentDetail(kind:Kind,slug:string):Promise<{status:number;item:PublicItem|null}>{try{const r=await get("/api/v1/content/"+kind+"/"+encodeURIComponent(slug));return {status:r.status,item:r.status===200&&isPublicItem(r.data)&&r.data.kind===kind&&r.data.slug===slug?r.data:null};}catch{return {status:503,item:null};}}
export async function readCalendar(month:string,filter:EventCalendarFilters):Promise<{date:string;count:number}[]|null>{
 const params=new URLSearchParams({month});
 if(filter.q)params.set("q",filter.q);
 if(filter.category!=="all")params.set("category",filter.category);
 if(filter.state!=="all")params.set("state",filter.state);
 if(filter.village)params.set("village",filter.village);
 try{
  const r=await get("/api/v1/events/calendar?"+params);
  const d=r.data as {schemaVersion?:string;generation?:string;month?:string;timezone?:string;days?:unknown}|null;
  if(r.status!==200||!d||d.schemaVersion!=="1.0.0"||d.generation!==GENERATION||d.month!==month||d.timezone!=="Asia/Taipei"||!isCalendarDays(month,d.days))return null;
  return d.days;
 }catch{return null;}
}
export async function readEventVillages(filter:PublicQuery,page:number):Promise<EventVillageResult|null>{
 const query={...filter,page,limit:20};
 const params=new URLSearchParams(queryString(query));
 params.delete("sort");
 params.delete("village");
 try{
  const result=await get("/api/v1/events/villages?"+params);
  return result.status===200&&matchesEventVillagesResult(result.data,query)?result.data:null;
 }catch{return null;}
}
