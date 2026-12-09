import "server-only";
import {discardResponse,readBoundedJson} from "./bounded-json.ts";
import {isPublicItem,isPublicResult,type PublicItem,type PublicResult} from "../../../packages/platform-contract/content.ts";
import {knowledgeQueryString,isKnowledgeSuggestions,isKnowledgeRelated,type KnowledgeQuery} from "../../../packages/platform-contract/knowledge.ts";

async function get(path:string){
 const origin=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(origin.protocol)||origin.username||origin.password||origin.pathname!=="/"||origin.search||origin.hash)throw Error("invalid origin");
 const response=await fetch(new URL(path,origin),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000),headers:{accept:"application/json"}});
 if(!response.ok){await discardResponse(response);return {status:response.status,value:null};}
 return {status:response.status,value:await readBoundedJson(response,3000000)};
}
export async function readKnowledge(query:KnowledgeQuery):Promise<PublicResult|null>{
 try{const r=await get("/api/v1/content/knowledge?"+knowledgeQueryString(query));return r.status===200&&isPublicResult(r.value)&&r.value.kind==="knowledge"&&r.value.page===query.page&&r.value.limit===query.limit&&r.value.items.length===Math.min(query.limit,Math.max(0,r.value.total-(query.page-1)*query.limit))?r.value:null;}catch{return null;}
}
export async function readKnowledgeDetail(slug:string):Promise<{status:number;item:PublicItem|null}>{
 try{const r=await get("/api/v1/content/knowledge/"+encodeURIComponent(slug));return {status:r.status,item:r.status===200&&isPublicItem(r.value)&&r.value.kind==="knowledge"&&r.value.slug===slug?r.value:null};}catch{return {status:503,item:null};}
}
export async function readKnowledgeSuggestions(q:string,limit=8){
 try{const r=await get("/api/v1/knowledge/suggestions?"+new URLSearchParams({q,limit:String(limit)}));return r.status===200&&isKnowledgeSuggestions(r.value,{q,limit})?r.value:null;}catch{return null;}
}
export async function readKnowledgeRelated(slug:string,id:string){
 try{const r=await get("/api/v1/knowledge/"+encodeURIComponent(slug)+"/related?limit=8");return r.status===200&&isKnowledgeRelated(r.value,id)?r.value:null;}catch{return null;}
}
