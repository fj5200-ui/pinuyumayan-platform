import {NextResponse} from "next/server";
import {randomUUID} from "node:crypto";
import {isUuid} from "../../../../../../../../packages/platform-contract/identity.ts";
import {isKnowledgeHistory} from "../../../../../../../../packages/platform-contract/knowledge.ts";
import {identityRequest,sessionToken} from "../../../../../../lib/identity-upstream";
export const dynamic="force-dynamic";
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const fail=(status:number,code:string)=>NextResponse.json({code,requestId:randomUUID()},{status,headers});
export async function GET(req:Request){
 const s=new URL(req.url).searchParams,id=s.get("id"),before=s.get("before"),limit=s.get("limit")??"5";
 if([...s.keys()].some(k=>!["id","before","limit"].includes(k)||s.getAll(k).length!==1)||!isUuid(id)||before!==null&&!/^[1-9]\d{0,8}$/.test(before)||!/^([1-9]|10)$/.test(limit))return fail(400,"INVALID_QUERY");
 const token=await sessionToken();if(!token)return fail(401,"AUTH_REQUIRED");
 try{const r=await identityRequest("knowledgeHistory",token,undefined,{id,before:before===null?null:Number(before),limit:Number(limit)});if(r.status!==200)return fail([400,401,403,404,409,429].includes(r.status)?r.status:503,r.status===401?"AUTH_REQUIRED":r.status===403?"CONTENT_FORBIDDEN":"CONTENT_UNAVAILABLE");return isKnowledgeHistory(r.value)&&r.value.id===id?NextResponse.json(r.value,{headers}):fail(502,"CONTRACT_MISMATCH");}catch{return fail(503,"CONTENT_UNAVAILABLE");}
}
