import {randomUUID} from "node:crypto";
import {ApiError} from "../../../../../../packages/platform-contract/client.ts";
import {readStatus} from "../../../../lib/status-upstream.ts";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 const requestId=randomUUID(),headers={"cache-control":"no-store","x-request-id":requestId};
 try{return Response.json(await readStatus(request.signal),{headers});}
 catch(e){return Response.json({code:e instanceof ApiError?e.code:"STATUS_UNAVAILABLE",requestId},{status:503,headers});}
}
