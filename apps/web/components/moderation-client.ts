"use client";
import {useCallback,useRef,useState} from "react";
import {isReportEnvelope,isReportMutation,isReportReceipt,reportQueryString,type ReportQuery,type ReportCommand} from "../../../packages/platform-contract/moderation.ts";
class ReportError extends Error{constructor(public status:number,public code:string){super(code);}}
export function reportMessage(e:unknown){return e instanceof ReportError?e.status===401||e.code==="SESSION_CHANGED"?"登入狀態已變更，請重新整理。":e.status===403?"目前權限不足或不符合獨立審查條件。":e.status===404?"內容或案件目前不可取得。":e.status===409?"案件或內容版本已改變，請重新取得核對。":e.status===429?"檢舉操作過於頻繁，請稍後再試。":"無法確認伺服器結果，請保留輸入。":"無法確認伺服器結果，請保留輸入。";}
export function useReports(){
 const context=useRef<string|null>(null),invalid=useRef(false),[expired,setExpired]=useState(false);
 const expire=useCallback(()=>{invalid.current=true;context.current=null;setExpired(true);},[]);
 const read=useCallback(async(q:ReportQuery,signal?:AbortSignal)=>{
  if(invalid.current)throw new ReportError(409,"SESSION_CHANGED");
  const r=await fetch("/api/social-reports?"+reportQueryString(q),{cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8500)]):AbortSignal.timeout(8500)});
  if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(r.status===401)expire();if(!r.ok)throw new ReportError(r.status,"UNAVAILABLE");
  const v:unknown=await r.json();if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(!isReportEnvelope(v,q))throw new ReportError(502,"CONTRACT");
  if(invalid.current||context.current!==null&&v.context!==context.current){expire();throw new ReportError(409,"SESSION_CHANGED");}
  context.current=v.context;return v.data;
 },[expire]);
 const mutate=useCallback(async(cmd:ReportCommand)=>{
  if(invalid.current||!context.current)throw new ReportError(409,"SESSION_CHANGED");
  const b={...cmd,context:context.current};if(!isReportMutation(b))throw new ReportError(400,"INVALID_INPUT");
  const r=await fetch("/api/social-reports",{method:"POST",headers:{"content-type":"application/json"},cache:"no-store",body:JSON.stringify(b),signal:AbortSignal.timeout(9500)});
  if(r.status===401){expire();throw new ReportError(401,"AUTH_REQUIRED");}
  const v:unknown=await r.json();if(r.status===409&&v&&typeof v==="object"&&"code" in v&&v.code==="SESSION_CHANGED"){expire();throw new ReportError(409,"SESSION_CHANGED");}
  if(!r.ok)throw new ReportError(r.status,"UNAVAILABLE");
  if(!isReportReceipt(v,b))throw new ReportError(502,"CONTRACT");
  if(invalid.current||context.current!==v.context){expire();throw new ReportError(409,"SESSION_CHANGED");}return v;
 },[expire]);
 return {read,mutate,expired};
}