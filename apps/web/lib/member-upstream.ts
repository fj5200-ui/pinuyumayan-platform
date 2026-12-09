import "server-only";
import {discardResponse,readBoundedJson} from "./bounded-json.ts";
import {identityRequest,sessionToken} from "./identity-upstream";
import {isOwnProfile,isVisitorPreview,isVisitorProfile,isBookmarkResult,isHandle,type BookmarkQuery} from "../../../packages/platform-contract/member.ts";
export async function readMemberProfile(){
 const token=await sessionToken();if(!token)return {status:401,profile:null};
 try{const r=await identityRequest("memberProfile",token);return {status:r.status,profile:r.status===200&&isOwnProfile(r.value)?r.value:null};}catch{return {status:503,profile:null};}
}
export async function readMemberPreview(){
 const token=await sessionToken();if(!token)return {status:401,preview:null};
 try{const r=await identityRequest("memberPreview",token);return {status:r.status,preview:r.status===200&&isVisitorPreview(r.value)?r.value:null};}catch{return {status:503,preview:null};}
}
export async function readBookmarks(q:BookmarkQuery){
 const token=await sessionToken();if(!token)return {status:401,data:null};
 try{const r=await identityRequest("memberBookmarks",token,undefined,q);return {status:r.status,data:r.status===200&&isBookmarkResult(r.value)?r.value:null};}catch{return {status:503,data:null};}
}
export async function readPublicProfile(handle:string){
 if(!isHandle(handle))return {status:404,profile:null};
 try{const base=new URL(process.env.STATUS_API_ORIGIN??"");if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error();
 const r=await fetch(new URL("/api/v1/members/public/"+encodeURIComponent(handle),base),{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(4500),headers:{accept:"application/json"}});
 if(!r.ok){await discardResponse(r);return {status:r.status,profile:null};}
 const value=await readBoundedJson(r,8192);return isVisitorProfile(value)&&value.handle===handle?{status:200,profile:value}:{status:503,profile:null};}catch{return {status:503,profile:null};}
}