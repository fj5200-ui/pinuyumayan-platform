import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../../lib/identity-upstream";
import {isHomeMutation,isWorkflowSnapshot,isMutationReceipt} from "../../../../../../packages/platform-contract/home-workflow.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
function responseError(status:number){return fail(status===401?401:status===403?403:status===409?409:status===404?404:status===400?400:503,status===409?"VERSION_OR_STATE_CONFLICT":status===403?"WORKFLOW_FORBIDDEN":status===401?"AUTH_REQUIRED":status===404?"DRAFT_UNAVAILABLE":"WORKFLOW_UNAVAILABLE");}
export async function GET(){const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");try{const r=await identityRequest("homeWorkflow",token);if(r.status!==200)return responseError(r.status);return isWorkflowSnapshot(r.value)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"WORKFLOW_UNAVAILABLE");}}
export async function POST(req:Request){
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 let body:unknown;try{const raw=await req.text();if(raw.length>8192)return fail(413,"TOO_LARGE");body=JSON.parse(raw);}catch{return fail(400,"INVALID_INPUT");}
 if(!isHomeMutation(body))return fail(400,"INVALID_INPUT");
 try{
  const r=await identityRequest("homeWorkflow",token,body);
  if(r.status===409&&(r.value as {code?:unknown})?.code==="SESSION_CHANGED")return fail(409,"SESSION_CHANGED");
  if(r.status!==200)return responseError(r.status);
  return isMutationReceipt(r.value)&&r.value.id===body.id&&r.value.version===body.expectedVersion+1?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");
 }catch{return fail(503,"WORKFLOW_UNAVAILABLE");}
}
