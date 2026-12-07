import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../lib/identity-upstream";
import {parseReportQuery,isReportMutation,isReportEnvelope,isReportReceipt} from "../../../../../packages/platform-contract/moderation.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
function upstream(status:number,value:unknown){const code=value&&typeof value==="object"&&"code" in value?value.code:null;return fail([400,401,403,404,409,429].includes(status)?status:503,code==="SESSION_CHANGED"?"SESSION_CHANGED":status===409?"REPORT_CONFLICT":status===401?"AUTH_REQUIRED":status===403?"FORBIDDEN":status===429?"TRY_LATER":"REPORT_UNAVAILABLE");}
export async function GET(req:Request){
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 const sp=new URL(req.url).searchParams;if([...sp.keys()].some(k=>sp.getAll(k).length!==1))return fail(400,"INVALID_QUERY");
 const q=parseReportQuery(Object.fromEntries(sp));if(!q)return fail(400,"INVALID_QUERY");
 try{const r=await identityRequest("socialReports",token,undefined,q);if(r.status!==200)return upstream(r.status,r.value);return isReportEnvelope(r.value,q)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"REPORT_UNAVAILABLE");}
}
export async function POST(req:Request){
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 let b:unknown;try{const raw=await req.text();if(new TextEncoder().encode(raw).length>16000)return fail(413,"TOO_LARGE");b=JSON.parse(raw);}catch{return fail(400,"INVALID_INPUT");}
 if(!isReportMutation(b))return fail(400,"INVALID_INPUT");
 try{const r=await identityRequest("socialReports",token,b);if(r.status!==200)return upstream(r.status,r.value);return isReportReceipt(r.value,b)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"REPORT_UNAVAILABLE");}
}
