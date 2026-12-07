"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {CATEGORIES,isPublicResult,type PublicItem,type PublicResult} from "../../../packages/platform-contract/content.ts";
import {KNOWLEDGE_FUNCTIONS,KNOWLEDGE_PROBLEM_TYPES,parseKnowledgeQuery,knowledgeQueryString,isKnowledgeSuggestions,type KnowledgeQuery} from "../../../packages/platform-contract/knowledge.ts";
import {highlightParts} from "../../../packages/platform-contract/search.ts";
import {EditorialBody} from "./editorial-body";

const date=(value:string)=>new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"medium"}).format(new Date(value));
function Highlight({value,q}:{value:string;q:string}){return <>{highlightParts(value,q.split(/\s+/u).filter(Boolean)).map((part,i)=>part.matched?<mark key={i}>{part.text}</mark>:<span key={i}>{part.text}</span>)}</>;}
function Result({item,q,faq}:{item:PublicItem;q:string;faq:boolean}){
 const p=item.payload,k=p.knowledge!;
 const meta=<p className="knowledge-result-meta"><span>{CATEGORIES.knowledge[p.category as keyof typeof CATEGORIES.knowledge]}</span><span>適用 {k.appliesToVersion}</span><time dateTime={item.updatedAt}>更新 {date(item.updatedAt)}</time></p>;
 return faq?<details className="knowledge-result knowledge-faq"><summary><Highlight value={p.title} q={q}/></summary><div className="knowledge-faq-answer">{meta}<p><Highlight value={p.summary} q={q}/></p><EditorialBody blocks={p.blocks}/><Link href={"/support/help/"+item.slug}>閱讀完整說明與相關協助</Link></div></details>:<article className="knowledge-result"><p className="eyebrow">{k.format==="faq"?"常見問題":"使用說明"}</p><h2><Link href={"/support/help/"+item.slug}><Highlight value={p.title} q={q}/></Link></h2>{p.indigenousTitle&&<p lang="pyu"><Highlight value={p.indigenousTitle} q={q}/></p>}<p><Highlight value={p.summary} q={q}/></p>{meta}</article>;
}

export function KnowledgeSearch({initial,initialData,faq=false}:{initial:KnowledgeQuery;initialData:PublicResult|null;faq?:boolean}){
 const path=faq?"/support/faq":"/support/help",urlParams=useSearchParams();
 const [query,setQuery]=useState(initial),[data,setData]=useState(initialData),[suggestions,setSuggestions]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[composing,setComposing]=useState(false),[retry,setRetry]=useState(0);
 const initialKey=useRef(knowledgeQueryString(initial)),doneKey=useRef(initialData?initialKey.current:""),run=useRef(0),immediate=useRef(false),queryRef=useRef(query);queryRef.current=query;
 const rawKey=JSON.stringify(query);
 useEffect(()=>{
  const raw=Object.fromEntries(urlParams.entries());if(faq)raw.format="faq";
  const parsed=parseKnowledgeQuery(raw);
  if(parsed&&knowledgeQueryString(parsed)!==knowledgeQueryString(queryRef.current))setQuery(parsed);
 },[urlParams,faq]);
 useEffect(()=>{
  if(composing)return;
  const parsed=parseKnowledgeQuery({...Object.fromEntries(new URLSearchParams(knowledgeQueryString(query))),q:query.q.trim(),...(faq?{format:"faq"}:{})});
  if(!parsed){setError("請檢查搜尋文字與篩選條件。");setBusy(false);return;}
  const key=knowledgeQueryString(parsed);
  if(key===doneKey.current&&retry===0)return;
  const current=++run.current,abort=new AbortController();setBusy(true);setError("");
  const wait=immediate.current?0:300;immediate.current=false;
  const timer=setTimeout(async()=>{
   history.replaceState(null,"",path+"?"+key);
   try{
    const [list,suggest]=await Promise.allSettled([
     fetch("/api/knowledge?"+key,{cache:"no-store",signal:abort.signal}).then(async response=>{if(!response.ok)throw Error();const value=await response.json();if(!isPublicResult(value)||value.kind!=="knowledge"||value.page!==parsed.page||value.limit!==parsed.limit)throw Error();return value;}),
     parsed.q?fetch("/api/knowledge/suggestions?"+new URLSearchParams({q:parsed.q,limit:"8"}),{cache:"no-store",signal:abort.signal}).then(async response=>{if(!response.ok)throw Error();const value=await response.json();if(!isKnowledgeSuggestions(value,{q:parsed.q,limit:8}))throw Error();return value.items.map(x=>x.text).filter(text=>text.length<=100);}):Promise.resolve([] as string[])
    ]);
    if(abort.signal.aborted||current!==run.current)return;
    if(list.status!=="fulfilled")throw Error();
    setData(list.value);doneKey.current=key;setSuggestions(suggest.status==="fulfilled"?[...new Set(suggest.value)]:[]);
   }catch{if(!abort.signal.aborted&&current===run.current){setData(null);setSuggestions([]);setError("目前無法取得說明內容，請重試或提出問題回報。");}}
   finally{if(!abort.signal.aborted&&current===run.current)setBusy(false);}
  },wait);
  return()=>{clearTimeout(timer);abort.abort();};
 // rawKey captures the complete serializable query; results do not restart requests.
 },[rawKey,composing,retry,faq,path]);
 function change(values:Partial<KnowledgeQuery>){setQuery(current=>({...current,...values,page:1}));}
 function searchNow(){immediate.current=true;setRetry(value=>value+1);}
 return <><form action={path} method="get" role="search" className="knowledge-search" onSubmit={event=>{event.preventDefault();searchNow();}}><label htmlFor="knowledge-query">搜尋問題、功能或操作方式</label><div className="knowledge-query-control"><input id="knowledge-query" name="q" type="search" maxLength={100} value={query.q} autoComplete="off" aria-describedby="knowledge-search-hint" onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} onChange={event=>change({q:event.target.value})}/><button className="auth-primary" type="submit">搜尋</button></div><p id="knowledge-search-hint" className="auth-note">可輸入中文、族語或功能名稱。輸入完成後會更新結果。</p><details open={query.category!=="all"||query.function!=="all"||query.problemType!=="all"?true:undefined}><summary>分類與問題篩選</summary><div className="knowledge-filter-grid"><label>文章分類<select name="category" value={query.category} onChange={event=>change({category:event.target.value as KnowledgeQuery["category"]})}><option value="all">全部分類</option>{Object.entries(CATEGORIES.knowledge).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>相關功能<select name="function" value={query.function} onChange={event=>change({function:event.target.value as KnowledgeQuery["function"]})}><option value="all">全部功能</option>{Object.entries(KNOWLEDGE_FUNCTIONS).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label><label>問題類型<select name="problemType" value={query.problemType} onChange={event=>change({problemType:event.target.value as KnowledgeQuery["problemType"]})}><option value="all">全部問題</option>{Object.entries(KNOWLEDGE_PROBLEM_TYPES).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>{!faq&&<label>文章形式<select name="format" value={query.format} onChange={event=>change({format:event.target.value as KnowledgeQuery["format"]})}><option value="all">使用說明及常見問題</option><option value="guide">使用說明</option><option value="faq">常見問題</option></select></label>}<label>排序<select name="sort" value={query.sort} onChange={event=>change({sort:event.target.value as KnowledgeQuery["sort"]})}><option value="latest">最近更新</option><option value="oldest">較早更新</option></select></label></div></details>{faq&&<input type="hidden" name="format" value="faq"/>}<button className="auth-secondary" type="button" onClick={()=>{immediate.current=true;setQuery(parseKnowledgeQuery(faq?{format:"faq"}:{})!);}}>清除搜尋與篩選</button>{suggestions.length>0&&<div><p className="auth-note">相關搜尋詞</p><ul className="knowledge-suggestions">{suggestions.map(s=><li key={s}><button className="auth-secondary" type="button" onClick={()=>{immediate.current=true;change({q:s});}}>{s}</button></li>)}</ul></div>}</form>
 <p className="knowledge-result-summary" role="status" aria-live="polite">{busy?"正在查詢說明…":data?data.total.toLocaleString("zh-TW")+" 篇符合條件的說明":"尚未取得說明內容"}</p>{error&&<div role="alert"><p>{error}</p><button className="auth-secondary" onClick={searchNow}>重新查詢</button></div>}
 <div className="knowledge-results" aria-busy={busy}>{data&&!busy&&(data.items.length>0?data.items.map(item=><Result key={item.id+":"+item.revision} item={item} q={query.q.trim()} faq={faq}/>):<section className="auth-card"><h2>目前沒有符合條件的說明</h2><p>可以縮短關鍵字或調整篩選，也可以直接告訴我們遇到的問題。</p><Link className="auth-primary" href="/support/contact">提出問題回報</Link></section>)}</div>
 {data&&<nav className="language-pagination" aria-label="知識文章分頁"><button className="auth-secondary" disabled={busy||query.page<=1} onClick={()=>{immediate.current=true;setQuery(x=>({...x,page:x.page-1}));}}>上一頁</button><span>第 {query.page} 頁／共 {Math.max(1,Math.ceil(data.total/query.limit))} 頁</span><button className="auth-secondary" disabled={busy||query.page*query.limit>=data.total} onClick={()=>{immediate.current=true;setQuery(x=>({...x,page:x.page+1}));}}>下一頁</button></nav>}
 </>;
}
