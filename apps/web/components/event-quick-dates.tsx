import Link from "next/link";
import {eventQuickDateRanges,taipeiCalendarDay} from "../../../packages/platform-contract/calendar.ts";
import {queryString,type PublicQuery} from "../../../packages/platform-contract/content.ts";

const eventUrl=(query:PublicQuery,baseHref="/events")=>baseHref+"?"+queryString({...query,page:1});

export function EventQuickDates({query,baseHref="/events"}:{query:PublicQuery;baseHref?:string}){
 const today=taipeiCalendarDay();
 const year=Number(today.slice(0,4));
 const archive=baseHref==="/events/archive";
 const ranges=archive?Array.from({length:5},(_,i)=>({id:String(year-i),label:String(year-i)+" 年",from:(year-i)+"-01-01",to:(year-i)+"-12-31"})):eventQuickDateRanges(today);
 const selected=ranges.find(range=>range.from===query.from&&range.to===query.to);
 return <nav className="calendar-views calendar-filter-summary" aria-label={archive?"歷史活動年度篩選":"活動日期快速篩選"}>
  {ranges.map(({id,label,from,to})=><Link key={id} href={eventUrl({...query,from,to},baseHref)} prefetch={false}
   className="auth-secondary" aria-current={id===selected?.id?"page":undefined}>{label}</Link>)}
  {(query.from||query.to)&&<Link href={eventUrl({...query,from:null,to:null},baseHref)} prefetch={false}
   className="auth-secondary">清除日期</Link>}
 </nav>;
}
