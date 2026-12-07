import "server-only";
import {getServiceStatus,ApiError} from "../../../packages/platform-contract/client.ts";
export async function readStatus(signal?:AbortSignal,onRequestId?:(id:string)=>void){
 const base=process.env.STATUS_API_ORIGIN;
 if(!base)throw new ApiError(503,"STATUS_UNAVAILABLE",null);
 const u=new URL(base);
 if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw new ApiError(503,"STATUS_UNAVAILABLE",null);
 return getServiceStatus(new URL("/api/v1/service-status",u).href,{signal,onRequestId});
}
