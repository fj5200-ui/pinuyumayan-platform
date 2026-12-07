import {calendarQuery,shiftCalendarDay,shiftCalendarMonth,type CalendarQuery} from "./calendar.ts";
import {isPublicItem,type PublicQuery} from "./content.ts";

type CalendarEvent={
 id:string;
 revision:number;
 title:string;
 description:string;
 place:string|null;
 start:string;
 end:string;
 allDay:boolean;
 updatedAt:string;
};

export function calendarEvent(item:unknown):CalendarEvent|null{
 if(!isPublicItem(item)||item.kind!=="events")return null;
 const {payload,eventState}=item;
 const event=payload.event;
 if(!event||event.dateState!=="confirmed"||!event.startsAt||!event.endsAt||event.override!=="none"||
  (eventState!=="upcoming"&&eventState!=="ongoing"&&eventState!=="ended"))return null;
 return {
  id:item.id,revision:item.revision,
  title:payload.indigenousTitle&&payload.indigenousTitle!==payload.title?payload.title+"（"+payload.indigenousTitle+"）":payload.title,
  description:[event.participationNotes,event.recordingNotes].filter(Boolean).join("\n"),
  place:event.locationVisibility==="public"?event.place:null,
  start:event.startsAt,end:event.endsAt,allDay:event.allDay,updatedAt:item.updatedAt,
 };
}

function compactInstant(value:string){return value.slice(0,19).replace(/[-:]/g,"")+"Z";}
function taipeiDate(value:string){return new Date(Date.parse(value)+8*3600000).toISOString().slice(0,10).replaceAll("-","");}
function calendarDates(event:CalendarEvent){
 const format=event.allDay?taipeiDate:compactInstant;
 return [format(event.start),format(event.end)] as const;
}

function escapeText(value:string){
 return value.replaceAll("\\","\\\\").replace(/\r\n|\r|\n/g,"\\n").replace(/[;,]/g,character=>"\\"+character);
}

const encoder=new TextEncoder();
function foldLine(line:string){
 const parts=[];
 let current="",length=0;
 for(const character of line){
  const width=encoder.encode(character).length;
  if(length+width>75){parts.push(current);current=" ";length=1;}
  current+=character;
  length+=width;
 }
 parts.push(current);
 return parts.join("\r\n");
}

export function calendarFile(events:readonly CalendarEvent[]):string{
 const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Pinuyumayan Cultural Platform//Public Events//ZH","CALSCALE:GREGORIAN"];
 for(const event of events){
  const [start,end]=calendarDates(event);
  const dateType=event.allDay?";VALUE=DATE":"";
  lines.push("BEGIN:VEVENT","UID:urn:uuid:"+event.id,"DTSTAMP:"+compactInstant(event.updatedAt),
   "SEQUENCE:"+Math.min(event.revision,2147483647),
   "DTSTART"+dateType+":"+start,"DTEND"+dateType+":"+end,
   "SUMMARY:"+escapeText(event.title),"DESCRIPTION:"+escapeText(event.description));
  if(event.place)lines.push("LOCATION:"+escapeText(event.place));
  lines.push("END:VEVENT");
 }
 lines.push("END:VCALENDAR");
 return lines.map(foldLine).join("\r\n")+"\r\n";
}

export function googleCalendarLink(event:CalendarEvent):string{
 const [start,end]=calendarDates(event);
 const url=new URL("https://calendar.google.com/calendar/render");
 url.search=new URLSearchParams({action:"TEMPLATE",text:event.title,dates:start+"/"+end,
  details:event.description,ctz:"Asia/Taipei",...(event.place?{location:event.place}:{})}).toString();
 return url.href;
}

export function calendarExportQuery(params:URLSearchParams,today:string):PublicQuery|null{
 if(new Set(params.keys()).size!==params.size)return null;
 const q=calendarQuery(Object.fromEntries(params),today);
 if(!q)return null;
 if(q.view!=="month")return q.filter;
 const from=q.month+"-01",to=shiftCalendarDay(shiftCalendarMonth(q.month,1)+"-01",-1);
 return {...q.filter,from,to};
}

export function calendarExportHref(q:CalendarQuery):string{
 const params=new URLSearchParams({view:q.view,day:q.day,q:q.filter.q,category:q.filter.category,state:q.filter.state});
 return "/events/calendar/export.ics?"+params;
}
