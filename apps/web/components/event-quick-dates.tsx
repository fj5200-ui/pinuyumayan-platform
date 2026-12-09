import Link from "next/link";
import {eventQuickDateRanges,taipeiCalendarDay} from "../../../packages/platform-contract/calendar.ts";
import {queryString,type PublicQuery} from "../../../packages/platform-contract/content.ts";

const eventUrl=(query:PublicQuery,baseHref="/events")=>baseHref+"?"+queryString({...query,page:1});

export function EventQuickDates({query,baseHref="/events"}:{query:PublicQuery;baseHref?:string}){
 const ranges=eventQuickDateRanges(taipeiCalendarDay());
 const selected=ranges.find(range=>range.from===query.from&&range.to===query.to);
 return <nav className="calendar-views calendar-filter-summary" aria-label="活動日期快速篩選">
  {ranges.map(({id,label,from,to})=><Link key={id} href={eventUrl({...query,from,to},baseHref)} prefetch={false}
   className="auth-secondary" aria-current={id===selected?.id?"page":undefined}>{label}</Link>)}
  {(query.from||query.to)&&<Link href={eventUrl({...query,from:null,to:null},baseHref)} prefetch={false}
   className="auth-secondary">清除日期</Link>}
 </nav>;
}
