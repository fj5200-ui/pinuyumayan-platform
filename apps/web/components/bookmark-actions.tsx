"use client";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {useRouter} from "next/navigation";
import {isBookmarkStatus,isBookmarkReceipt,bookmarkQueryString,type BookmarkTarget,type BookmarkResult,type BookmarkMutation} from "../../../packages/platform-contract/member.ts";
import {SEARCH_TYPES,hitHref} from "../../../packages/platform-contract/search.ts";
function notify(){window.dispatchEvent(new Event("pinu-bookmarks-change"));try{const bc=new BroadcastChannel("pinu-bookmarks");bc.postMessage("changed");bc.close();}catch{}}
function subscribe(fn:()=>void){window.addEventListener("pinu-bookmarks-change",fn);window.addEventListener("focus",fn);let bc:BroadcastChannel|null=null;try{bc=new BroadcastChannel("pinu-bookmarks");bc.onmessage=e=>{if(e.data==="changed")fn();};}catch{}return ()=>{window.removeEventListener("pinu-bookmarks-change",fn);window.removeEventListener("focus",fn);bc?.close();};}
async function change(b:BookmarkMutation){const r=await fetch("/api/member/bookmarks",{method:"POST",cache:"no-store",headers:{"content-type":"application/json"},body:JSON.stringify(b)});if(!r.ok)throw Error(r.status===401||r.status===403?"登入已失效":r.status===404?"內容已不可收藏":"無法確認收藏操作");const v:unknown=await r.json();if(!isBookmarkReceipt(v))throw Error("回應無法確認");return v.changed;}
export function BookmarkButton({target}:{target:BookmarkTarget}){
 const [status,setStatus]=useState<"loading"|"login"|"error"|"ready"|"unavailable">("loading"),[saved,setSaved]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const version=useRef(0),pending=useRef(false),mounted=useRef(true);
 useEffect(()=>{
  mounted.current=true;
  let ctrl:AbortController|null=null;
  async function load(){if(pending.current)return;const seq=++version.current;ctrl?.abort();ctrl=new AbortController();try{const r=await fetch("/api/member/bookmark?"+new URLSearchParams(target),{cache:"no-store",signal:ctrl.signal});if(seq!==version.current)return;if(r.status===401){setStatus("login");setSaved(false);return;}const v:unknown=await r.json();if(!r.ok||!isBookmarkStatus(v))throw Error();if(seq!==version.current)return;setSaved(v.saved);setStatus(v.available||v.saved?"ready":"unavailable");}catch{if(seq===version.current&&!ctrl?.signal.aborted)setStatus("error");}}
  void load();const unsub=subscribe(()=>void load());
  return()=>{mounted.current=false;version.current++;ctrl?.abort();unsub();};
 },[target.kind,target.id]);
 async function toggle(){if(pending.current||status!=="ready")return;pending.current=true;setBusy(true);version.current++;setMessage("");try{await change({action:"set",target,saved:!saved});if(mounted.current){setSaved(!saved);setMessage(saved?"已移除收藏":"已儲存收藏");}}catch(e){if(mounted.current)setMessage(e instanceof Error?e.message:"操作未完成");}finally{pending.current=false;if(mounted.current)setBusy(false);notify();}}
 return <div className="member-bookmark-inline">{status==="login"?<Link href="/login?next=/member/collections">登入後管理收藏</Link>:status==="ready"?<button type="button" className="auth-secondary" aria-pressed={saved} disabled={busy} onClick={()=>void toggle()}>{busy?"處理中…":saved?"取消收藏":"加入收藏"}</button>:<span className="member-help" role="status">{status==="loading"?"確認收藏狀態…":status==="unavailable"?"此內容目前不可收藏":"無法取得收藏狀態"}</span>}{message&&<span role="status">{message}</span>}</div>;
}
const key=(x:BookmarkTarget)=>x.kind+":"+x.id;
export function CollectionList({data}:{data:BookmarkResult}){
 const [selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[removed,setRemoved]=useState<BookmarkTarget[]>([]);
 const router=useRouter();
 useEffect(()=>subscribe(()=>router.refresh()),[router]);
 useEffect(()=>{setSelected(v=>v.filter(k=>data.items.some(x=>key(x)===k)));},[data]);
 async function remove(targets:BookmarkTarget[]){if(busy||!targets.length)return;if(!confirm("移除已選擇的 "+targets.length+" 筆私人收藏？"))return;setBusy(true);setMessage("");setRemoved([]);
 try{const count=await change({action:"remove",targets});setSelected([]);setRemoved(targets.filter(x=>data.items.some(y=>key(x)===key(y)&&y.item!==null)));setMessage("已移除 "+count+" 筆收藏");router.refresh();notify();}catch(e){setMessage(e instanceof Error?e.message:"移除未完成");}finally{setBusy(false);}}
 async function undo(){if(busy||!removed.length)return;setBusy(true);let count=0;for(const target of removed){try{await change({action:"set",target,saved:true});count++;}catch{}}setMessage("已重新收藏 "+count+" 筆；無法重新收藏已撤下的內容。");setRemoved([]);setBusy(false);router.refresh();notify();}
 return <section className="member-collection-list"><div className="member-actions"><p>{data.total} 筆符合條件的私人收藏</p>{data.items.length>0&&<label className="member-check"><input type="checkbox" checked={data.items.every(x=>selected.includes(key(x)))} onChange={e=>setSelected(e.target.checked?data.items.map(key):[])}/>選擇本頁</label>}{selected.length>0&&<button className="auth-secondary" disabled={busy} onClick={()=>void remove(data.items.filter(x=>selected.includes(key(x))).map(({kind,id})=>({kind,id})))}>移除選取的 {selected.length} 筆</button>}</div>
 {data.items.length===0?<p>{data.total?"此頁無資料，請返回第一頁。":"尚無符合條件的收藏。"}</p>:data.items.map(b=><article key={key(b)} className="collection-row"><input type="checkbox" aria-label={"選取收藏 "+(b.item?.title??SEARCH_TYPES[b.kind]+"（已下架）")} checked={selected.includes(key(b))} onChange={e=>setSelected(v=>e.target.checked?[...v,key(b)]:v.filter(x=>x!==key(b)))}/><div><p className="eyebrow">{SEARCH_TYPES[b.kind]}</p><h2>{b.item?<Link href={hitHref(b.item)}>{b.item.title}</Link>:"內容已無法取得"}</h2>{b.item?.excerpt&&<p>{b.item.excerpt}</p>}<small>收藏時間：{new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"medium"}).format(new Date(b.savedAt))}</small></div><button className="auth-secondary" disabled={busy} onClick={()=>void remove([{kind:b.kind,id:b.id}])}>移除</button></article>)}
 <p role="status">{message}</p>{removed.length>0&&<button className="auth-secondary" disabled={busy} onClick={()=>void undo()}>復原可公開的收藏</button>}
 <nav className="member-actions" aria-label="收藏分頁">{data.query.cursor&&<Link href={"/member/collections?"+bookmarkQueryString({...data.query,cursor:null})}>返回第一頁</Link>}{data.nextCursor&&<Link href={"/member/collections?"+bookmarkQueryString({...data.query,cursor:data.nextCursor})}>下一頁</Link>}</nav></section>;
}