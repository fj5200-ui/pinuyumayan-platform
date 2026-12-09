"use client";
import {useId,useRef,useState} from "react";
import Link from "next/link";
import {calendarHref,type CalendarQuery} from "../../../packages/platform-contract/calendar.ts";
import type {PublicItem} from "../../../packages/platform-contract/content.ts";
type FeedItem=Pick<PublicItem,"id"|"slug"|"payload">;
type Props={today:string;calendar:CalendarQuery;days:{date:string;count:number}[]|null;events:FeedItem[]|null;news:FeedItem[]|null;notices:FeedItem[]|null};
const tabs=[{key:"events",label:"近期活動",href:"/events",action:"查看全部活動"},{key:"news",label:"文化消息",href:"/news?category=culture",action:"查看全部消息"},{key:"notices",label:"站務公告",href:"/news?category=platform",action:"查看公告"}] as const;
export function HomeToday({today,calendar,days,...feeds}:Props){
 const id=useId(),[active,setActive]=useState(0),refs=useRef<(HTMLButtonElement|null)[]>([]);
 const current=tabs[active],items=feeds[current.key];
 const month=calendar.month,first=new Date(month+"-01T00:00:00Z"),offset=first.getUTCDay();
 const length=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
 const cells=Array.from({length:Math.ceil((offset+length)/7)*7},(_,i)=>i-offset+1);
 const counts=new Map(days?.map(x=>[x.date,x.count])??[]);
 return <section aria-labelledby={id+"-title"} className="portal-today-section">
 <div className="portal-section-head"><h2 id={id+"-title"}>今日卑南</h2><Link href="/events">全部活動</Link></div>
 <div className="portal-today-grid">
 <article className="portal-home-panel"><div className="portal-feed-tabs" role="tablist" aria-label="消息種類" onKeyDown={e=>{let next:number;if(e.key==="ArrowRight")next=(active+1)%tabs.length;else if(e.key==="ArrowLeft")next=(active+tabs.length-1)%tabs.length;else if(e.key==="Home")next=0;else if(e.key==="End")next=tabs.length-1;else return;e.preventDefault();setActive(next);refs.current[next]?.focus();}}>
 {tabs.map((t,i)=><button key={t.key} ref={el=>{refs.current[i]=el;}} type="button" role="tab" id={id+"-tab-"+i} aria-controls={id+"-panel-"+i} aria-selected={i===active} tabIndex={i===active?0:-1} onClick={()=>setActive(i)}>{t.label}</button>)}</div>
 {tabs.map((t,i)=><div key={t.key} id={id+"-panel-"+i} role="tabpanel" aria-labelledby={id+"-tab-"+i} hidden={i!==active} className="portal-feed-body" tabIndex={0}>{i===active&&<><h3>{current.label}</h3>{items===null?<p role="status">資料暫時無法載入。</p>:items.length===0?<p>目前沒有已發布的{current.label}。</p>:<ul className="portal-feed-list">{items.map(item=><li key={item.id}><Link href={(current.key==="events"?"/events/":"/news/")+item.slug}>{item.payload.title}</Link></li>)}</ul>}<Link className="portal-feed-action" href={current.href}>{current.action}</Link></>}</div>)}</article>
 <article className="portal-home-panel portal-calendar"><div className="portal-section-head"><h3>文化行事曆</h3><time dateTime={month}>{month.replace("-"," / ")}</time></div>
 <div className="portal-cal-grid" aria-label={month+" 文化行事曆"}>{["日","一","二","三","四","五","六"].map(d=><span key={d} className="cal-week">{d}</span>)}{cells.map((n,i)=>{if(n<1||n>length)return <span key={i} aria-hidden="true"/>;const day=month+"-"+String(n).padStart(2,"0"),count=counts.get(day);return <Link key={i} href={calendarHref(calendar,"month",day)} aria-current={day===today?"date":undefined} aria-label={day+(count===undefined?"，活動數暫時未知":"，"+count+" 項活動")}><span>{n}</span>{count!==undefined&&count>0&&<span className="portal-cal-dot" aria-hidden="true"/>}</Link>;})}</div>
 {days===null&&<p role="status" className="muted">活動資料暫時無法載入。</p>}
 <Link className="portal-feed-action" href={calendarHref(calendar)}>開啟完整日曆</Link></article></div></section>;
}
