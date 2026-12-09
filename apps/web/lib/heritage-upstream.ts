import "server-only";
import {discardResponse,readBoundedJson} from "./bounded-json.ts";
import {heritageClusterQueryString,heritageQueryString,matchesHeritageClusters,matchesHeritageQuery,isHeritageItem,type HeritageClusterQuery,type HeritageClusterResult,type HeritageKind,type HeritageQuery,type HeritageResult,type HeritageItem} from "../../../packages/platform-contract/heritage.ts";
async function get(path:string){
 const base=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
 const r=await fetch(new URL(path,base),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(5000),headers:{accept:"application/json"}});
 if(!r.ok){await discardResponse(r);return {status:r.status,data:null};}
 return {status:r.status,data:await readBoundedJson(r,3000000)};
}
export async function readHeritage(kind:HeritageKind,q:HeritageQuery):Promise<HeritageResult|null>{try{const r=await get("/api/v1/heritage/"+kind+"?"+heritageQueryString(q));return r.status===200&&matchesHeritageQuery(r.data,kind,q)?r.data:null;}catch{return null;}}
export async function readHeritageClusters(query:HeritageClusterQuery):Promise<HeritageClusterResult|null>{
 try {
  const endpoint="/api/v1/heritage/places/clusters?";
  const detailed:HeritageClusterQuery={...query,markerDetails:true};
  let result=await get(endpoint+heritageClusterQueryString(detailed));
  if(result.status===400){
   // A previous API version rejects the new opt-in query flag.
   const legacy={...query};
   delete legacy.markerDetails;
   result=await get(endpoint+heritageClusterQueryString(legacy));
   return result.status===200&&matchesHeritageClusters(result.data,legacy)?result.data:null;
  }
  return result.status===200&&matchesHeritageClusters(result.data,detailed)?result.data:null;
 } catch {
  return null;
 }
}
export async function readHeritageDetail(kind:HeritageKind,id:string):Promise<{status:number;item:HeritageItem|null}>{try{const r=await get("/api/v1/heritage/"+kind+"/"+encodeURIComponent(id));return {status:r.status,item:r.status===200&&isHeritageItem(r.data)&&r.data.kind===kind&&r.data.id===id?r.data:null};}catch{return {status:503,item:null};}}
