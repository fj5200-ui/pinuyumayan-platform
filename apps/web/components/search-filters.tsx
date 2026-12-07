"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import {SEARCH_TYPES,parseSearchQuery,type SearchQuery,type SearchKind} from "../../../packages/platform-contract/search.ts";
import {DIALECT_NAMES,type Dialect} from "../../../packages/platform-contract/language.ts";
import {recordRecentSearch} from "../lib/search-history";
export function SearchFilters({initial}:{initial:SearchQuery}){
 const [kind,setKind]=useState<SearchKind|"all">(initial.kind),[dialect,setDialect]=useState<Dialect|"all">(initial.dialect),[sort,setSort]=useState(initial.sort),[keyword,setKeyword]=useState(initial.q),[error,setError]=useState("");
 const composing=useRef(false);
 const enabled=kind==="all"||kind==="language",count=Number(kind!=="all")+Number(dialect!=="all")+Number(sort!=="relevance");
 return <form role="search" action="/search" method="get" className="search-filters-v29" onSubmit={event => {
   if (composing.current) {
     event.preventDefault();
     return;
   }
   const query = parseSearchQuery({q: keyword,kind,dialect: enabled ? dialect : "all",sort});
   if (!query) {
     event.preventDefault();
     setError("請檢查引號是否成對，以及關鍵字長度。");
     return;
   }
   recordRecentSearch(query.q);
 }}>
 <div className="search-keyword"><label htmlFor="search-keyword-input">搜尋關鍵字</label><div className="search-query-control"><input id="search-keyword-input" name="q" type="search" maxLength={100} value={keyword} onChange={e=>{setKeyword(e.target.value);setError("");}} onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}} placeholder="搜尋文化、部落、族語、活動、消息、使用說明" aria-describedby="search-query-hint"/><button className="auth-primary" type="submit"><span className="search-icon" aria-hidden="true"/>搜尋</button></div></div>
 <p id="search-query-hint" className="search-help">空格分隔多個詞，雙引號保留完整詞組。原始族語拼寫不會被自動改寫。</p>
 <details className="search-filter-disclosure" open={count>0?true:undefined}><summary><span aria-hidden="true" className="search-filter-icon"/>進階篩選{count>0&&<span className="search-filter-count">（{count}）</span>}</summary>
 <div className="search-filter-grid"><label>內容類型<select name="kind" value={kind} onChange={e=>{const k=e.target.value as SearchKind|"all";setKind(k);if(k!=="all"&&k!=="language")setDialect("all");}}><option value="all">全部</option>{Object.entries(SEARCH_TYPES).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
 <label>方言（限族語）<select name="dialect" value={dialect} disabled={!enabled} onChange={e=>setDialect(e.target.value as Dialect|"all")}><option value="all">全部</option>{Object.entries(DIALECT_NAMES).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
 <label>排序<select name="sort" value={sort} onChange={e=>setSort(e.target.value as SearchQuery["sort"])}><option value="relevance">最相關</option><option value="latest">最新發布</option><option value="oldest">最早發布</option><option value="name">名稱排序</option></select></label>
 <button type="button" className="auth-secondary" onClick={()=>{setKind("all");setDialect("all");setSort("relevance");setError("");}}>清除篩選條件</button><button className="auth-primary" type="submit">套用篩選</button></div></details>
 {error&&<p role="alert">{error}</p>}<Link className="search-reset" href="/search">開始新的搜尋</Link>
 </form>;
}
