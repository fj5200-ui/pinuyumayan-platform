"use client";
import {useCallback,useRef,useState} from "react";
import {isSupportEnvelope,isSupportMutation,isSupportReceipt,supportQueryString,type SupportQuery,type SupportCommand} from "../../../packages/platform-contract/support.ts";
export class SupportError extends Error{readonly status:number;readonly code:string;constructor(status:number,code:string){super(code);this.status=status;this.code=code;}}
export function supportError(e:unknown){return e instanceof SupportError?e.status===401||e.code==="SESSION_CHANGED"?"登入狀態已變更，請重新整理。":e.status===400||e.status===413?"送出資料未通過伺服器檢查，請核對欄位後重新整理再送出。":e.status===403?"目前權限不足或操作已失效。":e.status===404?"案件目前無法取得。":e.status===409?"案件版本或操作已變更，請重新取得核對。":e.status===429?"操作過於頻繁，請稍後再試。":"無法確認伺服器結果，請保留輸入。":"無法確認伺服器結果，請保留輸入。";}
export function useSupport(){
 const context=useRef<string|null>(null),invalid=useRef(false),[expired,setExpired]=useState(false);
 const expire=useCallback(()=>{invalid.current=true;context.current=null;setExpired(true);},[]);
 const read=useCallback(async(q:SupportQuery,signal?:AbortSignal)=>{
  if(invalid.current)throw new SupportError(409,"SESSION_CHANGED");
  const r=await fetch("/api/support?"+supportQueryString(q),{cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8500)]):AbortSignal.timeout(8500)});
  if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(r.status===401)expire();if(!r.ok)throw new SupportError(r.status,"UNAVAILABLE");
  const v:unknown=await r.json();if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(!isSupportEnvelope(v,q))throw new SupportError(502,"CONTRACT");
  if(invalid.current||context.current!==null&&v.context!==context.current){expire();throw new SupportError(409,"SESSION_CHANGED");}
  context.current=v.context;return v.data;
 },[expire]);
 const mutate=useCallback(async(cmd:SupportCommand)=>{
  if(invalid.current||!context.current)throw new SupportError(409,"SESSION_CHANGED");
  const b={...cmd,context:context.current};if(!isSupportMutation(b))throw new SupportError(400,"INVALID_INPUT");
  const r=await fetch("/api/support",{method:"POST",headers:{"content-type":"application/json"},cache:"no-store",body:JSON.stringify(b),signal:AbortSignal.timeout(9500)});
  if(r.status===401){expire();throw new SupportError(401,"AUTH_REQUIRED");}
  const v:unknown=await r.json();if(r.status===409&&v&&typeof v==="object"&&"code" in v&&v.code==="SESSION_CHANGED"){expire();throw new SupportError(409,"SESSION_CHANGED");}
  if(!r.ok)throw new SupportError(r.status,"UNAVAILABLE");
  if(!isSupportReceipt(v,b))throw new SupportError(502,"CONTRACT");
  if(invalid.current||context.current!==v.context){expire();throw new SupportError(409,"SESSION_CHANGED");}return v;
 },[expire]);
 return {read,mutate,expired};
}
