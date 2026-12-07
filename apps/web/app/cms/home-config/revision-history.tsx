"use client";

import {useState} from "react";
import {HOME_SECTIONS,QUICK_ENTRIES,type HomeConfig} from "../../../../../packages/platform-contract/home.ts";
import {isHomeRevisionPage,type HomeRevisionPage} from "../../../../../packages/platform-contract/home-workflow.ts";

const publishTime=new Intl.DateTimeFormat("zh-TW",{dateStyle:"short",timeStyle:"short",timeZone:"Asia/Taipei"});
type Props={
 context:string;activeRevision:number;active:HomeConfig;editor:boolean;busy:boolean;dirty:boolean;
 onInvalidSession:()=>void;
 onRestore:(revision:number,note:string)=>Promise<boolean>;
};

export function HomeRevisionHistory({context,activeRevision,active,editor,busy,dirty,onInvalidSession,onRestore}:Props){
 const [page,setPage]=useState<HomeRevisionPage|null>(null);
 const [selection,setSelection]=useState<number|null>(null);
 const [loading,setLoading]=useState(false);
 const [message,setMessage]=useState("");
 const [note,setNote]=useState("");
 const selected=page?.activeRevision===activeRevision?page.items.find(item=>item.revision===selection):undefined;

 async function load(before:number|null){
  setLoading(true);setMessage("");
  try{
   const suffix=before===null?"":"?before="+String(before);
   const response=await fetch("/api/cms/home-workflow/revisions"+suffix,{cache:"no-store"});
   if(response.status===401||response.status===403){onInvalidSession();return;}
   if(!response.ok)throw Error();
   const data:unknown=await response.json();
   if(!isHomeRevisionPage(data))throw Error();
   if(data.context!==context){onInvalidSession();return;}
   if(data.activeRevision!==activeRevision){setPage(null);setMessage("目前生效版本已變更，請先重新整理工作區。");return;}
   setPage(data);
   setSelection(data.items[0]?.revision??null);
  }catch{setMessage("目前無法取得版本歷史，請稍後重試。");}
  finally{setLoading(false);}
 }

 const current=page?.activeRevision===activeRevision?page:null;
 const changedSections=selected?HOME_SECTIONS.filter(([id])=>
  selected.config.sections.find(item=>item.id===id)?.enabled!==active.sections.find(item=>item.id===id)?.enabled):[];
 const changedOrder=selected&&selected.config.quickEntryIds.some((id,index)=>id!==active.quickEntryIds[index]);
 const changedSectionOrder=selected&&selected.config.sections.some((section,index)=>section.id!==active.sections[index].id);

 return <section className="auth-card workflow-history" aria-labelledby="home-history-title">
  <h2 id="home-history-title">首頁發布歷史</h2>
  {!current&&<button type="button" className="auth-secondary" disabled={loading||busy} onClick={()=>void load(null)}>查看發布歷史</button>}
  {current&&<>
   {current.items.length===0?<p>目前沒有可參考的較早版本。</p>:<label>歷史版本<select value={selection??""}
    disabled={loading||busy} onChange={e=>{setSelection(Number(e.target.value));setNote("");}}>
    {current.items.map(item=><option key={item.revision} value={item.revision}>版本 {item.revision} · {publishTime.format(new Date(item.publishedAt))}</option>)}
   </select></label>}
   {selected&&<div className="workflow-compare">
    <div><h3>目前生效版本 {activeRevision}</h3><p>{active.title}</p><p>{active.summary}</p></div>
    <div><h3>歷史版本 {selected.revision}</h3><p>{selected.config.title}</p><p>{selected.config.summary}</p></div>
   </div>}
   {changedSections.length>0&&selected&&<ul aria-label="還原後的區塊顯示變更">
    {changedSections.map(([id,label])=><li key={id}>{label} · {selected.config.sections.find(item=>item.id===id)?.enabled?"顯示":"隱藏"}</li>)}
   </ul>}
   {changedOrder&&<p>歷史快捷入口順序 {selected.config.quickEntryIds.map(id=>QUICK_ENTRIES.find(entry=>entry[0]===id)?.[1]).join("、")}</p>}
   {changedSectionOrder&&<p>歷史區塊順序 {selected.config.sections.map(section=>HOME_SECTIONS.find(item=>item[0]===section.id)?.[1]).join("、")}</p>}
   {editor&&selected&&<div className="workflow-actions">
    <label>還原原因<textarea maxLength={240} value={note} disabled={loading||busy} onChange={e=>setNote(e.target.value)}/></label>
    <button type="button" className="auth-primary" disabled={loading||busy||dirty||!note.trim()} onClick={async()=>{
     if(await onRestore(selected.revision,note.trim()))setNote("");
    }}>建立還原草稿</button>
   </div>}
   {current.nextBefore!==null&&<button type="button" className="auth-secondary" disabled={loading||busy}
    onClick={()=>void load(current.nextBefore)}>查看較早版本</button>}
   <button type="button" className="auth-secondary" disabled={loading||busy} onClick={()=>void load(null)}>更新發布歷史</button>
  </>}
  {loading&&<p role="status">讀取發布歷史中。</p>}
  {message&&<p role="status">{message}</p>}
 </section>;
}
