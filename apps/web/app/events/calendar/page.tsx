import Link from "next/link";
import {isDay} from "../../../../../packages/platform-contract/content.ts";
import {readCalendar,readContent} from "../../../lib/content-upstream";
import {parsePublicQuery} from "../../../../../packages/platform-contract/content.ts";
import {ContentRow} from "../../../components/content-pages";
import "../../editorial.css";
export const dynamic="force-dynamic";
function shift(month:string,n:number){const d=new Date(month+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);}
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const q=await searchParams,today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),candidate=q.month,month=typeof candidate==="string"&&isDay(candidate+"-01")?candidate:today.slice(0,7);
 const day=typeof q.day==="string"&&isDay(q.day)&&q.day.startsWith(month+"-")?q.day:today.startsWith(month+"-")?today:month+"-01";
 const filter=parsePublicQuery("events",{from:day,to:day,limit:"50"})!;
 const [days,agenda]=await Promise.all([readCalendar(month),readContent(filter)]);
 const pad=new Date(month+"-01T00:00:00Z").getUTCDay();
 return <main id="main" className="content editorial-page"><nav className="crumb" aria-label="目前位置"><Link href="/events">活動消息</Link> / 文化行事曆</nav><h1>文化行事曆</h1><p>以台灣時間呈現已核定且可公開的活動日期。日期待確認的活動另於活動清單顯示。</p><section className="auth-card event-calendar"><div className="calendar-head"><Link href={"/events/calendar?month="+shift(month,-1)} aria-label="上個月">上一月</Link><h2>{month.slice(0,4)} 年 {Number(month.slice(5))} 月</h2><Link href={"/events/calendar?month="+shift(month,1)} aria-label="下個月">下一月</Link><Link href="/events/calendar">今天</Link></div>{!days?<p role="status">暫時無法取得行事曆資料。</p>:<div className="calendar-grid">{["日","一","二","三","四","五","六"].map(w=><div className="calendar-weekday" key={w}>{w}</div>)}{Array.from({length:pad},(_,i)=><div key={"blank"+i}/>)}{days.map(d=><Link key={d.date} href={"/events/calendar?month="+month+"&day="+d.date} aria-current={d.date===day?"date":undefined} aria-label={d.date+"，"+d.count+" 項活動"}><strong>{Number(d.date.slice(8))}</strong>{d.count>0&&<small>{d.count} 項</small>}</Link>)}</div>}</section><section><h2>{day} 活動議程</h2>{!agenda?<p role="status">無法取得選定日期的活動。</p>:agenda.total===0?<p>當日沒有已發布活動。</p>:<><div className="content-editorial-list">{agenda.items.map(x=><ContentRow key={x.id} item={x}/>)}</div>{agenda.total>agenda.items.length&&<Link href={"/events?from="+day+"&to="+day}>查看當日全部 {agenda.total} 項活動</Link>}</>}</section></main>;
}
