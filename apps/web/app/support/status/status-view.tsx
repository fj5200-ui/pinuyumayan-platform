"use client";
import {useState,useEffect,useRef} from "react";
import {SERVICES,type StatusSnapshot,type ServiceState,type Detail,FRESHNESS_SECONDS} from "../../../../../packages/platform-contract/status.ts";
import {getServiceStatus} from "../../../../../packages/platform-contract/client.ts";
const labels:Record<ServiceState,string>={operational:"運作正常",degraded:"效能下降",partial:"部分異常",outage:"服務中斷",maintenance:"計畫性維護",unknown:"狀態未知"};
const details:Record<Detail,string>={readiness_passed:"共用框架 HTTP 就緒檢查通過；不代表全部業務功能已驗收。",readiness_failed:"就緒檢查回報不可用。",not_monitored:"尚未建立本世代有效監測。",stale:"監測資料逾時，須重新查證。",invalid_evidence:"未取得有效健康檢查結果。"};
const date=(v:string|null)=>v?new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"short",timeStyle:"medium",hour12:false}).format(new Date(v)):"尚無有效紀錄";
export function StatusView({initial}:{initial:StatusSnapshot|null}){
 const [data,setData]=useState(initial),[pending,setPending]=useState(false),[failed,setFailed]=useState(!initial),[expired,setExpired]=useState(false),[theme,setTheme]=useState<"light"|"dark"|"system">("system");
 const ctrl=useRef<AbortController|null>(null);
 useEffect(()=>{try{const t=localStorage.getItem("pds-theme");if(t==="light"||t==="dark"||t==="system")setTheme(t);}catch{}return()=>ctrl.current?.abort();},[]);
 useEffect(()=>{document.documentElement.dataset.theme=theme;try{localStorage.setItem("pds-theme",theme);}catch{}},[theme]);
 useEffect(()=>{const check=()=>setExpired(!data||Date.now()-Date.parse(data.generatedAt)>FRESHNESS_SECONDS*1000||data.services.some(r=>r.state!=="unknown"&&r.checkedAt!==null&&Date.now()-Date.parse(r.checkedAt)>FRESHNESS_SECONDS*1000));check();const timer=setInterval(check,1000);return()=>clearInterval(timer);},[data]);
 async function refresh(){ctrl.current?.abort();const c=new AbortController();ctrl.current=c;setPending(true);
  try{const next=await getServiceStatus("/api/v1/service-status",{signal:c.signal});if(!c.signal.aborted){setData(next);setFailed(false);}}
  catch{if(!c.signal.aborted){setFailed(true);setData(null);}}
  finally{if(ctrl.current===c&&!c.signal.aborted)setPending(false);}
 }
 const current=!failed&&!expired?data:null;
 return <div className="pds-layout"><div className="pds-layout-content">
 <header className="top"><a className="brand" href="/support/status" aria-label="卑南族文化綜合平台服務狀態"><img src="/pds/logo.png" alt="" width="46" height="46"/><span>卑南族文化綜合平台</span></a><label className="theme-control">外觀<select aria-label="外觀設定" value={theme} onChange={e=>setTheme(e.target.value as typeof theme)}><option value="system">跟隨系統</option><option value="light">淺色</option><option value="dark">深色</option></select></label></header>
 <main id="main" className="content">
 <nav aria-label="目前位置" className="crumb">服務與支援 <span aria-hidden="true">/</span> 服務狀態</nav>
 <div className="heading"><div><p className="eyebrow">測試環境 · 新世代</p><h1>服務狀態</h1><p>查閱各項服務最近一次有效健康檢查。</p></div><button onClick={refresh} disabled={pending} aria-busy={pending}><img src="/pds/refresh.svg" width="20" height="20" alt=""/>{pending?"更新中…":"重新整理"}</button></div>
 <div className="summary" role="status" aria-live="polite"><strong>{current?"最近監測快照":"目前狀態未知"}</strong><p>{current?("更新時間："+date(current.generatedAt)):failed?"暫時無法取得有效監測資料，請重新整理。":"資料已逾時，請重新整理。"}</p><small>未建立監測或證據逾時的服務，不顯示為正常。這是隔離環境的實際監測結果。</small></div>
 <section aria-labelledby="services"><h2 id="services">各項服務</h2><div className="service-list">{SERVICES.map(([id,name])=>{const r=current?.services.find(s=>s.id===id),state=r?.state??"unknown";return <article key={id} className="service-row"><div><h3>{name}</h3><p>{r?details[r.detail]:"未取得有效監測資料。"}</p><small>{r?.checkedAt?"檢查時間："+date(r.checkedAt):"尚無有效紀錄"}</small></div><span className={"service-state "+state}><span className="dot" aria-hidden="true"/>{labels[state]}</span></article>})}</div></section>
 </main><footer>卑南族文化綜合平台 · 服務與支援</footer></div></div>;
}
