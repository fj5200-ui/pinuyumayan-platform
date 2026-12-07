import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../../../lib/identity-upstream";
import {isKind,isMutation,isWorkflowResult,parseWorkflowQuery,STATES} from "../../../../../../../packages/platform-contract/content.ts";
import {isUuid} from "../../../../../../../packages/platform-contract/identity.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
const err=(status:number)=>fail([400,401,403,404,409,429].includes(status)?status:503,status===409?"CONTENT_CONFLICT":status===403?"CONTENT_FORBIDDEN":status===401?"AUTH_REQUIRED":"CONTENT_UNAVAILABLE");
export async function GET(req:Request,{params}:{params:Promise<{kind:string}>}){
 const {kind}=await params;if(!isKind(kind))return fail(404,"NOT_FOUND");
 const search=new URL(req.url).searchParams;
 if([...search.keys()].some(k=>search.getAll(k).length!==1))return fail(400,"INVALID_QUERY");
 const q=parseWorkflowQuery(Object.fromEntries(search));if(!q)return fail(400,"INVALID_QUERY");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 try{const r=await identityRequest(kind==="news"?"newsContent":kind==="events"?"eventsContent":"knowledgeContent",token,undefined,q);if(r.status!==200)return err(r.status);return isWorkflowResult(r.value)&&r.value.kind===kind?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"CONTENT_UNAVAILABLE");}
}
export async function POST(req:Request,{params}:{params:Promise<{kind:string}>}){
 const {kind}=await params;if(!isKind(kind))return fail(404,"NOT_FOUND");
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 let body:unknown;try{const raw=await req.text();if(raw.length>30000||new TextEncoder().encode(raw).length>60000)return fail(413,"TOO_LARGE");body=JSON.parse(raw);}catch{return fail(400,"INVALID_INPUT");}
 if(!isMutation(body)||body.kind!==kind)return fail(400,"INVALID_INPUT");
 try{const r=await identityRequest(kind==="news"?"newsContent":kind==="events"?"eventsContent":"knowledgeContent",token,body);if(r.status!==200)return (r.value as {code?:unknown})?.code==="SESSION_CHANGED"?fail(409,"SESSION_CHANGED"):err(r.status);const v=r.value as {id?:unknown;version?:unknown;revision?:unknown;state?:unknown};return v&&isUuid(v.id)&&Number.isSafeInteger(v.version)&&Number.isSafeInteger(v.revision)&&STATES.includes(v.state as typeof STATES[number])?NextResponse.json(v,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"CONTENT_UNAVAILABLE");}
}
