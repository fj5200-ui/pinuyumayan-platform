import "server-only";
import {isPublicItem,isPublicResult,queryString,type Kind,type PublicQuery,type PublicResult,type PublicItem,isDay} from "../../../packages/platform-contract/content.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
async function get(path:string){
 const u=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw Error("invalid origin");
 const r=await fetch(new URL(path,u),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000),headers:{accept:"application/json"}});
 if(!r.ok)return {status:r.status,data:null};
 const raw=await r.text();if(raw.length>3000000)throw Error("oversized result");return {status:r.status,data:JSON.parse(raw) as unknown};
}
export async function readContent(q:PublicQuery):Promise<PublicResult|null>{try{const r=await get("/api/v1/content/"+q.kind+"?"+queryString(q));return r.status===200&&isPublicResult(r.data)&&r.data.kind===q.kind&&r.data.page===q.page&&r.data.limit===q.limit&&r.data.items.length===Math.min(q.limit,Math.max(0,r.data.total-(q.page-1)*q.limit))?r.data:null;}catch{return null;}}
export async function readContentDetail(kind:Kind,slug:string):Promise<{status:number;item:PublicItem|null}>{try{const r=await get("/api/v1/content/"+kind+"/"+encodeURIComponent(slug));return {status:r.status,item:r.status===200&&isPublicItem(r.data)&&r.data.kind===kind&&r.data.slug===slug?r.data:null};}catch{return {status:503,item:null};}}
export async function readCalendar(month:string):Promise<{date:string;count:number}[]|null>{
 try{const r=await get("/api/v1/events/calendar?month="+encodeURIComponent(month));const d=r.data as {schemaVersion?:string;generation?:string;month?:string;timezone?:string;days?:{date:string;count:number}[]};if(r.status!==200||d.schemaVersion!=="1.0.0"||d.generation!==GENERATION||d.month!==month||d.timezone!=="Asia/Taipei"||!Array.isArray(d.days)||d.days.length<28||d.days.length>31||!d.days.every(x=>isDay(x.date)&&x.date.startsWith(month+"-")&&Number.isSafeInteger(x.count)&&x.count>=0))return null;return d.days;}catch{return null;}
}
