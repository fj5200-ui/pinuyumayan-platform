import {randomUUID} from "node:crypto";
import {ApiError} from "../../../../../../packages/platform-contract/client.ts";
import {readStatus} from "../../../../lib/status-upstream.ts";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 let requestId:string=randomUUID();
 const headers=()=>({"cache-control":"no-store","x-request-id":requestId});
 try{const snapshot=await readStatus(request.signal,id=>{requestId=id;});return Response.json(snapshot,{headers:headers()});}
 catch(e){return Response.json({code:e instanceof ApiError?e.code:"STATUS_UNAVAILABLE",requestId},{status:503,headers:headers()});}
}
