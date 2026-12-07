import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../lib/identity-upstream";
import {parseCommunicationQuery,isCommunicationMutation,isCommunicationEnvelope,isCommunicationReceipt} from "../../../../../packages/platform-contract/communication.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const error=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
function upstream(status:number,value:unknown){const code=value&&typeof value==="object"&&"code" in value?value.code:null;return error([400,401,403,404,409,429].includes(status)?status:503,code==="SESSION_CHANGED"?"SESSION_CHANGED":status===409?"COMMUNICATION_CONFLICT":status===401?"AUTH_REQUIRED":status===404?"COMMUNICATION_UNAVAILABLE":status===429?"TRY_LATER":"COMMUNICATION_UNAVAILABLE");}
export async function GET(req:Request){
 const token=await sessionToken();if(!token)return error(401,"AUTH_REQUIRED");
 const sp=new URL(req.url).searchParams;if([...sp.keys()].some(k=>sp.getAll(k).length!==1))return error(400,"INVALID_QUERY");
 const q=parseCommunicationQuery(Object.fromEntries(sp));if(!q)return error(400,"INVALID_QUERY");
 try{const r=await identityRequest("communication",token,undefined,q);if(r.status!==200)return upstream(r.status,r.value);return isCommunicationEnvelope(r.value,q)?NextResponse.json(r.value,{headers}):error(502,"CONTRACT_MISMATCH");}catch{return error(503,"COMMUNICATION_UNAVAILABLE");}
}
export async function POST(req:Request){
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return error(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return error(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return error(401,"AUTH_REQUIRED");
 let b:unknown;try{const raw=await req.text();if(new TextEncoder().encode(raw).length>12288)return error(413,"TOO_LARGE");b=JSON.parse(raw);}catch{return error(400,"INVALID_INPUT");}
 if(!isCommunicationMutation(b))return error(400,"INVALID_INPUT");
 try{const r=await identityRequest("communication",token,b);if(r.status!==200)return upstream(r.status,r.value);return isCommunicationReceipt(r.value,b)?NextResponse.json(r.value,{headers}):error(502,"CONTRACT_MISMATCH");}catch{return error(503,"COMMUNICATION_UNAVAILABLE");}
}
