"use client";
import {useEffect,useLayoutEffect,useRef,useState,useCallback} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {isHandle} from "../../../packages/platform-contract/member.ts";
import {isMessageText,isInboxSearch,type Inbox,type Thread} from "../../../packages/platform-contract/communication.ts";
import {useCommunication,communicationMessage} from "./communication-client";
type PendingMessage={id:string;clientId:string;text:string};
type ConversationDraft={text:string;retry:PendingMessage|null};
const stateLabel={pending:"等待邀請決定",active:"可聯絡",declined:"邀請已拒絕",closed:"對話已關閉"};
const time=(s:string)=>new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(s));
export function MessagesWorkspace({initialId,requests=false}:{initialId:string|null;requests?:boolean}){
 const {read,mutate,expired}=useCommunication();
 const [filter,setFilter]=useState<"all"|"requests"|"unread">(requests?"requests":"all"),[cursor,setCursor]=useState<string|null>(null),[inbox,setInbox]=useState<Inbox|null>(null),[listError,setListError]=useState(""),[selected,setSelected]=useState<string|null>(initialId),[thread,setThread]=useState<Thread|null>(null),[threadError,setThreadError]=useState(""),[handle,setHandle]=useState(""),[draft,setDraft]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[retry,setRetry]=useState<PendingMessage|null>(null);
 const [searchDraft,setSearchDraft]=useState(""),[searchTerm,setSearchTerm]=useState(""),[searchError,setSearchError]=useState("");
 const savedDrafts=useRef(new Map<string,ConversationDraft>()),historyElement=useRef<HTMLDivElement|null>(null),prependPosition=useRef<{id:string;height:number;top:number}|null>(null);
 const router=useRouter(),listSeq=useRef(0),threadSeq=useRef(0),working=useRef(false),history=useRef(false),draftRef=useRef(""),retryRef=useRef(retry);draftRef.current=draft;retryRef.current=retry;
 const listLoad=useCallback(async(signal?:AbortSignal)=>{const n=++listSeq.current;try{const v=await read({view:"inbox",filter,limit:20,cursor,...(searchTerm?{q:searchTerm}:{})},signal);if(n===listSeq.current&&!signal?.aborted){setInbox(v.data as Inbox);setListError("");}}catch(e){if(n===listSeq.current&&!signal?.aborted){setInbox(null);setListError(communicationMessage(e));}}},[read,filter,cursor,searchTerm]);
 const threadLoad=useCallback(async(signal?:AbortSignal)=>{if(!selected)return;const n=++threadSeq.current;try{const r=await read({view:"thread",id:selected,limit:20,before:null},signal);if(n===threadSeq.current&&!signal?.aborted){const t=r.data as Thread;setThread(t);setThreadError("");}}catch(e){if(n===threadSeq.current&&!signal?.aborted){setThread(null);setThreadError(communicationMessage(e));}}},[read,selected]);
 useEffect(()=>{const c=new AbortController();setInbox(null);void listLoad(c.signal);return()=>{c.abort();++listSeq.current;};},[listLoad]);
 useEffect(()=>{const c=new AbortController();setThread(null);setThreadError("");history.current=false;prependPosition.current=null;void threadLoad(c.signal);return()=>{c.abort();++threadSeq.current;};},[threadLoad]);
 useEffect(()=>{const c=new AbortController();const poll=()=>{if(document.visibilityState==="visible"&&!working.current){if(cursor===null)void listLoad(c.signal);if(!history.current)void threadLoad(c.signal);}};const timer=setInterval(poll,12000);document.addEventListener("visibilitychange",poll);return()=>{clearInterval(timer);document.removeEventListener("visibilitychange",poll);c.abort();};},[listLoad,threadLoad,cursor]);
 useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(draftRef.current||retryRef.current||savedDrafts.current.size){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",fn);return()=>window.removeEventListener("beforeunload",fn);},[]);
 useEffect(()=>{if(expired){savedDrafts.current.clear();draftRef.current="";retryRef.current=null;prependPosition.current=null;setInbox(null);setThread(null);setDraft("");setRetry(null);setSearchDraft("");setSearchTerm("");setSearchError("");setHandle("");}},[expired]);
 useLayoutEffect(()=>{
  const position=prependPosition.current,element=historyElement.current;
  if(position&&element&&thread?.conversation.id===position.id&&selected===position.id){
   element.scrollTop=position.top+element.scrollHeight-position.height;
   prependPosition.current=null;
  }
 },[thread,selected]);
 useEffect(()=>()=>{savedDrafts.current.clear();prependPosition.current=null;},[]);
 function rememberComposer(){
  if(!selected)return;
  if(draft||retry)savedDrafts.current.set(selected,{text:draft,retry});
  else savedDrafts.current.delete(selected);
 }
 function switchConversation(id:string|null){
  if(id===selected)return;
  rememberComposer();
  const saved=id?savedDrafts.current.get(id):undefined;
  if(id)savedDrafts.current.delete(id);
  setDraft(saved?.text??"");setRetry(saved?.retry??null);
  setMessage("");setSelected(id);
  router.replace(id?"/messages?id="+encodeURIComponent(id):"/messages",{scroll:false});
 }
 function draftStatus(id:string){
  const saved=id===selected?{text:draft,retry}:savedDrafts.current.get(id);
  return saved?.retry?"待確認訊息":saved?.text?"草稿":null;
 }
 function searchInbox(e:React.FormEvent){e.preventDefault();if(working.current)return;const q=searchDraft.trim().toLowerCase();if(q&&!isInboxSearch(q)){setSearchError("請使用 1–32 個英文字母、數字或連字號。");return;}setSearchError("");setSearchDraft(q);setCursor(null);setSearchTerm(q);}
 function clearInboxSearch(){setSearchDraft("");setSearchTerm("");setSearchError("");setCursor(null);}
 function begin(){if(working.current)return false;working.current=true;setBusy(true);setMessage("");return true;}function end(){working.current=false;setBusy(false);}
 function choose(id:string|null){if(working.current)return;switchConversation(id);}
 async function start(e:React.FormEvent){e.preventDefault();const h=handle.trim().toLowerCase();if(!isHandle(h)){setMessage("請輸入完整會員識別名稱。");return;}if(!begin())return;try{const r=await mutate({action:"start",handle:h});if(r.conversationId){switchConversation(r.conversationId);setHandle("");await listLoad();}}catch(e){setMessage(communicationMessage(e));}finally{end();}}
 async function decide(accept:boolean){if(!selected||!begin())return;try{await mutate({action:"decide",id:selected,accept});await Promise.all([listLoad(),threadLoad()]);setMessage(accept?"已接受邀請，可開始對話。":"已拒絕邀請。");}catch(e){setMessage(communicationMessage(e));}finally{end();}}
 async function send(e:React.FormEvent){e.preventDefault();if(!thread?.conversation.canSend||thread.conversation.id!==selected||!selected)return;const text=draft.trim();if(!retry&&!isMessageText(text)){setMessage("請輸入有效訊息（1–2000 字）。");return;}if(!begin())return;const next=retry??{id:selected,clientId:crypto.randomUUID(),text};if(next.id!==selected){end();setMessage("訊息所屬對話已改變，請重新取得。");return;}setRetry(next);
 try{const r=await mutate({action:"send",...next});if(!r.messageSeq)throw Error();savedDrafts.current.delete(next.id);setDraft("");setRetry(null);history.current=false;await Promise.all([threadLoad(),listLoad()]);setMessage("已確認伺服器保存訊息。");}catch(e){setMessage(communicationMessage(e)+" 已保留原訊息與識別碼，重試不會重複送出。");}finally{end();}}
 async function readThrough(){const t=thread;if(!selected||!t||t.conversation.id!==selected||!t.items.length||!begin())return;try{await mutate({action:"read",id:selected,through:t.items[t.items.length-1].seq});history.current=false;await Promise.all([threadLoad(),listLoad()]);setMessage("已更新本人已讀進度。");}catch(e){setMessage(communicationMessage(e));}finally{end();}}
 async function earlier(){const t=thread;if(!selected||!t?.nextBefore||t.conversation.id!==selected||!begin())return;++threadSeq.current;try{const v=await read({view:"thread",id:selected,limit:20,before:t.nextBefore});const p=v.data as Thread;const element=historyElement.current;if(element)prependPosition.current={id:selected,height:element.scrollHeight,top:element.scrollTop};history.current=true;setThread({...p,items:[...p.items,...t.items]});}catch(e){setMessage(communicationMessage(e));}finally{end();}}
 async function block(){if(!thread||!confirm("封鎖將結束往後聯絡，保留既有私人歷史。確認？")||!begin())return;try{await mutate({action:"relationship",handle:thread.conversation.peer,operation:"block"});await Promise.all([threadLoad(),listLoad()]);setMessage("已確認封鎖。");}catch(e){setMessage(communicationMessage(e));}finally{end();}}
 if(expired)return <section className="auth-card"><h2>登入狀態已變更</h2><p>已清除原帳號的本頁通訊資料，請重新整理。</p><button className="auth-primary" onClick={()=>location.reload()}>重新整理</button></section>;
 const t=thread?.conversation.id===selected?thread:null;
 return <div className="message-workspace" data-selected={!!selected}><aside className="message-sidebar"><div className="message-sidebar-title"><h2>私人訊息</h2><Link href="/preferences/messages">聯絡隱私</Link></div><form className="message-start" onSubmit={start}><label>新增對話<input aria-label="完整會員識別名稱" maxLength={32} autoComplete="off" value={handle} onChange={e=>setHandle(e.target.value)} placeholder="輸入完整識別名稱"/></label><button className="auth-primary" disabled={busy||!inbox}>開啟</button></form>
 <form className="message-inbox-search" role="search" aria-label="搜尋對話清單" onSubmit={searchInbox}><label htmlFor="inbox-search">搜尋對話清單</label><div className="message-inbox-search-controls"><input id="inbox-search" type="search" autoComplete="off" spellCheck={false} maxLength={32} value={searchDraft} onChange={e=>{setSearchDraft(e.target.value);setSearchError("");}} placeholder="對方會員識別名稱" aria-describedby="inbox-search-hint" aria-invalid={!!searchError}/><button className="auth-secondary" disabled={busy} type="submit"><span className="message-search-icon" aria-hidden="true"/>搜尋</button>{(searchDraft||searchTerm)&&<button className="auth-secondary" disabled={busy} type="button" onClick={clearInboxSearch}>清除</button>}</div><small id="inbox-search-hint">只搜尋自己的對話清單，不搜尋其他會員或訊息內容。</small>{searchError&&<p role="alert">{searchError}</p>}{searchTerm&&<p role="status">篩選：{searchTerm}</p>}</form>
 <nav className="notice-tabs" aria-label="對話分類">{(["all","requests","unread"] as const).map(f=><button key={f} aria-pressed={filter===f} disabled={busy} onClick={()=>{setFilter(f);setCursor(null);}}>{f==="all"?"全部":f==="requests"?"訊息邀請":"未讀"}</button>)}</nav>
 {listError?<p role="status">{listError}</p>:!inbox?<p role="status">查詢對話中…</p>:!inbox.items.length?<p>{searchTerm?"沒有符合搜尋條件的對話。":"目前沒有符合條件的對話。"}</p>:<div className="conversation-list">{inbox.items.map(c=><button type="button" className="conversation-row" aria-current={selected===c.id?"page":undefined} disabled={busy} key={c.id} onClick={()=>choose(c.id)}><strong>@{c.peer}</strong><small>{stateLabel[c.state]}</small>{draftStatus(c.id)&&<span className="conversation-draft">{draftStatus(c.id)}</span>}<time dateTime={c.updatedAt}>{time(c.updatedAt)}</time>{c.unread>0&&<span className="conversation-unread">{c.unread} 未讀</span>}</button>)}</div>}
 <div className="member-actions"><Link href="/community/mine">我的社群</Link><Link href="/messages/requests">邀請清單</Link><button className="auth-secondary" disabled={busy} onClick={()=>void listLoad()}>重新取得</button>{cursor&&<button className="auth-secondary" disabled={busy} onClick={()=>setCursor(null)}>第一頁</button>}{inbox?.nextCursor&&<button className="auth-secondary" disabled={busy} onClick={()=>setCursor(inbox.nextCursor)}>下一頁</button>}</div><p className="auth-note">此版為本人文字對話與邀請，尚未接線群組、附件或正式即時事件。</p></aside>
 <section className="message-thread" aria-label="對話詳細"><div className="message-thread-top"><button className="auth-secondary message-back" onClick={()=>choose(null)}>返回對話</button><h2>{t?"@"+t.conversation.peer:"對話"}</h2>{t&&<span>{stateLabel[t.conversation.state]}</span>}</div>
 {!selected?<p>選擇一個對話，或以會員識別名稱建立聯絡。</p>:threadError?<section className="auth-card"><p role="status">{threadError}</p><button className="auth-secondary" disabled={busy} onClick={()=>void threadLoad()}>重新取得</button></section>:!t?<p role="status">取得對話中…</p>:<>
 {t.conversation.state==="pending"&&<section className="auth-card"><h3>訊息邀請</h3><p>{t.conversation.direction==="incoming"?"接受前不會收到對方的文字訊息。":"等待對方接受邀請，尚不能傳送訊息。"}</p>{t.conversation.direction==="incoming"&&<div className="member-actions"><button className="auth-primary" disabled={busy} onClick={()=>void decide(true)}>接受邀請</button><button className="auth-secondary" disabled={busy} onClick={()=>void decide(false)}>拒絕邀請</button></div>}</section>}
 <div className="member-actions">{t.nextBefore&&<button className="auth-secondary" disabled={busy} onClick={()=>void earlier()}>載入較早訊息</button>}<button className="auth-secondary" disabled={busy} onClick={()=>{history.current=false;void threadLoad();}}>取得最新訊息</button>{t.items.length>0&&t.conversation.unread>0&&<button className="auth-secondary" disabled={busy} onClick={()=>void readThrough()}>標記此頁以前已讀</button>}{!t.conversation.blockedBySelf&&<button className="auth-secondary" disabled={busy} onClick={()=>void block()}>封鎖聯絡</button>}{t.conversation.blockedBySelf&&<Link href="/member/blocked">管理封鎖名單</Link>}</div>
 <div ref={historyElement} className="message-history" aria-label="訊息紀錄">{t.items.length?t.items.map(m=><article key={m.seq} data-message-seq={m.seq} className={"message-bubble"+(m.own?" own":"")}><p>{m.text}</p><div className="message-meta"><time dateTime={m.sentAt}>{time(m.sentAt)}</time>{m.own&&<span>{m.status==="read"?"對方已讀":"已送出（伺服器保存）"}</span>}</div></article>):<p>尚無文字訊息。</p>}</div>
 {t.conversation.canSend?<form className="message-composer" onSubmit={send}><label>訊息<textarea aria-describedby="message-draft-notice" aria-label="訊息內容" maxLength={2000} rows={3} value={retry?.text??draft} readOnly={!!retry||busy} onChange={e=>setDraft(e.target.value)}/></label><p id="message-draft-notice" className="message-draft-notice">切換對話會保留本頁草稿及待確認訊息；離開或重新整理此頁、登入身分改變時即清除。</p><div className="member-actions"><small>{(retry?.text??draft).length} / 2000</small><button className="auth-primary" disabled={busy||(!retry&&!isMessageText(draft.trim()))}>{busy?"處理中…":retry?"重試同一訊息":"傳送"}</button>{retry&&<button type="button" className="auth-secondary" disabled={busy} onClick={()=>{if(confirm("未確認訊息可能已被伺服器保存。先核對對話再放棄本次重試？")){if(selected)savedDrafts.current.delete(selected);setRetry(null);setDraft("");history.current=false;void threadLoad();}}}>放棄重試</button>}</div></form>:<p className="auth-note">目前不能傳送新訊息；既有紀錄仍依成員權限查看。</p>}</>}
 </section><p role="status" className="message-feedback message-global-feedback">{message}</p></div>;
}
