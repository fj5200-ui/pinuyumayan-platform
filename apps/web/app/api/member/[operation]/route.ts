import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../../lib/identity-upstream";
import {isOwnProfile,isVisitorPreview,isProfileUpdate,isBookmarkTarget,isBookmarkMutation,isBookmarkResult,isBookmarkStatus,isBookmarkReceipt,parseBookmarkQuery} from "../../../../../../packages/platform-contract/member.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const error=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
const upstreamError=(status:number)=>error([400,401,403,404,409,429].includes(status)?status:503,status===409?"VERSION_OR_HANDLE_CONFLICT":status===401?"AUTH_REQUIRED":status===403?"FORBIDDEN":status===404?"CONTENT_UNAVAILABLE":"MEMBER_UNAVAILABLE");
export async function GET(req:Request,{params}:{params:Promise<{operation:string}>}){
 const {operation}=await params;if(!["profile","preview","bookmarks","bookmark"].includes(operation))return error(404,"NOT_FOUND");
 const token=await sessionToken();if(!token)return error(401,"AUTH_REQUIRED");
 const query=new URL(req.url).searchParams;if([...query.keys()].some(k=>query.getAll(k).length!==1))return error(400,"INVALID_QUERY");
 const raw=Object.fromEntries(query);
 try{
  let result;
  if(operation==="bookmarks"){const q=parseBookmarkQuery(raw);if(!q)return error(400,"INVALID_QUERY");result=await identityRequest("memberBookmarks",token,undefined,q);}
  else if(operation==="bookmark"){if(!isBookmarkTarget(raw))return error(400,"INVALID_QUERY");result=await identityRequest("memberBookmark",token,undefined,raw);}
  else{if(query.size)return error(400,"INVALID_QUERY");result=await identityRequest(operation==="profile"?"memberProfile":"memberPreview",token);}
  if(result.status!==200)return upstreamError(result.status);
  const ok=operation==="profile"?isOwnProfile(result.value):operation==="preview"?isVisitorPreview(result.value):operation==="bookmark"?isBookmarkStatus(result.value):isBookmarkResult(result.value);
  return ok?NextResponse.json(result.value,{headers}):error(502,"CONTRACT_MISMATCH");
 }catch{return error(503,"MEMBER_UNAVAILABLE");}
}
export async function POST(req:Request,{params}:{params:Promise<{operation:string}>}){
 const {operation}=await params;if(operation!=="profile"&&operation!=="bookmarks")return error(404,"NOT_FOUND");
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return error(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return error(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return error(401,"AUTH_REQUIRED");
 let body:unknown;try{const raw=await req.text();if(new TextEncoder().encode(raw).length>8192)return error(413,"TOO_LARGE");body=JSON.parse(raw);}catch{return error(400,"INVALID_INPUT");}
 if(operation==="profile"?!isProfileUpdate(body):!isBookmarkMutation(body))return error(400,"INVALID_INPUT");
 try{const r=await identityRequest(operation==="profile"?"memberProfile":"memberBookmarks",token,body);if(r.status!==200)return upstreamError(r.status);return (operation==="profile"?isOwnProfile(r.value):isBookmarkReceipt(r.value))?NextResponse.json(r.value,{headers}):error(502,"CONTRACT_MISMATCH");}catch{return error(503,"MEMBER_UNAVAILABLE");}
}