"use client";
import {useCallback,useRef,useState} from "react";
import {communicationQueryString,isCommunicationEnvelope,isCommunicationMutation,isCommunicationReceipt,type CommunicationMutation,type CommunicationQuery} from "../../../packages/platform-contract/communication.ts";
export class CommunicationError extends Error{constructor(public status:number,public code:string){super(code);}}
export function communicationMessage(e:unknown){return e instanceof CommunicationError?e.code==="SESSION_CHANGED"||e.status===401?"登入身分已改變，請重新整理。":e.status===404?"目前無法取得此聯絡對象或對話。":e.status===429?"操作過於頻繁，請稍後再試。":e.status===409?"資料版本或操作識別碼衝突，請重新取得核對。":e.status===403?"目前沒有執行此操作的權限。":"未能確認操作結果，請重試或重新取得。":"未能確認操作結果，請重試或重新取得。";}
type Command=CommunicationMutation extends infer T?T extends {context:string}?Omit<T,"context">:never:never;
export function useCommunication(){
 const context=useRef<string|null>(null),invalid=useRef(false);
 const [expired,setExpired]=useState(false);
 const expire=useCallback(()=>{invalid.current=true;context.current=null;setExpired(true);},[]);
 const read=useCallback(async(q:CommunicationQuery,signal?:AbortSignal)=>{
  if(invalid.current)throw new CommunicationError(409,"SESSION_CHANGED");
  const r=await fetch("/api/communication?"+communicationQueryString(q),{cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8500)]):AbortSignal.timeout(8500)});
  if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(r.status===401)expire();if(!r.ok)throw new CommunicationError(r.status,r.status===401?"AUTH_REQUIRED":"UNAVAILABLE");
  const v:unknown=await r.json();if(signal?.aborted)throw new DOMException("Request aborted","AbortError");if(!isCommunicationEnvelope(v,q))throw new CommunicationError(502,"CONTRACT");
  if(invalid.current||context.current!==null&&context.current!==v.context){expire();throw new CommunicationError(409,"SESSION_CHANGED");}
  context.current=v.context;return v;
 },[expire]);
 const mutate=useCallback(async(command:Command)=>{
  if(invalid.current||!context.current)throw new CommunicationError(409,"SESSION_CHANGED");
  const b={...command,context:context.current};if(!isCommunicationMutation(b))throw new CommunicationError(400,"INVALID_INPUT");
  const r=await fetch("/api/communication",{method:"POST",headers:{"content-type":"application/json"},cache:"no-store",signal:AbortSignal.timeout(9500),body:JSON.stringify(b)});
  if(r.status===401){expire();throw new CommunicationError(401,"AUTH_REQUIRED");}
  const v:unknown=await r.json();
  if(r.status===409&&v&&typeof v==="object"&&"code" in v&&v.code==="SESSION_CHANGED"){expire();throw new CommunicationError(r.status,"SESSION_CHANGED");}
  if(!r.ok)throw new CommunicationError(r.status,"UNAVAILABLE");
  if(!isCommunicationReceipt(v,b))throw new CommunicationError(502,"CONTRACT");
  if(invalid.current||v.context!==context.current){expire();throw new CommunicationError(409,"SESSION_CHANGED");}return v;
 },[expire]);
 return {read,mutate,expired};
}
