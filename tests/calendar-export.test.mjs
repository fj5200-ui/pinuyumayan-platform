import test from "node:test";
import assert from "node:assert/strict";
import {calendarQuery} from "../packages/platform-contract/calendar.ts";
import {blankPayload} from "../packages/platform-contract/content.ts";
import {calendarEvent,calendarFile,calendarExportQuery,calendarExportHref,googleCalendarLink} from "../packages/platform-contract/event-calendar-export.ts";

const today="2026-12-08";
const blank=blankPayload("events");
const fixture={
 id:"11dc4be4-9c9d-4ba7-b98a-5e449a17fd7f",kind:"events",slug:"calendar-check",revision:3,
 publishedAt:"2026-12-08T00:00:00Z",updatedAt:"2026-12-08T08:00:00.125Z",
 featuredActive:false,announcementActive:false,eventState:"upcoming",registrationState:"unconfigured",
 payload:{...blank,title:"活動,標題;測試\\2027",indigenousTitle:"Test name",summary:"描述",
  blocks:[{type:"paragraph",text:"不包含在行事曆的內文"}],publisher:"測試",sourceName:"測試",license:"隔離測試",
  event:{...blank.event,organizer:"測試",dateState:"confirmed",allDay:true,
   startsAt:"2026-12-31T16:00:00Z",endsAt:"2027-01-03T16:00:00Z",
   participationNotes:"參與須知，請先確認。".repeat(17),recordingNotes:"攝影：依現場公告"}},
};

test("public Taiwan all-day ICS uses an exclusive end and UTF-8 safe line folding",()=>{
 const e=calendarEvent(fixture);
 assert.ok(e);
 const ics=calendarFile([e]);
 assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
 assert.ok(ics.split("\r\n").every(line=>Buffer.byteLength(line,"utf8")<=75));
 const unfolded=ics.replace(/\r\n /g,"");
 assert.match(unfolded,/UID:urn:uuid:11dc4be4-9c9d-4ba7-b98a-5e449a17fd7f\r\n/);
 assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20270101\r\nDTEND;VALUE=DATE:20270104\r\n"));
 assert.ok(unfolded.includes("DTSTAMP:20261208T080000Z\r\nSEQUENCE:3\r\n"));
 assert.ok(unfolded.includes("SUMMARY:活動\\,標題\\;測試\\\\2027（Test name）\r\n"));
 assert.ok(unfolded.includes(fixture.payload.event.participationNotes+"\\n攝影：依現場公告"));
 assert.ok(!unfolded.includes("LOCATION:")&&!unfolded.includes("不包含在行事曆的內文"));
});

test("timed actions send only approved public calendar fields",()=>{
 const e=calendarEvent({...fixture,payload:{...fixture.payload,event:{...fixture.payload.event,
  allDay:false,startsAt:"2027-01-01T05:15:00Z",endsAt:"2027-01-01T06:30:00Z",
  locationVisibility:"public",place:"公開地點,台東"}}});
 assert.ok(e);
 assert.ok(calendarFile([e]).includes("DTSTART:20270101T051500Z\r\nDTEND:20270101T063000Z\r\n"));
 assert.ok(calendarFile([e]).includes("LOCATION:公開地點\\,台東\r\n"));
 const g=new URL(googleCalendarLink(e));
 assert.equal(g.origin,"https://calendar.google.com");
 assert.equal(g.searchParams.get("action"),"TEMPLATE");
 assert.equal(g.searchParams.get("dates"),"20270101T051500Z/20270101T063000Z");
 assert.equal(g.searchParams.get("location"),"公開地點,台東");
 assert.equal(g.searchParams.get("ctz"),"Asia/Taipei");
 assert.ok(!new URL(googleCalendarLink(calendarEvent(fixture))).searchParams.has("location"));
});

test("unconfirmed, canceled, postponed and restricted events cannot export",()=>{
 for(const override of ["cancelled","postponed","pending","restricted"]){
  const event={...fixture.payload.event,
   ...(override==="pending"?{dateState:"pending",startsAt:null,endsAt:null,allDay:false}:
    override==="restricted"?{participation:"restricted"}:{override})};
  const item={...fixture,eventState:override==="restricted"?"upcoming":override,payload:{...fixture.payload,event}};
  assert.equal(calendarEvent(item),null);
 }
 assert.equal(calendarEvent({...fixture,kind:"news"}),null);
 assert.ok(!calendarFile([]).includes("BEGIN:VEVENT"));
});

test("export dates track the selected full month or week and preserve filters",()=>{
 const requested=new URLSearchParams({view:"month",day:"2024-02-12",q:"測試",category:"culture",state:"upcoming",village:"Ma\u0301ta"});
 const month=calendarExportQuery(requested,today);
 assert.deepEqual([month.from,month.to,month.q,month.category,month.state],["2024-02-01","2024-02-29","測試","culture","upcoming"]);
 assert.equal(month.village,"Máta");
 requested.set("view","week");requested.set("day","2027-01-01");
 const week=calendarExportQuery(requested,today);
 assert.deepEqual([week.from,week.to],["2026-12-27","2027-01-02"]);
 const page=calendarQuery(Object.fromEntries(requested),today);
 const target=new URL(calendarExportHref(page),"https://example.test");
 assert.equal(target.pathname,"/events/calendar/export.ics");
 assert.equal(target.searchParams.get("category"),"culture");
 assert.equal(target.searchParams.get("day"),"2027-01-01");
 assert.equal(target.searchParams.get("village"),"Máta");
 requested.append("q","另一條件");
 assert.equal(calendarExportQuery(requested,today),null);
 assert.equal(calendarExportQuery(new URLSearchParams({page:"2"}),today),null);
 assert.equal(calendarExportQuery(new URLSearchParams({villagePage:"2"}),today),null);
});
