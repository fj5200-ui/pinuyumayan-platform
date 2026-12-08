import test from "node:test";import assert from "node:assert/strict";
import {calendarAgendaDays,calendarQuery,calendarHref,calendarMonths,calendarPeriodFilter,eventQuickDateRanges,shiftCalendarMonth,isCalendarDays,taipeiCalendarDay} from "../packages/platform-contract/calendar.ts";
test("weekly calendar crosses year and month without timezone drift",()=>{const q=calendarQuery({view:"week",day:"2027-01-01"},"2026-12-07");assert.equal(q.from,"2026-12-27");assert.equal(q.to,"2027-01-02");assert.equal(q.week.length,7);assert.deepEqual(calendarMonths(q),["2026-12","2027-01"]);assert.equal(q.filter.from,q.from);assert.equal(q.filter.to,q.to);});
test("monthly day, leap year, and navigation preserve filters",()=>{const q=calendarQuery({month:"2028-02",day:"2028-02-29",category:"ritual",state:"upcoming",q:"文化"},"2026-12-07");assert.equal(q.from,"2028-02-29");assert.equal(q.to,q.from);const u=new URL(calendarHref(q,"week","2028-03-01"),"https://example.com");assert.equal(u.searchParams.get("month"),"2028-03");assert.equal(u.searchParams.get("category"),"ritual");assert.equal(u.searchParams.get("state"),"upcoming");assert.equal(u.searchParams.get("q"),"文化");assert.equal(shiftCalendarMonth("2026-12",1),"2027-01");});
test("agenda uses week range and rejects malformed or conflicting parameters",()=>{const q=calendarQuery({view:"agenda",day:"2026-12-07"},"2026-12-07");assert.equal(q.from,"2026-12-06");assert.equal(q.to,"2026-12-12");assert.deepEqual(calendarMonths(q),[]);for(const raw of [{view:"bad"},{day:"2026-02-30"},{day:["2026-12-01","2026-12-02"]},{month:"2026-11",day:"2026-12-01"},{state:"invalid"},{category:"unknown"},{q:["a","b"]}])assert.equal(calendarQuery(raw,"2026-12-07"),null);});

test("calendar counts must cover each real day exactly once",()=>{const rows=Array.from({length:29},(_,i)=>({date:"2028-02-"+String(i+1).padStart(2,"0"),count:0}));assert.ok(isCalendarDays("2028-02",rows));assert.equal(isCalendarDays("2028-02",rows.slice(1)),false);assert.equal(isCalendarDays("2028-02",[rows[0],...rows.slice(0,28)]),false);assert.equal(isCalendarDays("2028-02",[{...rows[0],count:-1},...rows.slice(1)]),false);});

test("village links use the canonical public label and retain the whole facet period",()=>{
 const today="2028-02-21";
 const q=calendarQuery({view:"month",day:today,village:"Ma\u0301ta",category:"ritual"},today);
 assert.equal(q.filter.village,"Máta");
 assert.deepEqual(calendarPeriodFilter(q),{...q.filter,from:"2028-02-01",to:"2028-02-29"});
 const week=new URL(calendarHref(q,"week"),"https://example.com");
 assert.equal(week.searchParams.get("village"),"Máta");
 assert.equal(week.searchParams.get("category"),"ritual");
 assert.equal(calendarQuery({village:["Máta","Máta北"]},today),null);
});

test("quick date filters switch at Taipei midnight and use exact inclusive date ranges",()=>{
 const before=Date.parse("2026-12-31T15:59:59.999Z");
 assert.equal(taipeiCalendarDay(before),"2026-12-31");
 const today=taipeiCalendarDay(before+1);
 assert.equal(today,"2027-01-01");
 assert.deepEqual(eventQuickDateRanges(today).map(({id,from,to})=>[id,from,to]),[
  ["today","2027-01-01","2027-01-01"],
  ["week","2026-12-27","2027-01-02"],
  ["month","2027-01-01","2027-01-31"],
  ["upcoming","2027-01-01","2027-01-30"],
 ]);
 assert.equal(eventQuickDateRanges("2028-02-29").find(x=>x.id==="month").to,"2028-02-29");
});

function agendaEvent(id,startsAt,endsAt,{allDay=false,override="none",dateState="confirmed"}={}){
 return {id,kind:"events",eventState:override==="none"?"upcoming":override,payload:{event:{startsAt,endsAt,allDay,override,dateState}}};
}

test("agenda groups across Taipei midnight while excluding the end at midnight",()=>{
 const days=["2026-12-31","2027-01-01","2027-01-02"];
 const multi=agendaEvent("multi","2026-12-30T16:00:00.000Z","2027-01-01T16:00:00.000Z",{allDay:true});
 const timed=agendaEvent("timed","2027-01-01T01:00:00.000Z","2027-01-01T03:00:00.000Z");
 const crossing=agendaEvent("crossing","2027-01-01T15:30:00.000Z","2027-01-01T16:30:00.000Z");
 const cancelled=agendaEvent("cancelled","2027-01-01T04:00:00.000Z","2027-01-01T05:00:00.000Z",{override:"cancelled"});
 const groups=calendarAgendaDays(days,[crossing,timed,cancelled,multi]);
 assert.deepEqual(groups.map(({day,entries})=>[day,entries.map(({item,continues})=>[item.id,continues])]),[
  [days[0],[["multi",false]]],
  [days[1],[["multi",true],["timed",false],["cancelled",false],["crossing",false]]],
  [days[2],[["crossing",true]]],
 ]);
});

test("agenda rejects missing, postponed, and out-of-period events instead of showing an incomplete group",()=>{
 const days=["2027-01-01"];
 const start="2027-01-01T01:00:00.000Z",end="2027-01-01T03:00:00.000Z";
 assert.equal(calendarAgendaDays(days,[agendaEvent("missing",null,null,{dateState:"pending"})]),null);
 assert.equal(calendarAgendaDays(days,[agendaEvent("postponed",start,end,{override:"postponed"})]),null);
 assert.equal(calendarAgendaDays(days,[agendaEvent("outdated","2026-12-30T01:00:00.000Z","2026-12-30T03:00:00.000Z")]),null);
 assert.deepEqual(calendarAgendaDays(days,[]),[]);
});
