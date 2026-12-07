"use client";
import {useCallback,useEffect,useRef,useState,type PointerEvent as ReactPointerEvent,type MouseEvent as ReactMouseEvent} from "react";
import Link from "next/link";
import {fetchAttention} from "./notification-preferences";
import {shouldRing} from "../../../packages/platform-contract/notification-preferences.ts";
import {usePathname,useRouter} from "next/navigation";
import {EVENT_LABELS,FILTERS,notificationHref,notificationQueryString,isNotificationInbox,isNotificationReceipt,type Filter,type NotificationInbox,type NotificationItem,type NotificationMutation,type NotificationQuery} from "../../../packages/platform-contract/notifications.ts";
const filterNames:Record<Filter,string>={all:"全部",unread:"未讀",security:"帳號安全",system:"系統／內容協作",support:"服務與支援",hidden:"已隱藏"};
const categoryNames:Record<NotificationItem["category"],string>={security:"帳號安全",system:"內容協作",support:"服務與支援"};
const targetDescriptions:Record<NotificationItem["target"]["kind"],string>={devices:"查看目前有效的登入工作階段。",news:"查看最新消息的處理紀錄。",events:"查看活動的處理紀錄。",knowledge:"查看使用說明與常見問題的處理紀錄。","support-case":"查看自己的支援案件與公開回覆。","support-queue":"前往承辦案件查看會員補充與處理紀錄。"};
const actionNames={read:"標為已讀",unread:"標為未讀",hide:"隱藏",restore:"復原"};
const dateFmt=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"});
const timeFmt=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
class InboxError extends Error{status:number;constructor(status:number){super("notification unavailable");this.status=status;}}
async function getInbox(q:NotificationQuery,signal?:AbortSignal){
 const r=await fetch("/api/notifications?"+notificationQueryString(q),{cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(9500)]):AbortSignal.timeout(9500)});
 if(!r.ok)throw new InboxError(r.status);
 const v:unknown=await r.json();if(!isNotificationInbox(v,q))throw new InboxError(502);return v;
}
function changed(){window.dispatchEvent(new Event("pinu-notifications-change"));try{const b=new BroadcastChannel("pinu-notifications");b.postMessage("refresh");b.close();}catch{}}
function subscribe(fn:()=>void){window.addEventListener("pinu-notifications-change",fn);let bc:BroadcastChannel|null=null;try{bc=new BroadcastChannel("pinu-notifications");bc.onmessage=e=>{if(e.data==="refresh")fn();};}catch{}return()=>{window.removeEventListener("pinu-notifications-change",fn);bc?.close();};}
function Icon({kind}:{kind:"bell"|"check"|"hide"}){return <span aria-hidden="true" className={"notice-icon notice-icon-"+kind}/>;}
function NoticeRow({item,busy,act,open}:{item:NotificationItem;busy:boolean;act:(m:NotificationMutation)=>Promise<boolean>;open:(e:ReactMouseEvent<HTMLAnchorElement>,item:NotificationItem)=>void}){
 const start=useRef<{x:number;y:number;id:number}|null>(null);
 function down(e:ReactPointerEvent<HTMLElement>){if(e.pointerType!=="touch"||busy||item.hidden||(e.target as HTMLElement).closest("button,a"))return;start.current={x:e.clientX,y:e.clientY,id:e.pointerId};}
 function up(e:ReactPointerEvent<HTMLElement>){const v=start.current;start.current=null;if(!v||v.id!==e.pointerId||busy)return;const dx=e.clientX-v.x,dy=e.clientY-v.y;if(Math.abs(dx)<76||Math.abs(dx)<Math.abs(dy)*1.6)return;if(dx>0&&!item.read)void act({action:"read",ids:[item.id]});else if(dx<0&&item.category!=="security"&&confirm("隱藏這則非必要通知？可在已隱藏清單復原。"))void act({action:"hide",ids:[item.id]});}
 const readAction=item.read?"unread":"read";
 return <article className="notice-row" data-unread={!item.read} onPointerDown={down} onPointerUp={up} onPointerCancel={()=>{start.current=null;}}>
 <span className="notice-row-symbol"><Icon kind="bell"/></span><div className="notice-row-text"><div className="notice-meta"><span>{categoryNames[item.category]}</span><time dateTime={item.occurredAt}>{timeFmt.format(new Date(item.occurredAt))}</time>{!item.read&&!item.hidden&&<span className="notice-unread-label"><i aria-hidden="true"/>未讀</span>}</div>
 <Link href={notificationHref(item)} onClick={e=>open(e,item)}>{EVENT_LABELS[item.event]}</Link><p>{targetDescriptions[item.target.kind]}</p></div>
 <div className="notice-row-actions">{item.hidden?<button className="auth-secondary" disabled={busy} onClick={()=>void act({action:"restore",ids:[item.id]})}>復原</button>:<><button className="notice-text-action" disabled={busy} aria-label={actionNames[readAction]+"："+EVENT_LABELS[item.event]} onClick={()=>void act({action:readAction,ids:[item.id]})}>{item.read?"標未讀":"已讀"}</button>{item.category!=="security"&&<button className="icon-action notice-hide" title="隱藏通知" aria-label={"隱藏："+EVENT_LABELS[item.event]} disabled={busy} onClick={()=>{if(confirm("隱藏這則通知？可在已隱藏清單復原。"))void act({action:"hide",ids:[item.id]});}}><Icon kind="hide"/></button>}</>}</div>
 </article>;
}
function NotificationPanel({compact=false,guest=false,initialQuery}:{compact?:boolean;guest?:boolean;initialQuery?:NotificationQuery}){
 const [filter,setFilter]=useState<Filter>(initialQuery?.filter??"all"),[cursor,setCursor]=useState<string|null>(initialQuery?.cursor??null),[data,setData]=useState<NotificationInbox|null>(null),[state,setState]=useState<"loading"|"ready"|"auth"|"error">(guest?"auth":"loading"),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const request=useRef<AbortController|null>(null),seq=useRef(0),mounted=useRef(false),pending=useRef(false);
 const router=useRouter(),limit=compact?6:20;
 useEffect(()=>{if(!compact&&initialQuery){setFilter(initialQuery.filter);setCursor(initialQuery.cursor);}},[compact,initialQuery?.filter,initialQuery?.cursor]);
 const reload=useCallback(async(quiet=false)=>{
  if(guest){setData(null);setState("auth");return;}
  const n=++seq.current;request.current?.abort();const c=new AbortController();request.current=c;
  if(!quiet){setData(null);setState("loading");}
  try{const v=await getInbox({filter,limit,cursor},c.signal);if(mounted.current&&n===seq.current&&!c.signal.aborted){setData(v);setState("ready");}}
  catch(e){if(mounted.current&&n===seq.current&&!c.signal.aborted){setData(null);setState(e instanceof InboxError&&e.status===401?"auth":"error");}}
 },[filter,limit,cursor,guest]);
 useEffect(()=>{mounted.current=true;void reload();return()=>{mounted.current=false;++seq.current;request.current?.abort();};},[reload]);
 useEffect(()=>subscribe(()=>{if(!pending.current)void reload(true);}),[reload]);
 const displayed=data&&data.query.filter===filter&&data.query.cursor===cursor&&data.query.limit===limit?data:null;
 async function act(m:NotificationMutation){
  if(pending.current||state!=="ready"||!displayed)return false;
  pending.current=true;setBusy(true);setMessage("");++seq.current;request.current?.abort();
  try{const r=await fetch("/api/notifications",{method:"POST",headers:{"content-type":"application/json"},cache:"no-store",body:JSON.stringify(m),signal:AbortSignal.timeout(9500)});
   if(!r.ok)throw new InboxError(r.status);
   const v:unknown=await r.json();if(!isNotificationReceipt(v)||m.action!=="readAll"&&v.changed>m.ids.length)throw new InboxError(502);
   if(mounted.current){setMessage("已確認 "+v.changed+" 筆通知狀態變更。");await reload(true);}changed();return true;
  }catch(e){if(mounted.current){setMessage(e instanceof InboxError&&e.status===409?"通知已更新，請重新核對後操作。":"未能確認狀態變更，已重新查詢。");await reload(true);}changed();return false;}
  finally{pending.current=false;if(mounted.current)setBusy(false);}
 }
 function open(e:ReactMouseEvent<HTMLAnchorElement>,item:NotificationItem){
  if(item.read||item.hidden||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
  e.preventDefault();if(busy)return;void act({action:"read",ids:[item.id]}).then(ok=>{if(ok)router.push(notificationHref(item));});
 }
 function navigateQuery(f:Filter,c:string|null){
  if(busy)return;setFilter(f);setCursor(c);setMessage("");
  if(!compact){const p=new URLSearchParams();if(f!=="all")p.set("filter",f);if(c)p.set("cursor",c);const suffix=p.toString();router.replace("/notifications"+(suffix?"?"+suffix:""),{scroll:false});}
 }
 function changeFilter(f:Filter){if(filter!==f)navigateQuery(f,null);}
 const today=dateFmt.format(new Date());let previous="";
 return <section className={"notice-panel"+(compact?" notice-compact":"")} aria-label={compact?"近期通知":"通知清單"}>
 <div className="notice-toolbar"><p role="status">{displayed?displayed.unread+" 則未讀":state==="loading"?"查詢通知中…":""}</p><div className="notice-toolbar-actions"><Link href="/preferences/notifications">通知偏好</Link>{displayed&&displayed.unread>0&&displayed.latest&&<button className="auth-secondary" disabled={busy} onClick={()=>{const through=displayed.latest;if(through&&confirm("將本次已取得的通知全部標為已讀？之後新到的通知不受影響。"))void act({action:"readAll",through});}}><Icon kind="check"/>全部標已讀</button>}<button className="auth-secondary" disabled={busy||state==="loading"} onClick={()=>void reload()}>重新整理</button></div></div>
 {!guest&&<nav className="notice-tabs" aria-label="通知分類">{FILTERS.map(f=><button key={f} type="button" aria-pressed={filter===f} disabled={busy} onClick={()=>changeFilter(f)}>{filterNames[f]}</button>)}</nav>}
 {state==="auth"?<div className="notice-empty"><h3>登入後查看通知</h3><p>通知僅提供給本人，未登入不會顯示任何帳號事件。</p><Link href="/login?next=/notifications">前往登入</Link></div>:state==="error"?<div className="notice-empty" role="status"><h3>目前無法取得通知</h3><p>未取得有效通知時，不會顯示零未讀或修改已讀狀態。</p></div>:state==="loading"||!displayed?<div className="notice-skeleton" role="status" aria-label="讀取通知"><span/><span/><span/></div>:displayed.items.length===0?<div className="notice-empty"><h3>{cursor?"此頁沒有通知":filter==="unread"?"目前沒有未讀通知":"目前沒有符合條件的通知"}</h3><p>以帳號的實際通知記錄為準。</p>{cursor&&<button className="auth-secondary" onClick={()=>navigateQuery(filter,null)}>回第一頁</button>}</div>:<div className="notice-list">{displayed.items.map(item=>{const day=dateFmt.format(new Date(item.occurredAt)),first=day!==previous;previous=day;return <div key={item.id}>{first&&<h3 className="notice-date">{day===today?"今天":day}</h3>}<NoticeRow item={item} busy={busy} act={act} open={open}/></div>;})}</div>}
 <p role="status" className="notice-message">{message}</p>
 {!compact&&displayed&&<nav className="notice-toolbar-actions" aria-label="通知分頁">{cursor&&<button className="auth-secondary" disabled={busy} onClick={()=>navigateQuery(filter,null)}>回第一頁</button>}{displayed.nextCursor&&<button className="auth-secondary" disabled={busy} onClick={()=>navigateQuery(filter,displayed.nextCursor)}>下一頁</button>}</nav>}
 {compact?<Link className="notice-center-link" href="/notifications">開啟完整通知中心</Link>:<p className="auth-note">通知依帳號權限顯示。服務案件的對外回覆與進度更新會列在「服務與支援」，案件內容請進入詳情查看。</p>}
 </section>;
}
export function NotificationCenter({initialQuery}:{initialQuery?:NotificationQuery}){return <NotificationPanel initialQuery={initialQuery}/>;}
export function NotificationLauncher({hasSession}:{hasSession:boolean}){
 const dialog=useRef<HTMLDialogElement>(null),button=useRef<HTMLButtonElement>(null);
 const [open,setOpen]=useState(false),[count,setCount]=useState<number|null>(null),[ring,setRing]=useState(false);
 const pathname=usePathname(),last=useRef<string|null>(null);
 useEffect(()=>{if(dialog.current?.open)dialog.current.close();setOpen(false);},[pathname,hasSession]);
 useEffect(()=>{
  setCount(null);last.current=null;setRing(false);if(!hasSession)return;
  let live=true,controller:AbortController|null=null,timer:ReturnType<typeof setTimeout>|null=null;
  async function poll(){if(document.visibilityState!=="visible"){controller?.abort();setCount(null);return;}controller?.abort();const c=new AbortController();controller=c;
   try{const [v,p]=await Promise.all([getInbox({filter:"all",limit:1,cursor:null},c.signal),fetchAttention(c.signal).catch(()=>null)]);if(!live||c.signal.aborted)return;
    setCount(v.unread);if(shouldRing(last.current,v,p?.preferences??null,Date.now())){setRing(true);if(timer)clearTimeout(timer);timer=setTimeout(()=>setRing(false),420);}last.current=v.latest;
   }catch{if(live&&!c.signal.aborted){setCount(null);last.current=null;}}}
  void poll();const id=setInterval(()=>void poll(),45000);const refresh=()=>void poll();document.addEventListener("visibilitychange",refresh);window.addEventListener("focus",refresh);const unsubscribe=subscribe(refresh);
  return()=>{live=false;controller?.abort();clearInterval(id);if(timer)clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("focus",refresh);unsubscribe();};
 },[hasSession,pathname]);
 return <><button ref={button} type="button" className="icon-action notification-trigger" aria-label={count===null?"開啟通知":"開啟通知，"+count+" 則未讀"} aria-haspopup="dialog" aria-expanded={open} onClick={()=>{dialog.current?.showModal();setOpen(true);}}><span className={ring?"notification-bell ringing":"notification-bell"}><Icon kind="bell"/></span>{count!==null&&count>0&&<span className="notice-badge" aria-hidden="true">{count>99?"99+":count}</span>}</button><dialog ref={dialog} className="notification-dialog" aria-labelledby="notification-title" onClose={()=>{setOpen(false);button.current?.focus();}} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close();}}><div className="notification-dialog-inner"><div className="notification-dialog-head"><h2 id="notification-title">通知中心</h2><button type="button" className="notice-text-action" onClick={()=>dialog.current?.close()}>收合通知</button></div>{open&&<NotificationPanel compact guest={!hasSession}/>}</div></dialog></>;
}
