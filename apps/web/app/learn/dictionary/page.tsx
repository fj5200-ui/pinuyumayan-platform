import Link from "next/link";
import {readLanguage,languageScope} from "../../../lib/language-upstream";
import {LanguageSearch} from "../../../components/language-search";
import {DIALECT_NAMES,parseLanguageQuery,queryString} from "../../../../../packages/platform-contract/language.ts";
import "../language.css";
export const dynamic="force-dynamic";
export const metadata={title:"族語辭典與語料查詢"};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const params=Object.fromEntries(Object.entries(await searchParams).filter(([,v])=>v!==undefined));
 const query=parseLanguageQuery(params),data=query?await readLanguage(query):null;
 return <main id="main" className="content language-page"><div><nav className="crumb" aria-label="目前位置"><Link href="/learn">族語學習</Link> / 辭典</nav><h1>族語辭典與語料查詢</h1>{languageScope()==="validation"&&<p className="language-notice">來源語料隔離驗證 · 待權利與文化核定</p>}</div><LanguageSearch query={query??parseLanguageQuery({})!}/>
 {!query?<p role="status">查詢條件無效，請重新輸入。</p>:!data?<p role="status">語料服務暫時無法使用。</p>:<><div role="status" className="language-results-head"><strong>{data.total.toLocaleString("zh-TW")} 筆符合的來源記錄</strong><span>第 {data.page} 頁</span></div>
 {data.items.length===0?<section className="auth-card"><h2>沒有符合條件的記錄</h2><p>可調整方言、來源或關鍵字。未核定語料不會出現在正式公開結果。</p><Link href="/learn/dictionary">清除篩選</Link></section>:<div className="language-results">{data.items.map(x=><article className="language-record" key={x.id}><div className="language-record-main"><Link href={"/learn/dictionary/"+x.id}><h2 lang="pyu">{x.original}</h2></Link><p>{x.zh.join("；")}</p>{x.standard!==x.original&&<small>標準拼寫：{x.standard}</small>}</div><div className="language-record-meta"><span>{DIALECT_NAMES[x.dialect]}方言</span><small>{x.source==="ilrdf"?"ILRDF 辭典":"E 樂園學習詞表"}</small><small>{x.audioReferences?"有來源音訊索引 · 播放尚待逐筆核對":"無來源音訊索引"}</small></div></article>)}</div>}
 <nav className="language-pagination" aria-label="結果分頁">{query.page>1&&<Link href={"/learn/dictionary?"+queryString({...query,page:query.page-1})}>上一頁</Link>}<span>第 {query.page} 頁／共 {Math.max(1,Math.ceil(data.total/query.limit))} 頁</span>{query.page*query.limit<data.total&&<Link href={"/learn/dictionary?"+queryString({...query,page:query.page+1})}>下一頁</Link>}</nav></>}
 </main>;
}
