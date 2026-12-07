import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../../lib/identity-upstream";
import {isAttentionSnapshot,isAttentionUpdate} from "../../../../../../packages/platform-contract/notification-preferences.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
const upstream=(s:number)=>fail([400,401,403,409,429].includes(s)?s:503,s===409?"PREFERENCE_CONFLICT":s===401?"AUTH_REQUIRED":"PREFERENCES_UNAVAILABLE");
export async function GET(req:Request){
 if(new URL(req.url).searchParams.size)return fail(400,"INVALID_QUERY");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 try{const r=await identityRequest("notificationPreferences",token);if(r.status!==200)return upstream(r.status);return isAttentionSnapshot(r.value)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"PREFERENCES_UNAVAILABLE");}
}
export async function POST(req:Request){
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 let b:unknown;try{const raw=await req.text();if(new TextEncoder().encode(raw).length>2048)return fail(413,"TOO_LARGE");b=JSON.parse(raw);}catch{return fail(400,"INVALID_INPUT");}
 if(!isAttentionUpdate(b))return fail(400,"INVALID_PREFERENCES");
 try{const r=await identityRequest("notificationPreferences",token,b);if(r.status===409&&r.value&&typeof r.value==="object"&&"code" in r.value&&r.value.code==="SESSION_CHANGED")return fail(409,"SESSION_CHANGED");if(r.status!==200)return upstream(r.status);return isAttentionSnapshot(r.value)&&r.value.context===b.context&&r.value.version===b.expectedVersion+1?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"PREFERENCES_UNAVAILABLE");}
}
