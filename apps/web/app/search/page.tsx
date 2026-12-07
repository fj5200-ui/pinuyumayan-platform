import Link from "next/link";
import {parseSearchQuery,searchQueryString,SEARCH_TYPES} from "../../../../packages/platform-contract/search.ts";
import {DIALECT_NAMES} from "../../../../packages/platform-contract/language.ts";
import {readSearch} from "../../lib/search-upstream";
import {SearchResultItem} from "../../components/search-results";
export const dynamic="force-dynamic";
export const metadata={title:"全站搜尋",robots:{index:false,follow:false}};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const params=Object.fromEntries(Object.entries(await searchParams).filter(([,v])=>v!==undefined)),q=parseSearchQuery(params),filter=q??parseSearchQuery({})!;
 const result=q?await readSearch(q):null;
 return <main id="main" className="content search-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / 搜尋</nav><h1>全站搜尋</h1>
 <form role="search" action="/search" method="get" className="search-filters"><label className="search-keyword">搜尋關鍵字<input name="q" type="search" maxLength={100} defaultValue={filter.q} placeholder="搜尋文化、部落、族語、活動、消息"/></label><label>內容類型<select name="kind" defaultValue={filter.kind}><option value="all">全部</option>{Object.entries(SEARCH_TYPES).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label><label>方言（限族語）<select name="dialect" defaultValue={filter.dialect}><option value="all">全部</option>{Object.entries(DIALECT_NAMES).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label><label>排序<select name="sort" defaultValue={filter.sort}><option value="relevance">最相關</option><option value="latest">最新發布</option><option value="oldest">最早發布</option><option value="name">名稱排序</option></select></label><button className="auth-primary" type="submit">搜尋</button></form>
 <p className="search-help">空格分隔多個詞，雙引號保留完整詞組。原始族語拼寫不會被自動改寫。</p>
 {!q?<section className="auth-card"><h2>查詢條件無效</h2><p>請確認引號成對、方言與分類相容，以及關鍵字長度。</p><Link href="/search">重新搜尋</Link></section>:!result?<section className="auth-card" role="status"><h2>搜尋服務暫時無法使用</h2><Link href={"/search?"+searchQueryString(q)}>保留條件重試</Link></section>:<>
 <nav className="search-tabs" aria-label="搜尋結果分類"><Link aria-current={q.kind==="all"?"page":undefined} href={"/search?"+searchQueryString({...q,kind:"all",page:1})}>全部（{result.facets.reduce((n,x)=>n+x.count,0)}）</Link>{result.facets.map(f=><Link key={f.kind} aria-current={q.kind===f.kind?"page":undefined} href={"/search?"+searchQueryString({...q,kind:f.kind,dialect:f.kind==="language"?q.dialect:"all",page:1})}>{SEARCH_TYPES[f.kind]}（{f.count}）</Link>)}</nav>
 <div className="search-count" role="status">{result.total.toLocaleString("zh-TW")} 筆已發布結果 <Link href={"/search?"+searchQueryString({...q,kind:"all",dialect:"all",sort:"relevance",page:1})}>清除篩選</Link></div>
 {result.items.length?<section className="search-result-list" aria-label="搜尋結果">{result.items.map(item=><SearchResultItem key={item.kind+":"+item.id} item={item} terms={q.terms}/>)}</section>:<section className="auth-card"><h2>{result.total>0?"此頁沒有結果":"找不到符合條件的內容"}</h2><p>試著縮短關鍵字、使用其他已知名稱，或移除篩選條件。</p></section>}
 <nav className="language-pagination" aria-label="搜尋分頁">{q.page>1&&<Link href={"/search?"+searchQueryString({...q,page:q.page-1})}>上一頁</Link>}<span>第 {q.page} 頁／共 {Math.max(1,Math.ceil(result.total/q.limit))} 頁</span>{q.page*q.limit<result.total&&<Link href={"/search?"+searchQueryString({...q,page:q.page+1})}>下一頁</Link>}</nav></>}
 <p className="auth-note">目前索引涵蓋已建立的五種公開資料來源；媒體、社群、會員檔案及私人資料未列入。未核定記錄不會顯示。</p>
 </main>;
}
