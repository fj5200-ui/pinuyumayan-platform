import {readSearch} from "../lib/search-upstream";
import {parseSearchQuery} from "../../../packages/platform-contract/search.ts";
import type {Metadata} from "next";
import Link from "next/link";
import {homePageData} from "../lib/home-upstream";
import {QUICK_ENTRIES} from "../../../packages/platform-contract/home.ts";
import {HomeGallery} from "../components/home-gallery";
import "./home.css";
import {readHeritage} from "../lib/heritage-upstream";
import {parseHeritageQuery} from "../../../packages/platform-contract/heritage.ts";
import {readContent} from "../lib/content-upstream";
import {parsePublicQuery} from "../../../packages/platform-contract/content.ts";
import {readLanguage} from "../lib/language-upstream";
import {parseLanguageQuery} from "../../../packages/platform-contract/language.ts";
import {mediaEnabled,readMediaCatalog} from "../lib/media-upstream";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"卑南族文化綜合平台｜首頁"};
const formatDay=()=>{const f=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"long",day:"numeric",weekday:"long"});return f.format(new Date());};
export default async function HomePage(){
 const [{config,revision,items,preview,publicAssetCount},media,language,news,events,culture,places,discovery]=await Promise.all([homePageData(),mediaEnabled()?readMediaCatalog():Promise.resolve(null),readLanguage(parseLanguageQuery({limit:"1"})!),readContent(parsePublicQuery("news",{limit:"3"})!),readContent(parsePublicQuery("events",{limit:"3",state:"upcoming"})!),readHeritage("culture",parseHeritageQuery("culture",{limit:"3"})!),readHeritage("places",parseHeritageQuery("places",{limit:"3"})!),readSearch(parseSearchQuery({sort:"latest",limit:"3"})!)]);
 const entries=config.quickEntryIds.map(id=>QUICK_ENTRIES.find(x=>x[0]===id)!);
 const enabled=(id:string)=>config.sections.some(s=>s.id===id&&s.enabled);
 return <main id="main" className="portal">
 {revision===null&&<div className="home-notice" role="status">尚未取得已發布首頁配置，目前使用安全預設。</div>}
 <HomeGallery title={config.title} summary={config.summary} items={items} preview={preview}/>
 <div className="portal-main">
 <nav aria-label="首頁快速入口" className="portal-quick-section"><div className="portal-section-head"><div><h2>探索文化入口</h2><p>依正式規劃保留八大功能入口。</p></div></div>
 <div className="portal-quick">{entries.map(([id,label,summary,icon])=>{const content=<><span className="portal-icon" style={{maskImage:"url('/pds/home/"+icon+".svg')"}} aria-hidden="true"/><div><h3>{label}</h3><p>{summary}</p><small>{id==="web-media"&&media?"私有語音交付驗證":id==="web-learn"&&language?"族語辭典與來源查詢":id==="web-news"&&news?"查閱已發布消息":id==="web-events"&&events?"查閱活動與行事曆":id==="web-culture"&&culture?"查閱已發布文化內容":id==="web-map"&&places?"查閱已核定公開地點":id==="web-villages"?"部落總覽與地圖入口":id==="web-community"?"會員交流與審核":"業務接線尚未驗證"}</small></div></>;return id==="web-community"?<Link href="/community" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-villages"?<Link href="/villages" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-culture"&&culture?<Link href="/culture" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-map"&&places?<Link href="/map" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-news"&&news?<Link href="/news" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-events"&&events?<Link href="/events" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-learn"&&language?<Link href="/learn" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-media"&&media?<Link href="/media" className="portal-tile" key={id} data-route={id}>{content}</Link>:<div className="portal-tile" key={id} data-route={id}>{content}</div>;})}</div></nav>
 {enabled("today")&&<section className="portal-today" aria-labelledby="today-title"><div><p className="eyebrow">台灣時間</p><h2 id="today-title">今日卑南</h2><time>{formatDay()}</time></div><div><p>{events?events.items.length? "近期活動已發布，可於下方查看。":"目前沒有已發布的近期活動。":"尚未取得有效活動資料。"}</p><p className="muted">目前不顯示未核定活動或文化內容。</p></div></section>}
 {enabled("news")&&news&&news.items.length>0&&<section><div className="portal-section-head"><h2>最新消息</h2><Link href="/news">查看全部</Link></div><div className="portal-service-links">{news.items.map(x=><Link key={x.id} href={"/news/"+x.slug}>{x.payload.title}</Link>)}</div></section>}
 {enabled("today")&&events&&events.items.length>0&&<section><div className="portal-section-head"><h2>近期活動</h2><Link href="/events/calendar">文化行事曆</Link></div><div className="portal-service-links">{events.items.map(x=><Link key={x.id} href={"/events/"+x.slug}>{x.payload.title}</Link>)}</div></section>}
 {enabled("personalized")&&discovery&&discovery.items.length>0&&<section><div className="portal-section-head"><h2>近期公開內容</h2><Link href="/discover">內容發現</Link></div><p>依發布時間呈現，未使用個人行為排序。</p></section>}
 {enabled("services")&&<section className="portal-services" aria-labelledby="service-title"><div className="portal-section-head"><div><h2 id="service-title">平台服務</h2><p>已可操作的共用服務。</p></div></div><div className="portal-service-links"><Link href="/support/status">服務狀態 <span aria-hidden="true">↗</span></Link><Link href="/preferences/appearance">外觀與閱讀 <span aria-hidden="true">↗</span></Link></div></section>}
 <p className="home-build-note">首頁配置 {revision===null?"尚未確認":"版本 "+revision} · 已取得公開主視覺 {publicAssetCount} 張。未發布的業務區塊不以假內容填充。</p>
 </div></main>;
}
