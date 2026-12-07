import {NextResponse} from "next/server";
import {identityRequest,sessionToken} from "../../../../../lib/identity-upstream";
import {isHomeRestoreInput,isHomeRevisionPage,isMutationReceipt,parseHomeRevisionQuery} from "../../../../../../../packages/platform-contract/home-workflow.ts";

export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:crypto.randomUUID()},{status,headers});

function upstreamError(status:number,value:unknown){
 const code=(value as {code?:unknown})?.code;
 if(status===409)return fail(409,code==="SESSION_CHANGED"?"SESSION_CHANGED":"VERSION_OR_STATE_CONFLICT");
 if(status===400)return fail(400,"INVALID_WORKFLOW_INPUT");
 if(status===401)return fail(401,"AUTH_REQUIRED");
 if(status===403)return fail(403,"WORKFLOW_FORBIDDEN");
 if(status===404)return fail(404,"REVISION_UNAVAILABLE");
 return fail(503,"WORKFLOW_UNAVAILABLE");
}

export async function GET(req:Request){
 const token=await sessionToken();
 if(!token)return fail(401,"AUTH_REQUIRED");
 const params=new URL(req.url).searchParams;
 if(params.size>1)return fail(400,"INVALID_WORKFLOW_INPUT");
 const query=parseHomeRevisionQuery(Object.fromEntries(params));
 if(!query)return fail(400,"INVALID_WORKFLOW_INPUT");
 try{
  const result=await identityRequest("homeWorkflowRevisions",token,undefined,query);
  if(result.status!==200)return upstreamError(result.status,result.value);
  return isHomeRevisionPage(result.value)?NextResponse.json(result.value,{headers}):fail(502,"CONTRACT_MISMATCH");
 }catch{return fail(503,"WORKFLOW_UNAVAILABLE");}
}

export async function POST(req:Request){
 const origin=req.headers.get("origin");
 const allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();
 if(!token)return fail(401,"AUTH_REQUIRED");
 let body:unknown;
 try{
  const raw=await req.text();
  if(raw.length>8192)return fail(413,"TOO_LARGE");
  body=JSON.parse(raw);
 }catch{return fail(400,"INVALID_WORKFLOW_INPUT");}
 if(!isHomeRestoreInput(body))return fail(400,"INVALID_WORKFLOW_INPUT");
 try{
  const result=await identityRequest("homeWorkflowRevisions",token,body);
  if(result.status!==200)return upstreamError(result.status,result.value);
  const receipt=result.value;
  if(!isMutationReceipt(receipt)||receipt.id!==body.id||receipt.version!==1||receipt.state!=="draft"||receipt.publishedRevision!==null)return fail(502,"CONTRACT_MISMATCH");
  return NextResponse.json(receipt,{headers});
 }catch{return fail(503,"WORKFLOW_UNAVAILABLE");}
}
