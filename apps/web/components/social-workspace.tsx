"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import Link from "next/link";
import {TOPICS,isPostInput,isSocialText,type Topic,type Audience,type PostInput,type SocialEntry,type SocialPage,type SocialCommand,type SocialQuery,type SocialReceipt} from "../../../packages/platform-contract/social.ts";
import {ReportControl} from "./moderation-workspace";
import {useSocial,socialMessage} from "./social-client";
const states={draft:"草稿",pending:"待審",returned:"退回修正",published:"已核准",withdrawn:"已撤下"};
const TOPICS_KEYS=Object.keys(TOPICS) as (keyof typeof TOPICS)[];
const audiences={private:"僅自己",followers:"追蹤者",public:"公開範圍",inherit:"沿用原貼文"};
const clock=(x:string)=>new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"medium",timeStyle:"short"}).format(new Date(x));
const emptyPost:PostInput={body:"",topic:"general",audience:"private",commentsEnabled:true};
type Apply=(c:SocialCommand)=>Promise<SocialReceipt>;
const canDiscard=()=>!document.querySelector('.social-workspace [data-social-unsaved="true"]')||confirm("此頁尚有未儲存內容。確認捨棄並重新取得？");
function Fields({value,change,disabled}:{value:PostInput;change:(x:PostInput)=>void;disabled:boolean}){
 const patch=(p:Partial<PostInput>)=>change({...value,...p});
 return <fieldset className="social-fields" disabled={disabled}><legend>文字貼文</legend><label>分享內容 <span aria-hidden="true" className="social-required">☆</span><textarea rows={5} maxLength={3000} required value={value.body} onChange={e=>patch({body:e.target.value})}/></label><small>{value.body.length} / 3000</small><div className="social-form-grid"><label>交流主題<select value={value.topic} onChange={e=>patch({topic:e.target.value as Topic})}>{Object.entries(TOPICS).map(([k,t])=><option key={k} value={k}>{t}</option>)}</select></label><label>可見範圍<select value={value.audience} onChange={e=>patch({audience:e.target.value as Audience})}>{(["private","followers","public"] as const).map(k=><option key={k} value={k}>{audiences[k]}</option>)}</select></label></div><label className="member-check"><input type="checkbox" checked={value.commentsEnabled} onChange={e=>patch({commentsEnabled:e.target.checked})}/>開放留言（須審核）</label></fieldset>;
}
function Composer({apply,parentId,done,disabled}:{apply:Apply;parentId?:string;done:()=>void;disabled:boolean}){
 const [value,setValue]=useState<PostInput>(emptyPost),[attempt,setAttempt]=useState<SocialCommand|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const sending=useRef(false),dirty=useRef(false);dirty.current=!!value.body||!!attempt;
 useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(dirty.current){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",fn);return()=>window.removeEventListener("beforeunload",fn);},[]);
 async function save(e:React.FormEvent){e.preventDefault();if(sending.current||disabled)return;
  const body=value.body.trim(),p={...value,body};
  if(!attempt&&(parentId?(!isSocialText(body)||body.length>2000):!isPostInput(p))){setMessage("請輸入有效文字。");return;}
  const c:SocialCommand=attempt??(parentId?{action:"createComment",id:crypto.randomUUID(),parentId,body}:{action:"createPost",id:crypto.randomUUID(),post:p});
  setAttempt(c);sending.current=true;setBusy(true);setMessage("");
  try{const r=await apply(c);setValue(emptyPost);setAttempt(null);dirty.current=false;setMessage("已確認保存結果："+states[r.state]+"，版本 "+r.version+"。");done();}
  catch(e){setMessage(socialMessage(e)+" 重試將使用同一筆識別碼。");}finally{sending.current=false;setBusy(false);}
 }
 return <form className="social-composer" data-social-owner={parentId?"comment:"+parentId:"new"} data-social-unsaved={!!value.body||!!attempt} onSubmit={save}>{parentId?<label>留言<textarea value={value.body} maxLength={2000} rows={3} required disabled={busy||!!attempt||disabled} onChange={e=>setValue(v=>({...v,body:e.target.value}))}/></label>:<Fields value={value} change={setValue} disabled={busy||!!attempt||disabled}/>}
 <p className="auth-note">{parentId?"留言先送交審查；核准前僅本人及具權限審查者可查看。":"非私人貼文保存後至「我的內容」送審。請勿分享未獲同意的祭儀、錄音或私人文化資料。"}</p><div className="member-actions"><button className="auth-primary" type="submit" disabled={busy||disabled}>{busy?"保存中…":attempt?"重試同一筆":parentId?"送審留言":"儲存草稿"}</button>{attempt&&<button type="button" className="auth-secondary" disabled={busy} onClick={()=>{if(confirm("請先核對我的內容是否已保存。本次識別碼將不再重試，確認取消？")){setAttempt(null);setMessage("請先重新取得清單確認原操作。");done();}}}>停止重試</button>}</div><p role="status">{message}</p></form>;
}
function EntryCard({item,apply,reload,review=false,detail=false,disabled=false}:{item:SocialEntry;apply:Apply;reload:()=>void;review?:boolean;detail?:boolean;disabled?:boolean}){
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(""),[editing,setEditing]=useState(false),[body,setBody]=useState(item.body),[fields,setFields]=useState<PostInput>({body:item.body,topic:item.topic??"general",audience:item.audience==="inherit"?"private":item.audience,commentsEnabled:item.commentsEnabled}),[reason,setReason]=useState(""),[liked,setLiked]=useState(item.liked),[likes,setLikes]=useState(item.likes);
 const pending=useRef(false);
 const hasChanges=editing||review&&!!reason;
 useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(hasChanges){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",fn);return()=>window.removeEventListener("beforeunload",fn);},[hasChanges]);
 useEffect(()=>{setLiked(item.liked);setLikes(item.likes);},[item.liked,item.likes,item.version]);
 async function run(cmd:SocialCommand){if(pending.current||disabled)return;pending.current=true;setBusy(true);setMessage("");
  const reaction=cmd.action==="react",oldLiked=liked,oldLikes=likes;
  if(reaction){setLiked(cmd.liked);setLikes(n=>Math.max(0,n+(cmd.liked?1:-1)));}
  try{await apply(cmd);setMessage("伺服器已確認操作。");setEditing(false);reload();}
  catch(e){if(reaction){setLiked(oldLiked);setLikes(oldLikes);}setMessage(socialMessage(e));}
  finally{pending.current=false;setBusy(false);}
 }
 function save(){const post=item.parentId===null;const p={...fields,body:fields.body.trim()};if(post?!isPostInput(p):!isSocialText(body.trim())||body.trim().length>2000){setMessage("請核對內容欄位。");return;}
  if(item.state==="published"&&!confirm("編輯已核准的內容將先撤出公開範圍，重新送審後才恢復，確認儲存？"))return;
  void run(post?{action:"savePost",id:item.id,expectedVersion:item.version,post:p}:{action:"saveComment",id:item.id,expectedVersion:item.version,body:body.trim()});
 }
 return <article className="social-card" data-social-owner={item.id} data-social-unsaved={hasChanges} data-state={item.state}><header><div className="social-author"><span className="social-avatar" aria-hidden="true">{item.author.slice(0,1).toUpperCase()}</span><div><strong>@{item.author}</strong><p className="member-help">{item.parentId?"留言":item.topic?TOPICS[item.topic]:""} · {audiences[item.audience]} · {states[item.state]}</p></div></div><time dateTime={item.updatedAt}>{clock(item.updatedAt)}</time></header>
 {review&&item.reviewContext&&<section className="social-review-context"><h3>原貼文內容</h3><p>{item.reviewContext}</p></section>}
 {editing?<div className="social-edit">{item.parentId?<label>修改留言<textarea rows={4} maxLength={2000} value={body} disabled={busy} onChange={e=>setBody(e.target.value)}/></label>:<Fields value={fields} change={setFields} disabled={busy}/>}<div className="member-actions"><button className="auth-primary" disabled={busy} onClick={save}>儲存修改</button><button className="auth-secondary" disabled={busy} onClick={()=>{setEditing(false);setBody(item.body);setFields({body:item.body,topic:item.topic??"general",audience:item.audience==="inherit"?"private":item.audience,commentsEnabled:item.commentsEnabled});}}>取消編輯</button></div></div>:<p className="social-body">{item.body}</p>}
 {item.reviewReason&&<p className="editorial-notice">退回原因：{item.reviewReason}</p>}
 <p className="social-disclaimer">會員交流內容，不代表正式文化紀錄。</p>
 {review?<fieldset className="social-fields" disabled={busy}><legend>審查與文化條件</legend><label>核定／退回依據 <span aria-hidden="true" className="social-required">☆</span><textarea rows={3} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="member-actions">{(["approve","return"] as const).map(decision=><button key={decision} className={decision==="approve"?"auth-primary":"auth-secondary"} disabled={busy||!reason.trim()} onClick={()=>{if(confirm(decision==="approve"?"確認已核對來源、權利與文化公開條件？":"確認退回作者修正？"))void run({action:"review",id:item.id,expectedVersion:item.version,decision,reason:reason.trim()});}}>{decision==="approve"?"核准交流內容":"退回修正"}</button>)}</div></fieldset>:<div className="social-actions">
 {!item.own&&item.state==="published"&&<ReportControl targetId={item.id} targetVersion={item.version} disabled={busy||disabled}/>}
 {item.canReact&&<button type="button" aria-pressed={liked} className="auth-secondary social-reaction" disabled={busy} onClick={()=>void run({action:"react",id:item.id,liked:!liked})}><span className="social-heart" aria-hidden="true"/>{liked?"已反應":"反應"} {likes}</button>}
 {item.parentId===null&&!detail&&<Link className="auth-secondary social-thread-link" href={"/community/post/"+item.id}><span className="social-message" aria-hidden="true"/>查看討論（{item.commentCount}）</Link>}
 {item.parentId&&<Link href={"/community/post/"+item.parentId}>原貼文</Link>}
 {item.own&&item.state!=="withdrawn"&&!editing&&<><button className="auth-secondary" disabled={busy} onClick={()=>setEditing(true)}>編輯</button>{item.parentId===null&&item.audience!=="private"&&["draft","returned"].includes(item.state)&&<button className="auth-primary" disabled={busy} onClick={()=>{if(confirm("確認提交此版本進行內容與文化公開審查？"))void run({action:"submit",id:item.id,expectedVersion:item.version});}}>送審</button>}<button className="auth-secondary" disabled={busy} onClick={()=>{if(confirm("撤下此內容？相關公開顯示將停止。"))void run({action:"withdraw",id:item.id,expectedVersion:item.version});}}>撤下</button></>}
 </div>}<p role="status" className="social-result">{message}</p></article>;
}
export function SocialWorkspace({id,review=false}:{id?:string;review?:boolean}){
 const {read,mutate,expired}=useSocial();
 const [filter,setFilter]=useState<"latest"|"following"|"mine">("latest"),[topic,setTopic]=useState<Topic|"all">("all"),[cursor,setCursor]=useState<string|null>(null),[page,setPage]=useState<SocialPage|null>(null),[status,setStatus]=useState<"loading"|"ready"|"error">("loading"),[error,setError]=useState(""),[refresh,setRefresh]=useState(0),[compose,setCompose]=useState(false);
 const seq=useRef(0),working=useRef(false);
 const reload=useCallback(()=>setRefresh(n=>n+1),[]);
 useEffect(()=>{
  const n=++seq.current,c=new AbortController();setPage(null);setStatus("loading");setError("");
  const q:SocialQuery=review?{view:"review",limit:20,cursor}:id?{view:"thread",id,limit:20,cursor}:{view:"feed",filter,topic,limit:20,cursor};
  void read(q,c.signal).then(v=>{if(n===seq.current&&!c.signal.aborted){setPage(v);setStatus("ready");}}).catch(e=>{if(n===seq.current&&!c.signal.aborted){setPage(null);setStatus("error");setError(socialMessage(e));}});
  return()=>{c.abort();++seq.current;};
 },[read,id,review,filter,topic,cursor,refresh]);
 useEffect(()=>{if(expired){setPage(null);setCompose(false);}},[expired]);
 const apply=useCallback(async(c:SocialCommand)=>{if(working.current)throw Error("operation pending");const owner=c.action==="createPost"?"new":c.action==="createComment"?"comment:"+c.parentId:c.id;const others=[...document.querySelectorAll<HTMLElement>('.social-workspace [data-social-unsaved="true"]')].some(e=>e.dataset.socialOwner!==owner);if(others&&!confirm("另一份尚未儲存的內容可能因更新清單而捨棄。確認繼續？"))throw Error("preserve other draft");working.current=true;try{return await mutate(c);}finally{working.current=false;}},[mutate]);
 if(expired)return <section className="auth-card"><h2>登入狀態已變更</h2><p>已清除本頁原帳號的資料。</p><button className="auth-primary" onClick={()=>location.reload()}>重新整理</button></section>;
 const controls=review?<p>只列出目前符合審查範圍的待審內容；私人草稿不進入此清單。核准必須經具授權人員判斷。</p>:id?<Link href="/community">返回社群動態</Link>:<><div className="social-toolbar"><nav className="notice-tabs" aria-label="動態分類">{([["latest","最新"],["following","追蹤中"],["mine","我的內容"]] as const).map(([k,t])=><button type="button" key={k} aria-pressed={filter===k} onClick={()=>{if(!working.current&&canDiscard()){setFilter(k);setCursor(null);}}}>{t}</button>)}</nav><button className="auth-primary" onClick={()=>{if(!compose||canDiscard())setCompose(v=>!v);}} aria-expanded={compose}>{compose?"收合發文":"發布貼文"}</button></div>{compose&&<Composer apply={apply} disabled={status!=="ready"} done={()=>{setFilter("mine");setTopic("all");setCursor(null);reload();}}/>}<nav className="notice-tabs social-topic-tabs" aria-label="主題分頁">{(["全部主題",...Object.values(TOPICS)] as string[]).map((t,i)=><button type="button" key={i===0?"all":TOPICS_KEYS[i-1]} aria-pressed={i===0?topic==="all":topic===TOPICS_KEYS[i-1]} onClick={()=>{if(!working.current&&canDiscard()){setTopic(i===0?"all":TOPICS_KEYS[i-1] as Topic);setCursor(null);}}}>{t}</button>)}</nav></>;
 return <section className="social-workspace">{controls}<div className="member-actions"><button type="button" className="auth-secondary" onClick={()=>{if(canDiscard())reload();}} disabled={status==="loading"}>重新取得</button>{!review&&!id&&<><Link href="/community/mine">我的社群關係</Link><Link href="/member/profile">個人公開設定</Link><Link href="/learn">族語學習入口</Link></>}</div>
 {status==="loading"?<p role="status">讀取社群資料…</p>:status==="error"?<section className="auth-card empty-state" role="alert"><p>{error}</p></section>:page&&<>{page.post&&<><EntryCard key={page.post.id+":"+page.post.version} item={page.post} detail apply={apply} reload={reload}/>{page.post.canComment&&<Composer key={page.post.id} parentId={page.post.id} apply={apply} disabled={false} done={reload}/>}<h2>討論串</h2></>}
 {page.items.length? page.items.map(item=><EntryCard key={item.id+":"+item.version} item={item} review={review} apply={apply} reload={reload}/>):<section className="auth-card empty-state"><h2>{review?"目前沒有符合條件的待審內容":id?"目前沒有可見留言":"目前沒有符合範圍的內容"}</h2><p>僅顯示依伺服器權限取得的資料，不填入展示貼文。</p></section>}
 <nav className="member-actions" aria-label="社群分頁">{cursor&&<button className="auth-secondary" onClick={()=>{if(canDiscard())setCursor(null);}}>第一頁</button>}{page.nextCursor&&<button className="auth-secondary" onClick={()=>{if(canDiscard())setCursor(page.nextCursor);}}>下一頁</button>}</nav></>}
 </section>;
}
