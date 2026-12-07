import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {isLoginInput,isRevokeInput,isIdentity,isSessionItems,isToken} from "../../../../../../packages/platform-contract/identity.ts";
import {identityRequest,sessionToken,SESSION_COOKIE,type IdentityOperation} from "../../../../lib/identity-upstream";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
function error(status:number,code:string){return NextResponse.json({code,requestId:randomUUID()},{status,headers});}
const allowedOrigin=(r:Request)=>{const o=r.headers.get("origin"),allowed=(process.env.IDENTITY_ALLOWED_ORIGINS??"").split(",").filter(Boolean);return !!o&&allowed.includes(o)&&r.headers.get("sec-fetch-site")!=="cross-site";};
const getOps=["me","sessions"] as const;
const postOps=["login","logout","revoke"] as const;
export async function GET(_r:Request,{params}:{params:Promise<{operation:string}>}){
 const {operation}=await params;if(!getOps.includes(operation as typeof getOps[number]))return error(404,"NOT_FOUND");
 const token=await sessionToken();if(!token)return error(401,"AUTH_REQUIRED");
 try{const r=await identityRequest(operation as IdentityOperation,token);if(r.status!==200)return error(r.status===401?401:503,r.status===401?"AUTH_REQUIRED":"SERVICE_UNAVAILABLE");
 if(operation==="me"?!isIdentity(r.value):!isSessionItems(r.value))return error(502,"CONTRACT_MISMATCH");
 return NextResponse.json(r.value,{headers});
 }catch{return error(503,"SERVICE_UNAVAILABLE");}
}
export async function POST(req:Request,{params}:{params:Promise<{operation:string}>}){
 const {operation}=await params;if(!postOps.includes(operation as typeof postOps[number]))return error(404,"NOT_FOUND");
 if(!allowedOrigin(req))return error(403,"ORIGIN_DENIED");
 if(!/^application\/json(?:;|$)/i.test(req.headers.get("content-type")??""))return error(415,"INVALID_CONTENT_TYPE");
 const size=Number(req.headers.get("content-length")??0);if(size>8192)return error(413,"TOO_LARGE");
 let b:unknown;try{const raw=await req.text();if(raw.length>8192)return error(413,"TOO_LARGE");b=JSON.parse(raw);}catch{return error(400,"INVALID_INPUT");}
 if(operation==="login"&&!isLoginInput(b)||operation==="revoke"&&!isRevokeInput(b)||operation==="logout"&&(typeof b!=="object"||b===null||Array.isArray(b)||Object.keys(b).length!==0))return error(400,"INVALID_INPUT");
 const token=await sessionToken();if(operation!=="login"&&!token)return error(401,"AUTH_REQUIRED");
 try{
 const r=await identityRequest(operation as IdentityOperation,token,b);
 if(r.status!==200){const code=r.status===401?(operation==="login"?"INVALID_CREDENTIALS":"AUTH_REQUIRED"):r.status===429?"TRY_LATER":r.status===404?"NOT_FOUND":r.status===409?"USE_LOGOUT":"SERVICE_UNAVAILABLE";return error([400,401,403,404,409,429].includes(r.status)?r.status:503,code);}
 if(operation==="login"){
  const v=r.value as {identity?:unknown;token?:unknown};
  if(!v||!isIdentity(v.identity)||!isToken(v.token))return error(502,"CONTRACT_MISMATCH");
  const response=NextResponse.json({identity:v.identity},{headers});
  response.cookies.set(SESSION_COOKIE,v.token,{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:8*3600});
  return response;
 }
 if(!r.value||typeof r.value!=="object"||(r.value as {ok?:unknown}).ok!==true)return error(502,"CONTRACT_MISMATCH");
 const response=NextResponse.json({ok:true},{headers});
 if(operation==="logout")response.cookies.set(SESSION_COOKIE,"",{httpOnly:true,secure:true,sameSite:"lax",path:"/",maxAge:0});
 return response;
 }catch{return error(503,"SERVICE_UNAVAILABLE");}
}
