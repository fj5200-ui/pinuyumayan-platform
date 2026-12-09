import Link from "next/link";
import {CULTURE_CATEGORIES,type HeritageKind,type HeritageResult} from "../../../packages/platform-contract/heritage.ts";

/** V2.9 web-home: culture and village discovery. Only validated public API results enter cards. */
export function HomeHeritage({kind,result}:{kind:HeritageKind;result:HeritageResult|null}){
 const culture=kind==="culture",id=culture?"home-culture":"home-villages";
 const items=result?.items??[];
 return <section className="portal-discovery" aria-labelledby={id}>
  <div className="portal-section-head"><h2 id={id}>{culture?"文化主題策展":"部落探索"}</h2><Link href={culture?"/culture":"/villages"}>{culture?"所有文化內容":"認識部落"}</Link></div>
  {culture?<nav className="portal-category-links" aria-label="文化分類">{Object.entries(CULTURE_CATEGORIES).map(([key,label])=><Link key={key} href={"/culture?category="+encodeURIComponent(key)}>{label}</Link>)}</nav>:<p><Link className="portal-feed-action" href="/map">前往部落地圖</Link></p>}
  {items.length>0?<div className={culture?"portal-culture-cards":"portal-village-cards"}>{items.map(item=><article className="portal-discovery-card" key={item.id}><h3><Link href={culture?"/culture/article/"+item.id:"/map/"+item.id}>{item.title}</Link></h3>{item.indigenousTitle&&<p lang="pyu">{item.indigenousTitle}</p>}{culture?<p>{item.summary}</p>:item.area&&<p>{item.area}</p>}</article>)}</div>:<p className="muted" role="status">{result?"目前尚無已發布資料。":"目前無法取得資料，請稍後再試。"}</p>}
 </section>;
}
