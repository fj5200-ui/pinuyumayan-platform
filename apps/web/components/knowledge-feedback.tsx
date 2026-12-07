"use client";
import {useCallback,useEffect,useState} from "react";
import Link from "next/link";
import {isKnowledgeFeedback,isKnowledgeFeedbackReceipt,type KnowledgeFeedback} from "../../../packages/platform-contract/knowledge.ts";

export function KnowledgeFeedbackControl({id,revision,slug,hasSession}:{id:string;revision:number;slug:string;hasSession:boolean}){
 const [saved,setSaved]=useState<KnowledgeFeedback|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[loggedIn,setLoggedIn]=useState(hasSession),[needsReload,setNeedsReload]=useState(false);
 const load=useCallback(async(signal?:AbortSignal)=>{
  setBusy(true);setMessage("");setNeedsReload(false);
  try{const r=await fetch("/api/knowledge/feedback?"+new URLSearchParams({id,revision:String(revision)}),{cache:"no-store",signal});if(r.status===401){setLoggedIn(false);setSaved(null);return;}if(r.status===409){setSaved(null);setMessage("文章已更新或下架，請重新載入文章後再回饋。");return;}const v=await r.json();if(!r.ok||!isKnowledgeFeedback(v)||v.id!==id||v.revision!==revision)throw Error();setSaved(v);setNeedsReload(false);}catch(e){if(signal?.aborted)return;setSaved(null);setMessage("暫時無法取得回饋狀態，請重試。");setNeedsReload(true);}finally{if(!signal?.aborted)setBusy(false);}
 },[id,revision]);
 useEffect(()=>{if(!hasSession)return;const abort=new AbortController();void load(abort.signal);return()=>abort.abort();},[hasSession,load]);
 async function save(helpful:boolean|null){
  if(!saved||busy)return;const body={context:saved.context,id,revision,expectedVersion:saved.version,helpful};setBusy(true);setMessage("");
  try{const r=await fetch("/api/knowledge/feedback",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),cache:"no-store"});const v=await r.json();if(r.status===401||v?.code==="SESSION_CHANGED"){setSaved(null);setNeedsReload(true);setMessage("登入身分已變更，請重新取得目前帳號的回饋狀態。");return;}if(r.status===409){setSaved(null);setNeedsReload(true);setMessage("文章或回饋狀態已變更，請重新取得狀態後再操作。");return;}if(!r.ok||!isKnowledgeFeedbackReceipt(v,body))throw Error();setSaved(v);setMessage(v.helpful===null?"已撤回這個版本的回饋。":"已記錄你對這個版本的回饋，謝謝。");}catch{setMessage("未能確認是否儲存，請重新取得狀態後再操作。");setNeedsReload(true);setSaved(null);}finally{setBusy(false);}
 }
 return <section className="knowledge-feedback" aria-labelledby="knowledge-feedback-title" aria-busy={busy}><h2 id="knowledge-feedback-title">這篇說明對你有幫助嗎？</h2>{!loggedIn?<p><Link href={"/login?next="+encodeURIComponent("/support/help/"+slug)}>登入後提供回饋</Link>，協助我們改善說明。</p>:<>{saved&&<div className="knowledge-feedback-actions"><button className="auth-secondary" disabled={busy} aria-pressed={saved.helpful===true} onClick={()=>void save(true)}>有幫助</button><button className="auth-secondary" disabled={busy} aria-pressed={saved.helpful===false} onClick={()=>void save(false)}>沒有幫助</button>{saved.helpful!==null&&<button className="auth-secondary" disabled={busy} onClick={()=>void save(null)}>撤回回饋</button>}</div>}{busy&&!saved&&<p role="status">正在讀取回饋狀態…</p>}{needsReload&&<button className="auth-secondary" disabled={busy} onClick={()=>void load()}>重新取得回饋狀態</button>}</>}{message&&<p role="status">{message}</p>}<p><Link href="/support/contact">仍需要協助？提出問題回報</Link></p></section>;
}
