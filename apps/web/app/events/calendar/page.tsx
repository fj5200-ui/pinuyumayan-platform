import Link from "next/link";
import {calendarQuery,calendarHref,calendarMonths,calendarPeriodFilter,shiftCalendarDay,shiftCalendarMonth,type CalendarView} from "../../../../../packages/platform-contract/calendar.ts";
import {calendarExportHref} from "../../../../../packages/platform-contract/event-calendar-export.ts";
import {CATEGORIES,queryString} from "../../../../../packages/platform-contract/content.ts";
import {readCalendar,readContent,readEventVillages} from "../../../lib/content-upstream";
import {ContentRow} from "../../../components/content-pages";
import {EventVillageField,eventVillagePage} from "../../../components/event-village-field";
import "../../editorial.css";
export const dynamic="force-dynamic";
const weekdays=["日","一","二","三","四","五","六"];
const views:{id:CalendarView;label:string}[]=[{id:"month",label:"月曆"},{id:"week",label:"週曆"},{id:"agenda",label:"議程"}];
const states={all:"全部狀態",pending:"日期待確認",upcoming:"即將舉行",ongoing:"活動進行中",ended:"活動結束",postponed:"延期／改期",cancelled:"活動取消"};
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const {villagePage,...raw}=Object.fromEntries(Object.entries(await searchParams).filter(([,v])=>v!==undefined));
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),q=calendarQuery(raw,today);
 if(!q)return <main id="main" className="content editorial-page"><h1>文化行事曆</h1><p role="alert">日期或篩選條件無效。</p><Link href="/events/calendar">重設行事曆</Link></main>;
 const {day,month,view,filter}=q;
 const [months,agenda,villages]=await Promise.all([
  Promise.all(calendarMonths(q).map(month=>readCalendar(month,filter))),readContent(filter),
  readEventVillages(calendarPeriodFilter(q),eventVillagePage(villagePage)),
 ]);
 const counts=new Map(months.flatMap(m=>m??[]).map(d=>[d.date,d.count]));
 const dates=view==="month"?Array.from({length:new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate()},(_,i)=>month+"-"+String(i+1).padStart(2,"0")):q.week;
 const previous=view==="month"?shiftCalendarMonth(month,-1)+"-01":shiftCalendarDay(day,-7),next=view==="month"?shiftCalendarMonth(month,1)+"-01":shiftCalendarDay(day,7);
 const pad=view==="month"?new Date(month+"-01T00:00:00Z").getUTCDay():0;
 const previousHref=calendarQuery({view,day:previous},today)?calendarHref(q,view,previous):null,nextHref=calendarQuery({view,day:next},today)?calendarHref(q,view,next):null;
 const period=view==="month"?month.slice(0,4)+" 年 "+Number(month.slice(5))+" 月":q.from+" 至 "+q.to;
 const fullHref="/events?"+queryString({...filter,page:1,limit:20});
 const filters=[
  ...(filter.q?[{label:"搜尋 "+filter.q,key:"q",value:""}]:[]),
  ...(filter.category!=="all"?[{label:"分類 "+CATEGORIES.events[filter.category as keyof typeof CATEGORIES.events],key:"category",value:"all"}]:[]),
  ...(filter.state!=="all"?[{label:"狀態 "+states[filter.state],key:"state",value:"all"}]:[]),
  ...(filter.village?[{label:"部落 "+filter.village,key:"village",value:""}]:[]),
 ];
 const listFilters={...filter,from:null,to:null,page:1,limit:20};
 return <main id="main" className="content editorial-page"><nav className="crumb" aria-label="目前位置"><Link href={"/events?"+queryString(listFilters)}>活動消息</Link> / 文化行事曆</nav><h1>文化行事曆</h1><p>台灣時間・僅呈現已核定且可公開的活動。日期待確認的活動請見<Link href={"/events?"+queryString({...listFilters,state:"pending"})}>活動清單</Link>。</p>
 <nav className="calendar-views" aria-label="行事曆顯示方式">{views.map(v=><Link key={v.id} className="auth-secondary" aria-current={view===v.id?"page":undefined} href={calendarHref(q,v.id)}>{v.label}</Link>)}</nav>
 <div className="calendar-views"><a className="auth-secondary" href={calendarExportHref(q)}>{view==="month"?"下載選定月份（ICS）":"下載選定週次（ICS）"}</a></div>
 <form action="/events/calendar" method="get" className="content-filter" role="search"><input type="hidden" name="view" value={view}/><input type="hidden" name="month" value={month}/><input type="hidden" name="day" value={day}/><label>搜尋活動<input type="search" name="q" maxLength={100} defaultValue={filter.q}/></label><label>分類<select name="category" defaultValue={filter.category}><option value="all">全部分類</option>{Object.entries(CATEGORIES.events).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>活動狀態<select name="state" defaultValue={filter.state}>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
 <EventVillageField selected={filter.village} result={villages} href={calendarHref(q)}/>
 <button type="submit" className="auth-primary">套用篩選</button><Link className="auth-secondary" href={calendarHref({...q,filter:{...filter,q:"",category:"all",state:"all",village:undefined}})}>清除篩選</Link></form>
 {filters.length>0&&<nav className="calendar-views calendar-filter-summary" aria-label="已套用的行事曆篩選">{filters.map(({label,key,value})=><Link key={key}
  className="auth-secondary" href={calendarHref({...q,filter:{...filter,[key]:value}})}>移除{label}</Link>)}</nav>}
 <form action="/events/calendar" method="get" className="content-filter" aria-label="跳至指定日期"><input type="hidden" name="view" value={view}/><input type="hidden" name="q" value={filter.q}/><input type="hidden" name="category" value={filter.category}/><input type="hidden" name="state" value={filter.state}/>{filter.village&&<input type="hidden" name="village" value={filter.village}/>}<label>跳至日期<input type="date" name="day" min="1901-01-01" max="9998-12-31" defaultValue={day} required/></label><button type="submit" className="auth-secondary">前往日期</button></form>
 <section className="auth-card event-calendar"><div className="calendar-head">{previousHref?<Link href={previousHref} aria-label={view==="month"?"上個月":"上一週"}>{view==="month"?"上一月":"上一週"}</Link>:<span aria-disabled="true">已達起始日期</span>}<h2>{period}</h2>{nextHref?<Link href={nextHref} aria-label={view==="month"?"下個月":"下一週"}>{view==="month"?"下一月":"下一週"}</Link>:<span aria-disabled="true">已達結束日期</span>}<Link href={calendarHref(q,view,today)}>今天</Link></div>
 {view!=="agenda"&&<><p className="auth-note">{filters.length>0?"日期格顯示符合目前篩選的活動數量。":"日期格顯示公開活動數量。"}{months.some(m=>m===null)?" 部分日期數量暫時無法取得。":""}</p><div className="calendar-grid">{weekdays.map(w=><div className="calendar-weekday" key={w}>{w}</div>)}{Array.from({length:pad},(_,i)=><div key={"blank"+i}/>)}{dates.map(d=>{const count=counts.get(d);return <Link key={d} href={calendarHref(q,"month",d)} aria-current={d===day?"date":undefined} aria-label={d+"，"+(count===undefined?"活動數量未知":count+" 項活動")}><strong>{view==="week"?Number(d.slice(5,7))+"/":""}{Number(d.slice(8))}</strong>{count===undefined?<small>未知</small>:count>0&&<small>{count} 項</small>}</Link>;})}</div></>}
 </section><section><h2>{view==="month"?day:q.from+" 至 "+q.to} 活動議程</h2>{!agenda?<p role="status">無法取得選定期間的活動。</p>:agenda.total===0?<p>此期間沒有符合條件的已發布活動。</p>:<><p role="status">{agenda.total} 項符合條件的活動</p><div className="content-editorial-list">{agenda.items.map(x=><ContentRow key={x.id} item={x}/>)}</div>{agenda.total>agenda.items.length&&<Link href={fullHref}>查看全部 {agenda.total} 項活動</Link>}</>}</section></main>;
}
