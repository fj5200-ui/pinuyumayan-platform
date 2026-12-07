"use client";
import {useCallback,useRef,useState} from "react";
import {isSocialEnvelope,isSocialMutation,isSocialReceipt,socialQueryString,type SocialQuery,type SocialCommand} from "../../../packages/platform-contract/social.ts";
class SocialError extends Error{constructor(public status:number,public code:string){super(code);}}
export function socialMessage(e:unknown){return e instanceof SocialError?e.status===401||e.code==="SESSION_CHANGED"?"登入身分已改變，請重新整理。":e.status===403?"權限、公開同意或審核條件尚未符合。":e.status===404?"此內容目前不可取得或互動。":e.status===409?"資料版本已改變，請重新取得後核對。":e.status===429?"操作過於頻繁，請稍後再試。":"無法確認伺服器結果，請保留輸入並重新取得。":"無法確認伺服器結果，請保留輸入並重新取得。";}
export function useSocial(){
 const context=useRef<string|null>(null),invalid=useRef(false);
 const [expired,setExpired]=useState(false);
 const expire=useCallback(()=>{invalid.current=true;context.current=null;setExpired(true);},[]);
 const read=useCallback(async(q:SocialQuery,signal?:AbortSignal)=>{
  if(invalid.current)throw new SocialError(409,"SESSION_CHANGED");
  const r=await fetch("/api/social?"+socialQueryString(q),{cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8500)]):AbortSignal.timeout(8500)});
  if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(r.status===401)expire();if(!r.ok)throw new SocialError(r.status,r.status===401?"AUTH_REQUIRED":"UNAVAILABLE");
  const v:unknown=await r.json();if(signal?.aborted)throw new DOMException("Request aborted","AbortError");
  if(!isSocialEnvelope(v,q))throw new SocialError(502,"CONTRACT");
  if(invalid.current||context.current!==null&&v.context!==context.current){expire();throw new SocialError(409,"SESSION_CHANGED");}
  context.current=v.context;return v.data;
 },[expire]);
 const mutate=useCallback(async(cmd:SocialCommand)=>{
  if(invalid.current||!context.current)throw new SocialError(409,"SESSION_CHANGED");
  const body={...cmd,context:context.current};if(!isSocialMutation(body))throw new SocialError(400,"INVALID_INPUT");
  const r=await fetch("/api/social",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(9500)});
  if(r.status===401){expire();throw new SocialError(401,"AUTH_REQUIRED");}
  const v:unknown=await r.json();
  if(r.status===409&&v&&typeof v==="object"&&"code" in v&&v.code==="SESSION_CHANGED"){expire();throw new SocialError(409,"SESSION_CHANGED");}
  if(!r.ok)throw new SocialError(r.status,"UNAVAILABLE");
  if(!isSocialReceipt(v,body))throw new SocialError(502,"CONTRACT");
  if(invalid.current||context.current!==v.context){expire();throw new SocialError(409,"SESSION_CHANGED");}return v;
 },[expire]);
 return {read,mutate,expired};
}
