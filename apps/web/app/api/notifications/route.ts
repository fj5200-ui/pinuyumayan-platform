import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {identityRequest,sessionToken} from "../../../lib/identity-upstream";
import {isNotificationInbox,isNotificationMutation,isNotificationReceipt,parseNotificationQuery} from "../../../../../packages/platform-contract/notifications.ts";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
const upstream=(s:number)=>fail([400,401,403,409,429].includes(s)?s:503,s===401?"AUTH_REQUIRED":s===403?"FORBIDDEN":s===409?"NOTIFICATION_CONFLICT":"NOTIFICATION_UNAVAILABLE");
export async function GET(req:Request){
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 const sp=new URL(req.url).searchParams;if([...sp.keys()].some(k=>sp.getAll(k).length!==1))return fail(400,"INVALID_QUERY");
 const q=parseNotificationQuery(Object.fromEntries(sp));if(!q)return fail(400,"INVALID_QUERY");
 try{const r=await identityRequest("memberNotifications",token,undefined,q);if(r.status!==200)return upstream(r.status);return isNotificationInbox(r.value,q)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"NOTIFICATION_UNAVAILABLE");}
}
export async function POST(req:Request){
 const origin=req.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);
 if(!origin||!allowed.includes(origin)||req.headers.get("sec-fetch-site")==="cross-site")return fail(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return fail(415,"INVALID_CONTENT_TYPE");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 let b:unknown;try{const raw=await req.text();if(new TextEncoder().encode(raw).length>8192)return fail(413,"TOO_LARGE");b=JSON.parse(raw);}catch{return fail(400,"INVALID_INPUT");}
 if(!isNotificationMutation(b))return fail(400,"INVALID_INPUT");
 try{const r=await identityRequest("memberNotifications",token,b);if(r.status!==200)return upstream(r.status);return isNotificationReceipt(r.value)&&(b.action==="readAll"||r.value.changed<=b.ids.length)?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"NOTIFICATION_UNAVAILABLE");}
}
