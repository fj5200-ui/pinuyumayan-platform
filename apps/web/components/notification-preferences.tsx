"use client";
import {useEffect,useState,useRef} from "react";
import Link from "next/link";
import {isAttentionSnapshot,isAttentionPreferences,quietAt,type AttentionSnapshot,type AttentionPreferences} from "../../../packages/platform-contract/notification-preferences.ts";
export async function fetchAttention(signal?:AbortSignal){const r=await fetch("/api/notifications/preferences",{cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8000)]):AbortSignal.timeout(8000)});if(!r.ok)throw Error(String(r.status));const v:unknown=await r.json();if(!isAttentionSnapshot(v))throw Error("contract");return v;}
function broadcast(){window.dispatchEvent(new Event("pinu-notifications-change"));try{const bc=new BroadcastChannel("pinu-notifications");bc.postMessage("refresh");bc.close();}catch{}}
export function NotificationPreferences(){
 const [saved,setSaved]=useState<AttentionSnapshot|null>(null),[draft,setDraft]=useState<AttentionPreferences|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[failed,setFailed]=useState(false),[conflict,setConflict]=useState(false);
 const seq=useRef(0),request=useRef<AbortController|null>(null),dirtyRef=useRef(false);
 const dirty=!!saved&&!!draft&&JSON.stringify(saved.preferences)!==JSON.stringify(draft);dirtyRef.current=dirty;
 async function load(){const n=++seq.current;request.current?.abort();const c=new AbortController();request.current=c;setLoading(true);setMessage("");setFailed(false);setConflict(false);
 try{const v=await fetchAttention(c.signal);if(n!==seq.current||c.signal.aborted)return;setSaved(v);setDraft(v.preferences);}
 catch{if(n===seq.current&&!c.signal.aborted){setSaved(null);setDraft(null);setMessage("無法取得伺服器偏好，未使用本機假設定。");setFailed(true);}}
 finally{if(n===seq.current&&!c.signal.aborted)setLoading(false);}}
 useEffect(()=>{void load();const before=(e:BeforeUnloadEvent)=>{if(dirtyRef.current){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",before);return()=>{++seq.current;request.current?.abort();window.removeEventListener("beforeunload",before);};},[]);
 function patch(p:Partial<AttentionPreferences>){setDraft(v=>v?{...v,...p}:v);setMessage("");setFailed(false);}
 async function save(e:React.FormEvent){e.preventDefault();if(!saved||!draft||busy||conflict)return;if(!isAttentionPreferences(draft)){setFailed(true);setMessage("請填寫有效且不同的開始與結束時間；關閉勿擾可清除兩個時間。");return;}
 setBusy(true);setFailed(false);setMessage("");
 try{const r=await fetch("/api/notifications/preferences",{method:"POST",headers:{"content-type":"application/json"},cache:"no-store",body:JSON.stringify({expectedVersion:saved.version,preferences:draft}),signal:AbortSignal.timeout(9500)});
 if(r.status===409){setConflict(true);setFailed(true);setMessage("其他裝置已更新偏好，請重新載入核對，避免覆寫。");return;}
 if(!r.ok)throw Error();const v:unknown=await r.json();if(!isAttentionSnapshot(v)||v.version!==saved.version+1)throw Error();
 setSaved(v);setDraft(v.preferences);dirtyRef.current=false;setMessage("已儲存通知偏好，版本 "+v.version+"。");broadcast();
 }catch{setFailed(true);setMessage("未能確認儲存結果，請重新載入核對。");}finally{setBusy(false);}}
 if(loading)return <p role="status">正在取得通知偏好…</p>;
 if(!saved||!draft)return <section className="auth-card"><h2>通知偏好暫時無法取得</h2><p role="alert">{message}</p><button className="auth-primary" onClick={()=>void load()}>重新取得</button><Link href="/notifications">返回通知中心</Link></section>;
 return <form className="member-form" onSubmit={save}><p>通知設定儲存於 Z1，其他登入裝置讀取相同版本。必要安全通知、站內清冊與未讀計數不受提醒動效設定影響。</p>
 <fieldset className="member-section" disabled={busy}><legend>站內提醒</legend><label className="member-check"><input type="checkbox" role="switch" checked={draft.editorialAttention} onChange={e=>patch({editorialAttention:e.target.checked})}/>內容協作通知的鈴鐺提醒動效</label><label className="member-check"><input type="checkbox" role="switch" checked={draft.quietEnabled} onChange={e=>patch({quietEnabled:e.target.checked})}/>一般提醒勿擾模式</label><div className="notice-quiet-time"><label>開始時間（台灣）<input type="time" required={draft.quietEnabled} value={draft.quietStart??""} onChange={e=>patch({quietStart:e.target.value||null})}/></label><label>結束時間（台灣）<input type="time" required={draft.quietEnabled} value={draft.quietEnd??""} onChange={e=>patch({quietEnd:e.target.value||null})}/></label></div><p className="member-help">支援跨午夜時段；勿擾期間僅停止一般提醒動效，通知仍會保留。未設定正式預設時間。</p>{!draft.quietEnabled&&<button type="button" className="auth-secondary" onClick={()=>patch({quietStart:null,quietEnd:null})}>清除勿擾時段</button>}</fieldset>
 <section className="auth-card"><h2>目前已儲存狀態</h2><p>{quietAt(saved.preferences,Date.now())?"目前在一般提醒勿擾時段。":"目前不在一般提醒勿擾時段。"}</p><p>必要安全通知：保留；瀏覽器、Android 推播、Email：尚未完成實際投遞接線，不會要求裝置授權或寄信。</p></section>
 <div className="member-actions"><button type="submit" className="auth-primary" disabled={busy||!dirty||conflict}>{busy?"儲存中…":"儲存變更"}</button><button type="button" className="auth-secondary" disabled={busy} onClick={()=>{if(!dirty||confirm("捨棄未儲存變更並重新取得伺服器設定？"))void load();}}>重新取得</button><Link href="/notifications">返回通知中心</Link></div><p role={failed?"alert":"status"}>{message|| (dirty?"尚有未儲存變更":"")}</p><p className="auth-note">完整通知來源訂閱、外部管道、私人訊息預覽及已讀分享仍需各自真實接線，本版不提供未實作的控制。</p></form>;
}
