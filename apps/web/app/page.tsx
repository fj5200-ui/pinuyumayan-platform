import type {Metadata} from "next";
import Link from "next/link";
import {homePageData} from "../lib/home-upstream";
import {QUICK_ENTRIES} from "../../../packages/platform-contract/home.ts";
import {HomeGallery} from "../components/home-gallery";
import "./home.css";
import {readLanguage} from "../lib/language-upstream";
import {parseLanguageQuery} from "../../../packages/platform-contract/language.ts";
import {mediaEnabled,readMediaCatalog} from "../lib/media-upstream";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"卑南族文化綜合平台｜首頁"};
const formatDay=()=>{const f=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"long",day:"numeric",weekday:"long"});return f.format(new Date());};
export default async function HomePage(){
 const [{config,revision,items,preview,publicAssetCount},media,language]=await Promise.all([homePageData(),mediaEnabled()?readMediaCatalog():Promise.resolve(null),readLanguage(parseLanguageQuery({limit:"1"})!)]);
 const entries=config.quickEntryIds.map(id=>QUICK_ENTRIES.find(x=>x[0]===id)!);
 const enabled=(id:string)=>config.sections.some(s=>s.id===id&&s.enabled);
 return <main id="main" className="portal">
 {revision===null&&<div className="home-notice" role="status">尚未取得已發布首頁配置，目前使用安全預設。</div>}
 <HomeGallery title={config.title} summary={config.summary} items={items} preview={preview}/>
 <div className="portal-main">
 <nav aria-label="首頁快速入口" className="portal-quick-section"><div className="portal-section-head"><div><h2>探索文化入口</h2><p>依正式規劃保留八大功能入口。</p></div></div>
 <div className="portal-quick">{entries.map(([id,label,summary,icon])=>{const content=<><span className="portal-icon" style={{maskImage:"url('/pds/home/"+icon+".svg')"}} aria-hidden="true"/><div><h3>{label}</h3><p>{summary}</p><small>{id==="web-media"&&media?"私有語音交付驗證":id==="web-learn"&&language?"族語辭典與來源查詢":"業務接線尚未驗證"}</small></div></>;return id==="web-learn"&&language?<Link href="/learn" className="portal-tile" key={id} data-route={id}>{content}</Link>:id==="web-media"&&media?<Link href="/media" className="portal-tile" key={id} data-route={id}>{content}</Link>:<div className="portal-tile" key={id} data-route={id}>{content}</div>;})}</div></nav>
 {enabled("today")&&<section className="portal-today" aria-labelledby="today-title"><div><p className="eyebrow">台灣時間</p><h2 id="today-title">今日卑南</h2><time>{formatDay()}</time></div><div><p>尚未接入已發布的活動及文化歲時資料。</p><p className="muted">目前不顯示未核定活動或文化內容。</p></div></section>}
 {enabled("services")&&<section className="portal-services" aria-labelledby="service-title"><div className="portal-section-head"><div><h2 id="service-title">平台服務</h2><p>已可操作的共用服務。</p></div></div><div className="portal-service-links"><Link href="/support/status">服務狀態 <span aria-hidden="true">↗</span></Link><Link href="/preferences/appearance">外觀與閱讀 <span aria-hidden="true">↗</span></Link></div></section>}
 <p className="home-build-note">首頁配置 {revision===null?"尚未確認":"版本 "+revision} · 已取得公開主視覺 {publicAssetCount} 張。未發布的業務區塊不以假內容填充。</p>
 </div></main>;
}
