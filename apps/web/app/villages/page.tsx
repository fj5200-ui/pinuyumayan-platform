import Link from "next/link";
import {parseHeritageQuery,heritageQueryString} from "../../../../packages/platform-contract/heritage.ts";
import {readHeritage} from "../../lib/heritage-upstream";
import "../editorial.css";import "../heritage.css";
export const dynamic="force-dynamic";
export const metadata={title:"認識部落｜部落總覽"};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const sp=await searchParams;
 const params=Object.fromEntries(Object.entries(sp).filter(([,v])=>v!==undefined).map(([k,v])=>[k,Array.isArray(v)?v[0]:v]));
 const q=parseHeritageQuery("places",{...params,category:"village",limit:"20"});
 const filter=q??parseHeritageQuery("places",{category:"village"})!;
 const data=await readHeritage("places",filter);
 return <main id="main" className="content editorial-page heritage-page">
 <nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / <Link href="/map">部落地圖</Link> / 部落總覽</nav>
 <div className="heritage-intro"><h1>認識部落</h1><p>部落總覽與索引：以名稱、族語名稱及行政區搜尋。僅列已核定公開資料；未核定位置不以推測座標填補。</p></div>
 <form className="content-filter" action="/villages" method="get" role="search"><label>名稱、族語或行政區<input type="search" name="q" maxLength={100} defaultValue={filter.q}/></label><input type="hidden" name="category" value="village"/><button type="submit" className="auth-primary">查詢</button></form>
 {!q?<p role="status">查詢條件無效。</p>:!data?<p role="status">目前無法取得已核定的部落資料。</p>:<>
 {data.items.length===0?<section className="auth-card empty-state"><h2>目前沒有符合條件的已公開部落</h2><p>研究候選與未核定部落不會顯示於公開查詢。</p><Link href="/villages">清除篩選</Link></section>
 :<><p role="status">{data.total.toLocaleString("zh-TW")} 個已公開部落記錄</p><div className="heritage-grid">{data.items.map(x=><article key={x.id} className="heritage-record"><p className="eyebrow">部落</p><h2><Link href={"/map/"+x.id}>{x.title}</Link></h2>{x.indigenousTitle&&<p lang="pyu">{x.indigenousTitle}</p>}{x.area&&<p>{x.area}</p>}{x.visibility!=="precise"&&<p>{x.visibility==="approximate"?"僅公開概略區域":"不公開位置"}</p>}</article>)}</div></>}
 <nav className="language-pagination" aria-label="結果分頁">{q.page>1&&<Link href={"/villages?"+heritageQueryString({...q,page:q.page-1})}>上一頁</Link>}<span>第 {q.page} 頁／共 {Math.max(1,Math.ceil(data.total/q.limit))} 頁</span>{q.page*q.limit<data.total&&<Link href={"/villages?"+heritageQueryString({...q,page:q.page+1})}>下一頁</Link>}</nav></>}
 <div className="heritage-intro"><h2>地圖入口</h2><p>在部落地圖上查看核定點位、圖層與篩選。</p><p><Link href="/map">前往部落地圖</Link></p><p><Link href="/culture">前往文化探索</Link></p></div>
 </main>;
}
