import Link from "next/link";
import {calendarAgendaDays,type CalendarQuery} from "../../../packages/platform-contract/calendar.ts";
import {queryString,type PublicResult} from "../../../packages/platform-contract/content.ts";
import {ContentRow} from "./content-pages";

export function CalendarAgenda({query,result}:{query:CalendarQuery;result:PublicResult|null}){
 const grouped=query.view!=="month"&&result?calendarAgendaDays(query.week,result.items):undefined;
 const selectedDayId=query.view==="week"?"agenda-"+query.day:undefined;
 const visibleDays=grouped&&query.view==="week"?query.week.flatMap(day=>{
  const group=grouped.find(entry=>entry.day===day);
  return group?[group]:day===query.day?[{day,entries:[]}]:[];
 }):grouped;
 const label=query.view==="month"?query.day:`${query.from} 至 ${query.to}`;
 return <section aria-labelledby="calendar-agenda-title">
  <h2 id="calendar-agenda-title">{label} 活動議程</h2>
  {!result||visibleDays===null?<p id={selectedDayId} role="status">無法取得選定期間的活動。</p>:
   result.total===0?<p id={selectedDayId}>此期間沒有符合條件的已發布活動。</p>:<>
    <p role="status">{result.total} 項符合條件的活動{result.total>result.items.length&&`，顯示前 ${result.items.length} 項`}</p>
    {visibleDays?<div className="calendar-agenda-days">{visibleDays.map(({day,entries})=><section key={day} aria-labelledby={`agenda-${day}`}>
     <h3 id={`agenda-${day}`} tabIndex={selectedDayId===`agenda-${day}`?-1:undefined} aria-current={selectedDayId===`agenda-${day}`?"date":undefined}>
      <time dateTime={day}>{day}</time>
     </h3>
     {entries.length===0?<p>{result.total>result.items.length?"目前顯示的活動中，這一天沒有符合條件的活動。":"這一天沒有符合條件的活動。"}</p>:
      <div className="content-editorial-list">{entries.map(({item,continues})=><ContentRow key={item.id} item={item} heading="h4" continues={continues}/>)}</div>}
    </section>)}</div>:
    <div className="content-editorial-list">{result.items.map(item=><ContentRow key={item.id} item={item}/>)}</div>}
    {result.total>result.items.length&&<Link href={"/events?"+queryString({...query.filter,page:1,limit:20})}>查看全部 {result.total} 項活動</Link>}
   </>}
 </section>;
}
