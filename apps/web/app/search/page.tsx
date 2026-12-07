import Link from "next/link";
import {parseSearchQuery,searchQueryString,SEARCH_TYPES} from "../../../../packages/platform-contract/search.ts";
import {SearchFilters} from "../../components/search-filters";
import {readSearch} from "../../lib/search-upstream";
import {SearchResultItem} from "../../components/search-results";
export const dynamic="force-dynamic";
export const metadata={title:"全站搜尋",robots:{index:false,follow:false}};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const params=Object.fromEntries(Object.entries(await searchParams).filter(([,v])=>v!==undefined)),q=parseSearchQuery(params),filter=q??parseSearchQuery({})!;
 const result=q?await readSearch(q):null;
 return <main id="main" className="content search-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / 搜尋</nav><h1>全站搜尋</h1>
 <SearchFilters key={searchQueryString(filter)} initial={filter}/>
 {!q?<section className="auth-card"><h2>查詢條件無效</h2><p>請確認引號成對、方言與分類相容，以及關鍵字長度。</p><Link href="/search">重新搜尋</Link></section>:!result?<section className="auth-card" role="status"><h2>搜尋服務暫時無法使用</h2><Link href={"/search?"+searchQueryString(q)}>保留條件重試</Link></section>:<>
 <nav className="search-tabs" aria-label="搜尋結果分類"><Link aria-current={q.kind==="all"?"page":undefined} href={"/search?"+searchQueryString({...q,kind:"all",page:1})}>全部（{result.facets.reduce((n,x)=>n+x.count,0)}）</Link>{result.facets.map(f=><Link key={f.kind} aria-current={q.kind===f.kind?"page":undefined} href={"/search?"+searchQueryString({...q,kind:f.kind,dialect:f.kind==="language"?q.dialect:"all",page:1})}>{SEARCH_TYPES[f.kind]}{q.dialect!=="all"&&f.kind!=="language"?"（清除方言）":"（"+f.count+"）"}</Link>)}</nav>
 <div className="search-count" role="status">{result.total.toLocaleString("zh-TW")} 筆已發布結果 <Link href={"/search?"+searchQueryString({...q,kind:"all",dialect:"all",sort:"relevance",page:1})}>清除篩選</Link></div>
 {result.items.length?<section className="search-result-list" aria-label="搜尋結果">{result.items.map(item=><SearchResultItem key={item.kind+":"+item.id} item={item} terms={q.terms}/>)}</section>:<section className="auth-card"><h2>{result.total>0?"此頁沒有結果":"找不到符合條件的內容"}</h2><p>試著縮短關鍵字、使用其他已知名稱，或移除篩選條件。</p></section>}
 <nav className="language-pagination" aria-label="搜尋分頁">{q.page>1&&<Link href={"/search?"+searchQueryString({...q,page:q.page-1})}>上一頁</Link>}<span>第 {q.page} 頁／共 {Math.max(1,Math.ceil(result.total/q.limit))} 頁</span>{q.page*q.limit<result.total&&<Link href={"/search?"+searchQueryString({...q,page:q.page+1})}>下一頁</Link>}</nav></>}
 <p className="auth-note">目前可搜尋 {Object.keys(SEARCH_TYPES).length} 種已公開發布的內容類型。</p>
 </main>;
}
