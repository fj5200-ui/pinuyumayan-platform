import {isStatusSnapshot,type StatusSnapshot} from "./status.ts";
export class ApiError extends Error{
 readonly status:number;readonly code:string;readonly requestId:string|null;
 constructor(status:number,code:string,requestId:string|null){super(code);this.status=status;this.code=code;this.requestId=requestId;}
}
// Public read-only GET only. No automatic retry of writes or personalized requests.
export async function getServiceStatus(url:string, options:{signal?:AbortSignal;fetchImpl?:typeof fetch;timeoutMs?:number;onRequestId?:(id:string)=>void}={}):Promise<StatusSnapshot>{
 const f=options.fetchImpl??fetch;
 const signal=AbortSignal.any([AbortSignal.timeout(options.timeoutMs??4500),...(options.signal?[options.signal]:[])]);
 let res:Response;
 try{res=await f(url,{method:"GET",headers:{accept:"application/json"},cache:"no-store",redirect:"error",signal});}
 catch(e){if(options.signal?.aborted)throw options.signal.reason;throw new ApiError(503,"STATUS_UNAVAILABLE",null);}
 const rawRequestId=res.headers.get("x-request-id");
 const requestId=rawRequestId&&/^[A-Za-z0-9_-]{1,100}$/.test(rawRequestId)?rawRequestId:null;
 if(requestId)options.onRequestId?.(requestId);
 if(!res.ok)throw new ApiError(res.status,"STATUS_UNAVAILABLE",requestId);
 if(!res.headers.get("content-type")?.includes("application/json"))throw new ApiError(502,"CONTRACT_MISMATCH",requestId);
 try{
  const raw=await res.text();
  if(raw.length>65536)throw Error("large response");
  const value:unknown=JSON.parse(raw);
  if(!isStatusSnapshot(value))throw Error("invalid snapshot");
  return value;
 }catch{throw new ApiError(502,"CONTRACT_MISMATCH",requestId);}
}
