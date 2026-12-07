import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {isUuid} from "../../../../../../packages/platform-contract/identity.ts";
import {isKnowledgeFeedback,isKnowledgeFeedbackMutation,isKnowledgeFeedbackReceipt} from "../../../../../../packages/platform-contract/knowledge.ts";
import {identityRequest,sessionToken} from "../../../../lib/identity-upstream";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
const error=(r:{status:number;value:unknown})=>fail([400,401,403,404,409,429].includes(r.status)?r.status:503,(r.value as {code?:unknown})?.code==="SESSION_CHANGED"?"SESSION_CHANGED":r.status===409?"FEEDBACK_CONFLICT":r.status===401?"AUTH_REQUIRED":r.status===404?"NOT_FOUND":"FEEDBACK_UNAVAILABLE");
export async function GET(req:Request){
 const s=new URL(req.url).searchParams,id=s.get("id"),revision=s.get("revision");
 if([...s.keys()].some(k=>!["id","revision"].includes(k)||s.getAll(k).length!==1)||!isUuid(id)||!revision||!/^[1-9]\d{0,8}$/.test(revision))return fail(400,"INVALID_QUERY");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 try{const r=await identityRequest("knowledgeFeedback",token,undefined,{id,revision:Number(revision)});if(r.status!==200)return error(r);return isKnowledgeFeedback(r.value)&&r.value.id===id&&r.value.revision===Number(revision)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"FEEDBACK_UNAVAILABLE");}
}
export async function POST(req:Request){
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 let body:unknown;try{const raw=await req.text();if(new TextEncoder().encode(raw).length>2048)return fail(413,"TOO_LARGE");body=JSON.parse(raw);}catch{return fail(400,"INVALID_INPUT");}
 if(!isKnowledgeFeedbackMutation(body))return fail(400,"INVALID_INPUT");
 try{const r=await identityRequest("knowledgeFeedback",token,body);if(r.status!==200)return error(r);return isKnowledgeFeedbackReceipt(r.value,body)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"FEEDBACK_UNAVAILABLE");}
}
