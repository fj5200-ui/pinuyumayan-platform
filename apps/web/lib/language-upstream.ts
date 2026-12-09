import "server-only";
import {discardResponse,readBoundedJson} from "./bounded-json.ts";
import {languageValidationEnabled,isLanguageResultForQuery,isLanguageEntry,queryString,type Query,type LanguageResult,type LanguageEntry} from "../../../packages/platform-contract/language.ts";
export const languageScope=()=>languageValidationEnabled(process.env.LANGUAGE_VALIDATION_GENERATION)?"validation":"public";
async function request(path:string){
 const base=new URL(process.env.STATUS_API_ORIGIN??"");
 if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("invalid origin");
 return fetch(new URL(path,base),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4500),headers:{accept:"application/json"}});
}
export async function readLanguage(q:Query):Promise<LanguageResult|null>{
 try{const scope=languageScope(),r=await request("/api/v1/language/"+scope+"?"+queryString(q));if(!r.ok){await discardResponse(r);return null;}const v=await readBoundedJson(r,262144);return isLanguageResultForQuery(v,q,scope)?v:null;}catch{return null;}
}
export async function readLanguageEntry(id:string):Promise<{status:number;entry:LanguageEntry|null}>{
 if(!/^[a-f0-9]{64}$/.test(id))return {status:404,entry:null};
 try{const scope=languageScope(),r=await request("/api/v1/language/"+scope+"/"+id);if(!r.ok){await discardResponse(r);return {status:r.status,entry:null};}const v=await readBoundedJson(r,16000);return isLanguageEntry(v)&&v.id===id&&(scope==="validation"||v.sourceRights==="approved"&&v.cultureState==="approved")?{status:200,entry:v}:{status:503,entry:null};}catch{return {status:503,entry:null};}
}
