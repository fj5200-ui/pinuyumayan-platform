import "server-only";
import {isSearchResult,isRelatedResult,searchQueryString,isSearchId,type SearchKind,type SearchQuery,type SearchResult,type RelatedResult} from "../../../packages/platform-contract/search.ts";
async function read(path:string,signal?:AbortSignal){
 const base=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
 const r=await fetch(new URL(path,base),{cache:"no-store",redirect:"error",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(4500)]):AbortSignal.timeout(4500),headers:{accept:"application/json"}});
 if(!r.ok)return {status:r.status,data:null};const raw=await r.text();if(raw.length>300000)throw Error("oversize response");
 return {status:r.status,data:JSON.parse(raw) as unknown};
}
export async function readSearch(q:SearchQuery,signal?:AbortSignal):Promise<SearchResult|null>{
 try{const r=await read("/api/v1/search/public?"+searchQueryString(q),signal);return r.status===200&&isSearchResult(r.data)&&r.data.page===q.page&&r.data.limit===q.limit?r.data:null;}catch{return null;}
}
export async function readRelated(kind:SearchKind,id:string):Promise<RelatedResult|null>{
 if(!isSearchId(kind,id))return null;
 try{const r=await read("/api/v1/search/related/"+kind+"/"+encodeURIComponent(id));return r.status===200&&isRelatedResult(r.data)&&r.data.sourceKind===kind&&r.data.sourceId===id?r.data:null;}catch{return null;}
}
