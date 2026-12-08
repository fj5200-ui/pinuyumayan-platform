import {isDay,parsePublicQuery,type PublicItem,type PublicQuery} from "./content.ts";
export type CalendarView="month"|"week"|"agenda";
export type CalendarQuery={view:CalendarView;day:string;month:string;from:string;to:string;filter:PublicQuery;week:string[]};
const boundedDay=(x:unknown):x is string=>isDay(x)&&Number(x.slice(0,4))>=1901&&Number(x.slice(0,4))<=9998;
const taipeiDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"});
export const taipeiCalendarDay=(now=Date.now())=>taipeiDate.format(now);
export function shiftCalendarDay(day:string,days:number):string{
 const d=new Date(day+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);
}
export function shiftCalendarMonth(month:string,n:number):string{
 const d=new Date(month+"-01T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);
}
const firstDayOfWeek=(day:string)=>shiftCalendarDay(day,-new Date(day+"T00:00:00Z").getUTCDay());
const calendarMonthRange=(month:string)=>({from:month+"-01",to:shiftCalendarDay(shiftCalendarMonth(month,1)+"-01",-1)});
export function eventQuickDateRanges(today:string){
 const weekStart=firstDayOfWeek(today);
 return [
  {id:"today",label:"今天",from:today,to:today},
  {id:"week",label:"本週",from:weekStart,to:shiftCalendarDay(weekStart,6)},
  {id:"month",label:"本月",...calendarMonthRange(today.slice(0,7))},
  {id:"upcoming",label:"近期 30 天",from:today,to:shiftCalendarDay(today,29)},
 ];
}
export function calendarQuery(raw:Record<string,unknown>,today:string):CalendarQuery|null{
 if(!boundedDay(today)||Object.keys(raw).some(k=>!["view","month","day","q","category","state","village"].includes(k)))return null;
 const v=raw.view??"month";if(v!=="month"&&v!=="week"&&v!=="agenda")return null;
 if(raw.day!==undefined&&!boundedDay(raw.day))return null;
 if(raw.month!==undefined&&(typeof raw.month!=="string"||!boundedDay(raw.month+"-01")))return null;
 const month=typeof raw.month==="string"?raw.month:typeof raw.day==="string"?raw.day.slice(0,7):today.slice(0,7);
 const day=typeof raw.day==="string"?raw.day:today.startsWith(month+"-")?today:month+"-01";
 if(day.slice(0,7)!==month)return null;
 const start=firstDayOfWeek(day);
 const week=Array.from({length:7},(_,i)=>shiftCalendarDay(start,i));
 const from=v==="month"?day:week[0],to=v==="month"?day:week[6];
 const {q,category,state,village}=raw;
 const filter=parsePublicQuery("events",{from,to,limit:"50",q,category,state,village});
 return filter?{view:v,day,month,from,to,week,filter}:null;
}
export function calendarLinkFilters({q,category,state,village}:EventCalendarFilters){
 return {q,category,state,...(village?{village}:{})};
}
export function calendarHref(q:CalendarQuery,view:CalendarView=q.view,day=q.day){
 return "/events/calendar?"+new URLSearchParams({view,month:day.slice(0,7),day,...calendarLinkFilters(q.filter)});
}
export function calendarPeriodFilter(q:CalendarQuery):PublicQuery{
 if(q.view!=="month")return q.filter;
 return {...q.filter,...calendarMonthRange(q.month)};
}
export function calendarMonths(q:CalendarQuery):string[]{return q.view==="month"?[q.month]:q.view==="week"?[...new Set(q.week.map(d=>d.slice(0,7)))]:[];}

export function calendarAgendaDays(days:readonly string[],items:readonly PublicItem[]){
 const events:{item:PublicItem;allDay:boolean;start:number;first:string;last:string}[]=[];
 for(const item of items){
  const event=item.payload.event;
  if(item.kind!=="events"||event?.dateState!=="confirmed"||event.override==="postponed"||item.eventState==="postponed")return null;
  const start=Date.parse(event.startsAt??""),end=Date.parse(event.endsAt??"");
  if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end)return null;
  const first=taipeiCalendarDay(start),last=taipeiCalendarDay(end-1);
  if(!days.some(day=>first<=day&&day<=last))return null;
  events.push({item,allDay:event.allDay,start,first,last});
 }
 events.sort((a,b)=>Number(b.allDay)-Number(a.allDay)||a.start-b.start);
 return days.flatMap(day=>{
  const matches=events.filter(({first,last})=>first<=day&&day<=last);
  return matches.length?[{day,entries:matches.map(({item,first})=>({item,continues:first<day}))}]:[];
 });
}

export const isEventCalendarMonth=(value:unknown):value is string=>
 typeof value==="string"&&/^\d{4}-\d{2}$/.test(value)&&!value.startsWith("0000")&&isDay(value+"-01");

export type EventCalendarFilters=Pick<PublicQuery,"q"|"category"|"state"|"village">;
export function parseEventCalendarQuery(raw:unknown):{month:string;filter:EventCalendarFilters}|null{
 if(typeof raw!=="object"||raw===null||Array.isArray(raw))return null;
 const {month,...filters}=raw as Record<string,unknown>;
 if(!isEventCalendarMonth(month)||Object.entries(filters).some(([key,value])=>
  !["q","category","state","village"].includes(key)||typeof value!=="string"))return null;
 const filter=parsePublicQuery("events",filters);
 return filter?{month,filter:{q:filter.q,category:filter.category,state:filter.state,...(filter.village?{village:filter.village}:{})}}:null;
}

export function isCalendarDays(month:string,value:unknown):value is {date:string;count:number}[]{
 if(!isEventCalendarMonth(month)||!Array.isArray(value))return false;
 const lastDay=new Date(month+"-01T00:00:00Z");
 lastDay.setUTCMonth(lastDay.getUTCMonth()+1,0);
 const end=lastDay.getUTCDate();
 return value.length===end&&value.every((x,i)=>typeof x==="object"&&x!==null&&Object.keys(x).length===2&&x.date===month+"-"+String(i+1).padStart(2,"0")&&Number.isSafeInteger(x.count)&&x.count>=0);
}
