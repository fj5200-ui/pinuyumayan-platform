import {EditorialBody} from "./editorial-body";
import {BookmarkButton} from "./bookmark-actions";
import {RelatedContent} from "./search-results";
import Link from "next/link";
import {notFound} from "next/navigation";
import {CATEGORIES,parsePublicQuery,queryString,isSlug,type Kind,type PublicItem,type PublicQuery} from "../../../packages/platform-contract/content.ts";
import {calendarLinkFilters} from "../../../packages/platform-contract/calendar.ts";
import {calendarEvent,googleCalendarLink} from "../../../packages/platform-contract/event-calendar-export.ts";
import {readContent,readContentDetail,readEventVillages} from "../lib/content-upstream";
import {EventVillageField,eventVillagePage} from "./event-village-field";
import {EventQuickDates} from "./event-quick-dates";
type ContentPageKind=Exclude<Kind,"knowledge">;
export const names={news:"最新消息",events:"活動消息"};
const eventNames:Record<string,string>={pending:"日期待確認",upcoming:"即將舉行",ongoing:"活動進行中",ended:"活動結束",postponed:"延期／改期",cancelled:"活動取消"};
const regNames:Record<string,string>={none:"無須報名",unconfigured:"報名資訊待確認", "not-open":"尚未開放",open:"開放報名",closed:"報名截止"};
const date=(s:string,withTime=false)=>new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",...(withTime?{hour:"2-digit",minute:"2-digit",hourCycle:"h23"}:{})}).format(new Date(s));
export function EventDates({item}:{item:PublicItem}){
 const e=item.payload.event;if(!e)return null;
 if(e.dateState==="pending")return <span>日期待確認</span>;
 return <span>{date(e.startsAt!,!e.allDay)}{e.allDay?" 至 "+date(new Date(Date.parse(e.endsAt!)-1).toISOString()):" – "+date(e.endsAt!,true)}{e.allDay?"（全天）":""}</span>;
}
export function ContentRow({item,heading:Heading="h2",continues=false}:{item:PublicItem;heading?:"h2"|"h4";continues?:boolean}){
 const p=item.payload;
 return <article className="content-list-row"><div className="content-row-main"><p className="eyebrow">{(CATEGORIES[item.kind] as Record<string,string>)[p.category]}{item.announcementActive?" · 重要公告":""}{item.featuredActive?" · 精選":""}</p><Heading className="content-list-title"><Link href={"/"+item.kind+"/"+item.slug}>{p.title}</Link></Heading>{p.indigenousTitle&&<p lang="pyu">{p.indigenousTitle}</p>}<p>{p.summary}</p>{item.kind==="events"&&<p>{continues&&<>跨日延續 · </>}<EventDates item={item}/> · {eventNames[item.eventState!]}</p>}</div><div className="content-row-meta"><span>{p.publisher}</span>{p.villageLabel&&<span>{p.villageLabel}</span>}{item.kind==="events"&&p.event?.place&&<span>{p.event.place}</span>}<time dateTime={item.publishedAt}>發布 {date(item.publishedAt)}</time></div></article>;
}
export async function ContentList({kind,searchParams,subscriptions,baseHref,fixedState,heading}:{kind:ContentPageKind;searchParams:Record<string,string|string[]|undefined>;subscriptions?:{rss:string;atom:string}|null;baseHref?:string;fixedState?:"ended";heading?:{title:string;description:string;parentHref?:string;parentLabel?:string}}){
 const base=baseHref??"/"+kind;
 const raw=Object.fromEntries(Object.entries(searchParams).filter(([,v])=>v!==undefined));
 const villagePage=kind==="events"?eventVillagePage(raw.villagePage):1;
 if(kind==="events")delete raw.villagePage;
 if(kind==="events"&&fixedState)raw.state=fixedState;
 const q=parsePublicQuery(kind,raw),filter=q??parsePublicQuery(kind,fixedState?{state:fixedState}:{})!;
 const [data,villages]=await Promise.all([q?readContent(q):null,q?.kind==="events"?readEventVillages(q,villagePage):null]);
 const listHref=base+"?"+queryString(filter);
 return <main id="main" className="content editorial-page"><div className="heading"><div><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link>{heading?.parentHref?<> / <Link href={heading.parentHref}>{heading.parentLabel}</Link></>:null} / {heading?.title??names[kind]}</nav><h1>{heading?.title??names[kind]}</h1><p>{heading?.description??(kind==="news"?"正式公告、部落資訊與文化報導。":"活動時間、地點、參與資訊及文化行事曆。")}</p></div>{kind==="events"&&<><Link className="auth-secondary" href={"/events/calendar?"+new URLSearchParams(calendarLinkFilters(filter))}>文化行事曆</Link>{base==="/events/archive"?<Link className="auth-secondary" href="/events">返回活動消息</Link>:<Link className="auth-secondary" href="/events/archive">歷史活動紀錄</Link>}</>}</div>
 {kind==="news"&&subscriptions&&<nav className="news-subscriptions" aria-label="最新消息訂閱"><span>使用閱讀器訂閱最新消息</span><a className="auth-secondary" href={subscriptions.rss} type="application/rss+xml">RSS</a><a className="auth-secondary" href={subscriptions.atom} type="application/atom+xml">Atom</a></nav>}
 {q?.kind==="events"&&<EventQuickDates query={q} baseHref={base}/>}
 <form action={base} method="get" role="search" className="content-filter"><label>搜尋<input type="search" name="q" maxLength={100} defaultValue={filter.q}/></label><label>分類<select name="category" defaultValue={filter.category}><option value="all">全部分類</option>{Object.entries(CATEGORIES[kind]).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>{kind==="events"&&<label>活動狀態<select name="state" defaultValue={filter.state} disabled={fixedState!==undefined}><option value="all">全部狀態</option>{Object.entries(eventNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
 {kind==="events"&&q&&<EventVillageField selected={q.village} result={villages} href={listHref}/>}
 <label>{kind==="news"?"發布日期起":"活動日期起"}<input key={filter.from??""} name="from" type="date" defaultValue={filter.from??""}/></label><label>日期迄<input key={filter.to??""} name="to" type="date" defaultValue={filter.to??""}/></label><label>排序<select name="sort" defaultValue={filter.sort}>{kind==="events"&&<option value="upcoming">活動時間</option>}<option value="latest">最新發布</option><option value="oldest">最早發布</option></select></label><button className="auth-primary" type="submit">查詢</button></form>
 {q?.village&&<nav className="calendar-views calendar-filter-summary" aria-label="已套用的部落篩選"><Link className="auth-secondary" href={base+"?"+queryString({...q,page:1,village:undefined})}>移除部落 {q.village}</Link></nav>}
 {!q?<p role="status">查詢條件無效，請調整日期或篩選。</p>:!data?<p role="status">目前無法取得已發布的內容，請稍後重新整理。</p>:<><div className="content-results-count" role="status">{data.total.toLocaleString("zh-TW")} 筆符合條件的已發布內容</div>{data.items.length===0?<section className="auth-card"><h2>目前沒有符合條件的公開內容</h2><p>尚未發布的草稿、待核定文化資料及不開放參與的活動不會顯示。</p><Link href={base}>清除篩選</Link></section>:<div className="content-editorial-list">{data.items.map(item=><ContentRow key={item.id} item={item}/>)}</div>}<nav className="language-pagination" aria-label="結果分頁">{q.page>1&&<Link href={base+"?"+queryString({...q,page:q.page-1})}>上一頁</Link>}<span>第 {q.page} 頁／共 {Math.max(1,Math.ceil(data.total/q.limit))} 頁</span>{q.page*q.limit<data.total&&<Link href={base+"?"+queryString({...q,page:q.page+1})}>下一頁</Link>}</nav></>}
 </main>;
}
export async function ContentDetail({kind,slug}:{kind:ContentPageKind;slug:string}){
 if(!isSlug(slug))notFound();const r=await readContentDetail(kind,slug);if(r.status===404)notFound();if(!r.item)return <main id="main" className="content"><h1>暫時無法取得內容</h1><Link href={"/"+kind}>返回{names[kind]}</Link></main>;
 const item=r.item,p=item.payload,e=p.event;
 const exportEvent=calendarEvent(item);
 return <main id="main" className="content editorial-page"><nav className="crumb" aria-label="目前位置"><Link href="/">首頁</Link> / <Link href={"/"+kind}>{names[kind]}</Link></nav><article className="editorial-article"><header><p className="eyebrow">{(CATEGORIES[kind] as Record<string,string>)[p.category]}</p><h1>{p.title}</h1>{p.indigenousTitle&&<p lang="pyu" className="editorial-indigenous">{p.indigenousTitle}</p>}<p className="editorial-meta">{p.publisher} · <time dateTime={item.publishedAt}>{date(item.publishedAt,true)}</time> · 版本 {item.revision}</p>{item.announcementActive&&<p className="editorial-notice">重要公告（目前有效）</p>}<p className="editorial-summary">{p.summary}</p></header>
 {e&&<section className="auth-card event-facts"><h2>活動資訊</h2><dl><dt>舉行狀態</dt><dd>{eventNames[item.eventState!]}</dd><dt>日期及時間</dt><dd><EventDates item={item}/></dd><dt>主辦單位</dt><dd>{e.organizer}</dd><dt>活動地點</dt><dd>{e.locationVisibility==="withheld"?"地點未公開":e.place??"地點待確認"}</dd><dt>參與須知</dt><dd>{e.participationNotes||"請依主辦單位公告"}</dd>{e.recordingNotes&&<><dt>攝影與錄音限制</dt><dd>{e.recordingNotes}</dd></>}<dt>報名</dt><dd>{regNames[item.registrationState!]}{e.registrationMode==="external"&&item.registrationState==="open"&&e.registrationUrl&&<p><a href={e.registrationUrl} rel="noopener noreferrer">前往主辦單位正式報名頁</a></p>}</dd></dl></section>}
 {exportEvent&&<nav className="calendar-views" aria-label="匯出活動行事曆">
  <a className="auth-secondary" href={"/events/"+item.slug+"/calendar.ics"}>下載活動（ICS）</a>
  <a className="auth-secondary" href={googleCalendarLink(exportEvent)} rel="noopener noreferrer">加入 Google 日曆</a>
 </nav>}
 <EditorialBody blocks={p.blocks}/>
 <section className="editorial-source"><h2>來源及授權</h2><p>{p.sourceName}</p>{p.sourceUrl&&<p><a href={p.sourceUrl} rel="noopener noreferrer">原始來源</a></p>}<p>{p.license}</p>{item.updatedAt!==item.publishedAt&&<p>內容版本建立：{date(item.updatedAt,true)}</p>}</section><BookmarkButton key={item.id} target={{kind,id:item.id}}/><RelatedContent kind={kind} id={item.id}/></article></main>;
}
