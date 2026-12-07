"use client";
import {useEffect,useRef,useState} from "react";
import {usePathname,useRouter} from "next/navigation";
import {parseSearchQuery,searchQueryString,isSearchResult,hitHref,SEARCH_TYPES,type SearchHit} from "../../../packages/platform-contract/search.ts";
export function SearchLauncher(){
 const d=useRef<HTMLDialogElement>(null),button=useRef<HTMLButtonElement>(null),input=useRef<HTMLInputElement>(null),op=useRef(0);
 const [opened,setOpened]=useState(false),[value,setValue]=useState(""),[composing,setComposing]=useState(false),[items,setItems]=useState<SearchHit[]>([]),[active,setActive]=useState(-1),[state,setState]=useState<"idle"|"loading"|"ready"|"error"|"invalid">("idle");
 const router=useRouter(),pathname=usePathname();
 function open(){if(!d.current?.open){d.current?.showModal();setOpened(true);input.current?.focus();}}
 function close(){d.current?.close();}
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==="k"&&!e.isComposing){e.preventDefault();open();}};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[]);
 useEffect(()=>{if(d.current?.open)d.current.close();},[pathname]);
 useEffect(()=>{
  const revision=++op.current,controller=new AbortController();
  setActive(-1);setItems([]);
  if(!opened||composing||!value.trim()){setState("idle");return ()=>controller.abort();}
  const q=parseSearchQuery({q:value,limit:"6"});if(!q){setState("invalid");return ()=>controller.abort();}
  setState("loading");
  const timer=window.setTimeout(async()=>{try{const r=await fetch("/api/search?"+searchQueryString(q),{cache:"no-store",signal:controller.signal});const result:unknown=await r.json();if(!r.ok||!isSearchResult(result))throw Error();if(revision===op.current&&!controller.signal.aborted){setItems(result.items);setState("ready");}}catch{if(revision===op.current&&!controller.signal.aborted)setState("error");}},280);
  return()=>{controller.abort();window.clearTimeout(timer);};
 },[value,opened,composing]);
 const go=(href:string)=>{close();router.push(href);};
 const submit=()=>{if(composing)return;const q=parseSearchQuery({q:value});if(!q){setState("invalid");return;}go("/search?"+searchQueryString(q));};
 return <><button ref={button} type="button" className="icon-action search-trigger" aria-label="開啟全站搜尋" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={open}><span aria-hidden="true" className="search-icon"/></button>
 <dialog ref={d} className="search-dialog" aria-labelledby="search-dialog-title" onClose={()=>{setOpened(false);button.current?.focus();}} onClick={e=>{if(e.target===e.currentTarget)close();}}>
 <div className="search-dialog-inner"><div className="search-dialog-head"><h2 id="search-dialog-title">全站搜尋</h2><button type="button" className="icon-action" aria-label="關閉搜尋" onClick={close}><img src="/pds/close.svg" alt="" width="24" height="24"/></button></div>
 <form role="search" onSubmit={e=>{e.preventDefault();if(!composing){if(active>=0&&items[active])go(hitHref(items[active]));else submit();}}}><div className="search-dialog-input"><input ref={input} type="search" maxLength={100} aria-label="搜尋文化、部落、族語、活動、消息" placeholder="輸入關鍵字" role="combobox" aria-autocomplete="list" aria-controls="search-suggestions" aria-expanded={items.length>0} aria-activedescendant={active>=0?"search-suggestion-"+active:undefined} value={value} onChange={e=>setValue(e.target.value)} onCompositionStart={()=>setComposing(true)} onCompositionEnd={e=>{setValue(e.currentTarget.value);setComposing(false);}} onKeyDown={e=>{if(e.nativeEvent.isComposing||composing)return;if(e.key==="ArrowDown"&&items.length){e.preventDefault();setActive(v=>(v+1)%items.length);}else if(e.key==="ArrowUp"&&items.length){e.preventDefault();setActive(v=>v<=0?items.length-1:v-1);}}}/><button className="auth-primary" type="submit">搜尋</button></div></form>
 <div role="status" className="search-overlay-state">{state==="loading"?"正在查詢…":state==="error"?"暫時無法取得搜尋建議，可進入結果頁重試。":state==="invalid"?"請確認搜尋條件與引號。":state==="ready"&&items.length===0?"沒有符合條件的已發布結果。":""}</div>
 <div role="listbox" id="search-suggestions" aria-label="公開搜尋建議">{items.map((x,i)=><div role="option" aria-selected={active===i} id={"search-suggestion-"+i} key={x.kind+":"+x.id} className="search-suggestion" onPointerDown={e=>e.preventDefault()} onClick={()=>go(hitHref(x))}><strong>{x.title}</strong><small>{SEARCH_TYPES[x.kind]}</small></div>)}</div>
 {!value.trim()&&<nav className="search-quick" aria-label="快速前往"><button className="auth-secondary" onClick={()=>go("/support/status")}>服務狀態</button><button className="auth-secondary" onClick={()=>go("/preferences/appearance")}>外觀與閱讀</button></nav>}
 <p className="search-help">↑ ↓ 選擇　Enter 開啟　Esc 關閉</p></div></dialog></>;
}
