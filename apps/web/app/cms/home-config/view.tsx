"use client";
import {useState,useEffect,useRef} from "react";
import Link from "next/link";
import {homeEdit,isWorkflowSnapshot,isMutationReceipt,permittedActions,type HomeMutation,type HomeEdit,type HomeRestoreInput,type DraftAction,type WorkflowSnapshot} from "../../../../../packages/platform-contract/home-workflow.ts";
import {HomeRevisionHistory} from "./revision-history";
const labels:Record<string,string>={draft:"草稿",submitted:"待審核",returned:"退回修正",approved:"已核准",published:"已發布",archived:"已封存",create:"建立草稿",save:"儲存草稿",submit:"提交審核",return:"退回修正",approve:"核准",publish:"立即發布",archive:"封存草稿"};
export function HomeWorkflowView({initial}:{initial:WorkflowSnapshot}){
 const [data,setData]=useState(initial),[selected,setSelected]=useState(initial.drafts[0]?.id??""),[edit,setEdit]=useState<HomeEdit>(homeEdit(initial.drafts[0]?.config??initial.activeConfig)),[note,setNote]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[dirty,setDirty]=useState(false);
 const [sessionChanged,setSessionChanged]=useState(false);
 const restoreAttempt=useRef<HomeRestoreInput|null>(null);
 const draft=data.drafts.find(d=>d.id===selected);
 const actions=draft?permittedActions(data.identity,draft):[];
 const editor=data.identity.level!=="password"&&data.identity.grants.some(g=>g.role==="content-editor"&&g.scope==="home");
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(dirty){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[dirty]);
 function select(id:string,snapshot=data){setSelected(id);setEdit(homeEdit(snapshot.drafts.find(d=>d.id===id)?.config??snapshot.activeConfig));setDirty(false);setNote("");}
 function invalidateSession(){setDirty(false);setSessionChanged(true);}
 async function refresh(id=selected,retainEdits=false){
  const r=await fetch("/api/cms/home-workflow",{cache:"no-store"});
  if(r.status===401||r.status===403){invalidateSession();return false;}
  if(!r.ok)throw Error();
  const value:unknown=await r.json();
  if(!isWorkflowSnapshot(value))throw Error();
  if(value.context!==data.context||value.identity.id!==data.identity.id){invalidateSession();return false;}
  const currentDraft=value.drafts.find(d=>d.id===id);
  setData(value);
  if(!(retainEdits&&dirty&&currentDraft&&currentDraft.version===draft?.version&&permittedActions(value.identity,currentDraft).includes("save"))){
   select(currentDraft?.id??value.drafts[0]?.id??"",value);
  }
  return true;
 }
 async function mutate(action:DraftAction){
  if(busy||sessionChanged)return;
  if(action!=="create"&&!draft)return;
  if(action!=="save"&&dirty){setMessage("請先儲存草稿，再執行流程操作。");return;}
  if(action!=="create"&&action!=="save"&&!note.trim()){setMessage("請填寫操作原因或審核意見。");return;}
  if(action==="publish"&&!confirm("確認將已核准的配置發布至隔離測試首頁？"))return;
  const id=action==="create"?crypto.randomUUID():draft!.id;
  const payload:HomeMutation={context:data.context,action,id,expectedVersion:action==="create"?0:draft!.version,note:note.trim(),...(action==="save"?{edit:{...edit,title:edit.title.trim(),summary:edit.summary.trim()}}:{})};
  setBusy(true);setMessage("");
  try{const r=await fetch("/api/cms/home-workflow",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),cache:"no-store"});
   if(!r.ok){
    const error=await r.json().catch(()=>null);
    if(r.status===401||error?.code==="SESSION_CHANGED"){invalidateSession();return;}
    if(r.status===403&&error?.code==="WORKFLOW_FORBIDDEN"){
     try{
      if(await refresh(selected,true))setMessage("權限不足或強驗證已逾時，請重新登入。");
     }catch{invalidateSession();}
     return;
    }
    setMessage(r.status===409?"版本或發布基線已變更，請重新整理後確認。":r.status===403?"權限不足或強驗證已逾時，請重新登入。":"操作未完成，請檢查欄位與目前狀態。");return;
   }
   const receipt:unknown=await r.json();if(!isMutationReceipt(receipt))throw Error();
   setDirty(false);
   if(await refresh(id))setMessage(action==="publish"?"隔離首頁已發布版本 "+receipt.publishedRevision:labels[action]+"成功，版本 "+receipt.version);
  }catch{setMessage("無法確認操作結果，請重新整理核對伺服器狀態。");}finally{setBusy(false);}
 }
 async function restoreRevision(sourceRevision:number,note:string){
  if(busy||dirty||sessionChanged||!editor)return false;
  const prior=restoreAttempt.current;
  const id=prior?.sourceRevision===sourceRevision&&prior.note===note&&prior.activeRevision===data.activeRevision?prior.id:crypto.randomUUID();
  const input={id,context:data.context,activeRevision:data.activeRevision,sourceRevision,note};
  restoreAttempt.current=input;
  setBusy(true);setMessage("");
  try{
   const r=await fetch("/api/cms/home-workflow/revisions",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input),cache:"no-store",
   });
   const payload=await r.json();
   if(r.status===401||payload?.code==="SESSION_CHANGED"){invalidateSession();return false;}
   if(!r.ok){
    if(r.status===403&&payload?.code==="WORKFLOW_FORBIDDEN"){await refresh();setMessage("目前權限無法建立還原草稿。");}
    else if(r.status===409){setMessage("目前版本或還原草稿狀態已變更，請重新整理核對。");}
    else {setMessage("無法建立還原草稿，請檢查還原原因及版本。");}
    return false;
   }
   if(!isMutationReceipt(payload)||payload.id!==id||payload.state!=="draft"||payload.version!==1)throw Error();
   if(!await refresh(id))return false;
   restoreAttempt.current=null;
   setMessage("已建立版本 "+sourceRevision+" 的還原草稿，可提交審核。");
   return true;
  }catch{setMessage("無法確認還原草稿是否建立，請重新整理核對。");return false;}
  finally{setBusy(false);}
 }
 const update=(value:Partial<HomeEdit>)=>{setEdit({...edit,...value});setDirty(true);};
 if(sessionChanged)return <main id="main" className="content workflow-page"><h1>首頁配置與審核</h1><p role="status">登入身分或工作區權限已變更，請重新開啟首頁配置。</p><button type="button" className="auth-primary" onClick={()=>location.reload()}>重新開啟</button></main>;
 return <main id="main" className="content workflow-page"><div className="heading"><div><nav className="crumb" aria-label="目前位置"><Link href="/member">會員中心</Link> / CMS</nav><h1>首頁配置與審核</h1><p>目前生效版本 {data.activeRevision} · 私有測試環境</p></div>{editor&&<button className="auth-primary" disabled={busy||dirty} onClick={()=>void mutate("create")}>建立草稿</button>}</div>
 <div className="workflow-layout"><section className="auth-card workflow-list"><h2>配置工作清單</h2><p>最近 20 筆具權限的工作。</p>{data.drafts.length===0&&<p>尚無符合權限的草稿。</p>}<div role="list">{data.drafts.map(d=><div role="listitem" key={d.id}><button className="workflow-choice" aria-pressed={selected===d.id} disabled={busy} onClick={()=>{if(!dirty||confirm("捨棄未儲存修改？"))select(d.id);}}><strong>{d.config.title}</strong><small>{labels[d.state]} · v{d.version} · 基線 {d.baseRevision}</small></button></div>)}</div><button className="auth-secondary" disabled={busy} onClick={async()=>{if(dirty&&!confirm("捨棄未儲存修改？"))return;setBusy(true);try{if(await refresh())setMessage("已重新整理。");}catch{setMessage("重新整理失敗。");}finally{setBusy(false);}}}>重新整理</button></section>
 <section className="auth-card workflow-detail"><h2>{draft?"配置草稿":"目前發布配置"}</h2><p>{draft?labels[draft.state]+" · v"+draft.version+" · 基線 "+draft.baseRevision:"尚未選擇草稿。"}</p>
 {draft?.note&&<p className="workflow-note">最近操作意見：{draft.note}</p>}
 <label>主視覺標題<input value={edit.title} maxLength={80} disabled={!actions.includes("save")||busy} onChange={e=>update({title:e.target.value})}/></label>
 <label>主視覺簡介<textarea value={edit.summary} maxLength={240} disabled={!actions.includes("save")||busy} onChange={e=>update({summary:e.target.value})}/></label>
 <label className="workflow-check"><input type="checkbox" checked={edit.todayEnabled} disabled={!actions.includes("save")||busy} onChange={e=>update({todayEnabled:e.target.checked})}/>顯示今日卑南</label><label className="workflow-check"><input type="checkbox" checked={edit.servicesEnabled} disabled={!actions.includes("save")||busy} onChange={e=>update({servicesEnabled:e.target.checked})}/>顯示平台服務</label>
 <div className="workflow-compare"><div><h3>目前發布版本</h3><p>{data.activeConfig.title}</p><p>{data.activeConfig.summary}</p></div><div><h3>草稿文字預覽</h3><p>{edit.title}</p><p>{edit.summary}</p><small>文字差異預覽，不代表整頁正式渲染。</small></div></div>
 {actions.length>0&&<label>操作原因／審核意見<textarea value={note} maxLength={240} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>}
 <div className="workflow-actions">{actions.map(a=><button key={a} className={a==="publish"||a==="submit"||a==="save"?"auth-primary":"auth-secondary"} disabled={busy} onClick={()=>void mutate(a)}>{labels[a]}</button>)}</div>
 {dirty&&<p role="status">尚有未儲存修改</p>}{message&&<p role="status">{message}</p>}
 <p className="auth-note">編輯者、審核者及發布者必須分離。發布前檢查基線版本；原有媒體權利閘門不受配置修改影響。未開放正式營運發布。</p>
 </section></div>
 <HomeRevisionHistory context={data.context} activeRevision={data.activeRevision} active={data.activeConfig}
  editor={editor} busy={busy} dirty={dirty} onInvalidSession={invalidateSession} onRestore={restoreRevision}/>
 </main>;
}
