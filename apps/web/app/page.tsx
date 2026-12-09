import {readSearch} from "../lib/search-upstream";
import {parseSearchQuery} from "../../../packages/platform-contract/search.ts";
import type {Metadata} from "next";
import Link from "next/link";
import {homePageData} from "../lib/home-upstream";
import {QUICK_ENTRIES} from "../../../packages/platform-contract/home.ts";
import {HomeGallery} from "../components/home-gallery";
import "./home.css";
import {readContent,readCalendar} from "../lib/content-upstream";
import {calendarQuery,taipeiCalendarDay} from "../../../packages/platform-contract/calendar.ts";
import {readHeritage} from "../lib/heritage-upstream";
import {parseHeritageQuery} from "../../../packages/platform-contract/heritage.ts";
import {HomeHeritage} from "../components/home-heritage";
import {HomeToday} from "../components/home-today";
import {parsePublicQuery} from "../../../packages/platform-contract/content.ts";
import {mediaEnabled,readMediaCatalog} from "../lib/media-upstream";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"卑南族文化綜合平台｜首頁"};
const quickRoutes={"web-culture":"/culture","web-villages":"/villages","web-map":"/map","web-learn":"/learn","web-events":"/events","web-news":"/news","web-media":"/media","web-community":"/community"} as const;
export default async function HomePage(){
 const today=taipeiCalendarDay(),calendar=calendarQuery({},today)!;
 const [{config,revision,items,preview},media,news,events,culturalNews,notices,days,discovery,culture,villages]=await Promise.all([homePageData(),mediaEnabled()?readMediaCatalog():Promise.resolve(null),readContent(parsePublicQuery("news",{limit:"3"})!),readContent(parsePublicQuery("events",{limit:"3",state:"upcoming",sort:"upcoming"})!),readContent(parsePublicQuery("news",{category:"culture",limit:"3"})!),readContent(parsePublicQuery("news",{category:"platform",limit:"3"})!),readCalendar(calendar.month,calendar.filter),readSearch(parseSearchQuery({sort:"latest",limit:"3"})!),readHeritage("culture",parseHeritageQuery("culture",{limit:"3"})!),readHeritage("places",parseHeritageQuery("places",{category:"village",limit:"10"})!)]);
 const entries=config.quickEntryIds.map(id=>QUICK_ENTRIES.find(x=>x[0]===id)!);
 const enabled=(id:string)=>config.sections.some(s=>s.id===id&&s.enabled);
 return <main id="main" className="portal">
 {revision===null&&<div className="home-notice" role="status">首頁配置暫時無法更新。</div>}
 <HomeGallery title={config.title} summary={config.summary} items={items} preview={preview}/>
 <div className="portal-main">
 <nav aria-label="首頁快速入口" className="portal-quick-section"><div className="portal-section-head"><div><h2>探索文化入口</h2><p>直接前往各項平台服務</p></div></div>
 <div className="portal-quick">{entries.map(([id,label,summary,icon])=>{const content=<><span className="portal-icon-pair" aria-hidden="true"><img className="portal-icon-light" src={"/pds/v29/home/light/"+icon+".svg"} alt="" width="43" height="43"/><img className="portal-icon-dark" src={"/pds/v29/home/dark/"+icon+".svg"} alt="" width="43" height="43"/></span><strong>{label}</strong><small>{summary}</small></>;return id==="web-media"&&!media?<div className="portal-tile" key={id} data-route={id} aria-disabled="true" title="影音服務尚未開放">{content}<span className="portal-tile-unavailable">尚未開放</span></div>:<Link href={quickRoutes[id]} className="portal-tile" key={id} data-route={id}>{content}</Link>;})}</div></nav>
 {enabled("today")&&<HomeToday today={today} calendar={calendar} days={days} events={events?.items??null} news={culturalNews?.items??null} notices={notices?.items??null}/>}
 {enabled("culture")&&<HomeHeritage kind="culture" result={culture}/>}
 {enabled("villages")&&<HomeHeritage kind="places" result={villages}/>}
 {enabled("news")&&news&&news.items.length>0&&<section><div className="portal-section-head"><h2>最新消息</h2><Link href="/news">查看全部</Link></div><div className="portal-service-links">{news.items.map(x=><Link key={x.id} href={"/news/"+x.slug}>{x.payload.title}</Link>)}</div></section>}
 {enabled("today")&&events&&events.items.length>0&&<section><div className="portal-section-head"><h2>近期活動</h2><Link href="/events/calendar">文化行事曆</Link></div><div className="portal-service-links">{events.items.map(x=><Link key={x.id} href={"/events/"+x.slug}>{x.payload.title}</Link>)}</div></section>}
 {enabled("personalized")&&discovery&&discovery.items.length>0&&<section><div className="portal-section-head"><h2>近期公開內容</h2><Link href="/discover">內容發現</Link></div><p>依發布時間呈現，未使用個人行為排序。</p></section>}
 {enabled("services")&&<section className="portal-services" aria-labelledby="service-title"><div className="portal-section-head"><div><h2 id="service-title">平台服務</h2><p>已可操作的共用服務。</p></div></div><div className="portal-service-links"><Link href="/support/status">服務狀態 <span aria-hidden="true">↗</span></Link><Link href="/preferences/appearance">外觀與閱讀 <span aria-hidden="true">↗</span></Link></div></section>}
 </div></main>;
}
