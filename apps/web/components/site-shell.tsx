"use client";
import {createContext,useContext,useState,useEffect,useRef,useCallback,type ReactNode} from "react";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {ROUTES,isPreferences,type Preferences,type PublicConfig,type Theme} from "../../../packages/platform-contract/config.ts";
import {SearchLauncher} from "./search-launcher";
import {NotificationLauncher} from "./notifications";
import {OfflineStatus} from "./offline-status";
import {MediaLifecycle} from "./media-lifecycle";
import {BackControl} from "./back-control";
const PrefContext=createContext<{value:Preferences;update:(v:Partial<Preferences>)=>void;reset:()=>void;stored:boolean}|null>(null);
export function usePreferences(){const c=useContext(PrefContext);if(!c)throw Error("Preference provider required");return c;}
export function SiteShell({config,revision,source,initial,hadCookie,hasSession,children}:{config:PublicConfig;revision:number|null;source:"published"|"last-valid"|"unavailable";initial:Preferences;hadCookie:boolean;hasSession:boolean;children:ReactNode}){
 const [value,setValue]=useState(initial),[stored,setStored]=useState(true);
 const dialog=useRef<HTMLDialogElement>(null),menu=useRef<HTMLButtonElement>(null);
 const pathname=usePathname();
 const persist=useCallback((next:Preferences)=>{
  setValue(next);
  try{
   const data=JSON.stringify(next);
   document.cookie="pinu_preferences="+encodeURIComponent(data)+"; Path=/; Max-Age=31536000; SameSite=Lax"+(location.protocol==="https:"?"; Secure":"");
   setStored(document.cookie.split(";").some(x=>x.trim().startsWith("pinu_preferences=")&&decodeURIComponent(x.trim().slice("pinu_preferences=".length))===data));
  }catch{setStored(false);}
 },[]);
 const update=(v:Partial<Preferences>)=>{const next={...value,...v};if(isPreferences(next))persist(next);};
 useEffect(()=>{if(!hadCookie){try{const t=localStorage.getItem("pds-theme");if(t==="light"||t==="dark"||t==="system"){persist({...initial,theme:t});localStorage.removeItem("pds-theme");}}catch{}}},[hadCookie,initial,persist]);
 useEffect(()=>{const d=document.documentElement;d.dataset.theme=value.theme;d.dataset.motion=value.motion;d.dataset.density=value.density;d.dataset.enhancedLinks=String(value.enhancedLinks);d.style.setProperty("--pds-text-scale",String(value.textScale/100));d.style.setProperty("--pds-line-height",String(value.lineHeight));},[value]);
 useEffect(()=>{if(dialog.current?.open)dialog.current.close();},[pathname]);
 const links=config.navigation.map(n=>({href:ROUTES[n.routeId].href,label:n.label}));
 function navLinks(){return links.map(n=><Link key={n.href} href={n.href} aria-current={pathname===n.href?"page":undefined}>{n.label}</Link>);}
 return <PrefContext.Provider value={{value,update,reset:()=>persist({...config.defaults}),stored}}><div className="pds-layout"><div className="pds-layout-content">
 <header className="top site-header"><Link className="brand" href="/" aria-label={config.brand.name}><img src="/pds/logo.png" alt="" width="46" height="46"/><span>{config.brand.name}</span></Link>
 <nav className="desktop-nav" aria-label="主要導覽">{navLinks()}</nav>
 <div className="header-controls">
  <div className="header-shortcuts" role="group" aria-label="全站工具">
   <SearchLauncher/>
   <NotificationLauncher hasSession={hasSession}/>
   <Link href="/messages" className="icon-action message-nav" aria-label="私人訊息"
     aria-current={pathname==="/messages"?"page":undefined}>
    <span className="message-nav-icon" aria-hidden="true"/>
   </Link>
   <Link href="/member" className="icon-action member-nav" aria-label="會員中心"
     aria-current={pathname==="/member"?"page":undefined}>
    會員<span className="member-nav-suffix">中心</span>
   </Link>
  </div>
  <label className="theme-control">外觀<select aria-label="外觀設定" value={value.theme} onChange={e=>update({theme:e.target.value as Theme})}><option value="system">跟隨系統</option><option value="light">淺色</option><option value="dark">深色</option></select></label>
  <button ref={menu} className="mobile-menu icon-action" aria-label="開啟選單" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}><img src="/pds/menu.svg" alt="" width="24" height="24"/></button>
 </div>
 </header>
 <dialog ref={dialog} className="site-menu" aria-labelledby="menu-title" onClose={()=>menu.current?.focus()} onClick={e=>{if(e.target===e.currentTarget)dialog.current?.close();}}>
 <div className="menu-inner"><div className="menu-head"><h2 id="menu-title">網站導覽</h2><button className="icon-action" aria-label="關閉選單" onClick={()=>dialog.current?.close()}><img src="/pds/close.svg" alt="" width="24" height="24"/></button></div><nav aria-label="手機主要導覽">{navLinks()}<Link href="/messages">私人訊息</Link><Link href="/member">會員中心</Link><Link href="/preferences/appearance">外觀與閱讀</Link></nav></div>
 </dialog>
 {source!=="published"&&<div role="status" className="config-note">{source==="last-valid"?"配置暫時無法更新，使用最近有效版本。":"未取得已發布配置，使用安全預設介面。"}</div>}
 <OfflineStatus/>
 {pathname!=="/"&&<BackControl/>}
 <MediaLifecycle/>
 {children}
 <footer><span>{config.brand.name}</span><nav aria-label="頁尾導覽">{navLinks()}<Link href="/support">服務與支援</Link></nav><small>{revision===null?"配置未確認":"配置版本 "+revision} · 測試環境</small></footer>
 </div></div></PrefContext.Provider>;
}
