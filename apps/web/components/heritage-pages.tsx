import {BookmarkButton} from "./bookmark-actions";
import {RelatedContent} from "./search-results";
import Link from "next/link";
import {notFound} from "next/navigation";
import {CULTURE_CATEGORIES,PLACE_CATEGORIES,parseHeritageQuery,heritageQueryString,isId,type HeritageKind} from "../../../packages/platform-contract/heritage.ts";
import {readHeritage,readHeritageClusters,readHeritageDetail} from "../lib/heritage-upstream";
import {heritageMapViewport} from "../lib/heritage-map";
import {HeritageMap} from "./heritage-map";
import {RightsNoticeView} from "./rights-notice";
import {HeritageReading} from "./heritage-reading";
const base=(k:HeritageKind)=>k==="culture"?"/culture":"/map";
const title=(k:HeritageKind)=>k==="culture"?"文化探索":"部落與地點";
const categories=(k:HeritageKind)=>k==="culture"?CULTURE_CATEGORIES:PLACE_CATEGORIES;
export async function HeritageList({kind,params}:{kind:HeritageKind;params:Record<string,string|string[]|undefined>}){
 const q=parseHeritageQuery(kind,Object.fromEntries(Object.entries(params).filter(([,v])=>v!==undefined))),filter=q??parseHeritageQuery(kind,{})!;
 const viewport=kind==="places"&&q?heritageMapViewport(q):null;
 const [data,clusters]=await Promise.all([
  q?readHeritage(kind,q):null,
  viewport?readHeritageClusters(viewport):null,
 ]);
 const cat=categories(kind) as Record<string,string>;
 const bbox=filter.bbox?new URLSearchParams(heritageQueryString(filter)).get("bbox"):null;
 return <main id="main" className="content editorial-page heritage-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / {title(kind)}</nav><div className="heritage-intro"><h1>{title(kind)}</h1><p>{kind==="culture"?"從已審閱的文化知識、部落差異及歷史脈絡開始探索。":"依核定的公開層級查閱部落及地理文化資料。未確認位置不以推測座標填補。"}</p></div>
 <form className="content-filter" action={base(kind)} method="get" role="search"><label>中文或族語<input type="search" name="q" maxLength={100} defaultValue={filter.q}/></label><label>分類<select name="category" defaultValue={filter.category}><option value="all">全部分類</option>{Object.entries(cat).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>{bbox&&<input type="hidden" name="bbox" value={bbox}/>}<button type="submit" className="auth-primary">查詢</button></form>
 {q&&viewport&&<HeritageMap query={q} viewport={viewport} result={clusters} items={data?.items??[]}/>}
 {kind==="places"&&<h2 id="place-results" tabIndex={-1}>{bbox?"目前範圍內的地點":"已公開地點清單"}</h2>}
 {!q?<p role="status">查詢條件無效。</p>:!data?<p role="status">目前無法取得已核定的資料。</p>:<><p role="status">{data.total.toLocaleString("zh-TW")} 筆已發布記錄</p>{data.items.length===0?<section className="auth-card"><h2>目前沒有符合條件的已公開資料</h2><p>研究候選及未核定位置不會顯示於公開查詢。</p><Link href={base(kind)}>清除篩選</Link></section>:<div className="heritage-grid">{data.items.map(x=><article key={x.id} className="heritage-record"><p className="eyebrow">{cat[x.category]}</p><h2><Link href={base(kind)+(kind==="culture"?"/article/":"/")+x.id}>{x.title}</Link></h2>{x.indigenousTitle&&<p lang="pyu">{x.indigenousTitle}</p>}<p>{x.summary}</p>{x.area&&<p>{x.area}</p>}{kind==="places"&&<p>{x.visibility==="precise"?"精確位置已核定":x.visibility==="approximate"?"僅公開概略區域":"不公開位置"}</p>}</article>)}</div>}<nav className="language-pagination" aria-label="結果分頁">{q.page>1&&<Link href={base(kind)+"?"+heritageQueryString({...q,page:q.page-1})}>上一頁</Link>}<span>第 {q.page} 頁／共 {Math.max(1,Math.ceil(data.total/q.limit))} 頁</span>{q.page*q.limit<data.total&&<Link href={base(kind)+"?"+heritageQueryString({...q,page:q.page+1})}>下一頁</Link>}</nav></>}
 </main>;
}
export async function HeritageDetail({kind,id}:{kind:HeritageKind;id:string}){
 if(!isId(id))notFound();const r=await readHeritageDetail(kind,id);if(r.status===404)notFound();if(!r.item)return <main id="main" className="content"><h1>無法取得已公開資料</h1><Link href={base(kind)}>返回清單</Link></main>;
 const x=r.item,cat=categories(kind) as Record<string,string>;
 return <main id="main" className="content editorial-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / <Link href={base(kind)}>{title(kind)}</Link></nav><article className="editorial-article"><header><p className="eyebrow">{cat[x.category]}</p><h1>{x.title}</h1>{x.indigenousTitle&&<p className="editorial-indigenous" lang="pyu">{x.indigenousTitle}</p>}<p className="editorial-summary">{x.summary}</p>{x.tribes.length>0&&<p>關聯部落：{x.tribes.join("、")}</p>}</header>{kind==="places"&&<section className="auth-card"><h2>公開位置</h2>{x.area&&<p>{x.area}</p>}{x.visibility==="content"?<p>不公開地理位置。</p>:x.visibility==="approximate"?<p>僅顯示核定概略區域，不提供定位或導航。</p>:<p>經核定的公開座標：{x.point?.[1]}, {x.point?.[0]}</p>}</section>}{kind==="culture"?<HeritageReading key={x.id} path={"/culture/article/"+x.id} title={x.title} hasBody={x.body.length>0}>{x.body.map((p,i)=><p key={i}>{p}</p>)}</HeritageReading>:<div className="editorial-body">{x.body.map((p,i)=><p key={i}>{p}</p>)}</div>}<RightsNoticeView notice={x.rights}/><BookmarkButton key={x.id} target={{kind,id:x.id}}/><RelatedContent kind={kind} id={x.id}/></article></main>;
}
