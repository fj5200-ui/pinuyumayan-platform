import {spawn} from "node:child_process";
import {createServer} from "node:http";
import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {blankPayload} from "../packages/platform-contract/content.ts";
import {eventQuickDateRanges,shiftCalendarDay,taipeiCalendarDay} from "../packages/platform-contract/calendar.ts";
const delay=ms=>new Promise(r=>setTimeout(r,ms)),checks=[],errors=[];
const stamp="2026-12-07T00:00:00Z",generation="rebuild-20261206-1820";
function event(id,slug,title,category,startsAt,endsAt,villageLabel=""){
 const payload=blankPayload("events");
 return {id,kind:"events",slug,revision:1,publishedAt:stamp,updatedAt:stamp,payload:{...payload,title,summary:"隔離工程測試",blocks:[{type:"paragraph",text:"非文化資料"}],category,villageLabel,publisher:"測試",sourceName:"測試",license:"工程測試限定",event:{...payload.event,dateState:"confirmed",allDay:true,startsAt,endsAt,organizer:"測試"}},featuredActive:false,announcementActive:false,eventState:"upcoming",registrationState:"unconfigured"};
}
const items=[event("0f8065e1-8cc4-4282-b93b-54ec3fe3f46c","year-boundary","跨年測試活動","culture","2026-12-30T16:00:00Z","2027-01-01T16:00:00Z","Ma\u0301ta"),event("b84c2bc1-ff98-49e5-ac46-047cbd882218","other-event","第二項測試活動","course","2027-01-01T16:00:00Z","2027-01-02T16:00:00Z","Máta北")];
const timedWeek=event("81b26171-9976-442e-acfc-d8dca50ff6fa","timed-week","週曆時段合成活動","culture","2027-01-01T15:30:00Z","2027-01-01T16:30:00Z");
timedWeek.payload.event.allDay=false;
const pendingRitual=event("5edcdf71-1c0a-4593-b5e6-dcbbcc9049ae","pending-ritual","日期待確認祭儀","ritual",null,null);
pendingRitual.eventState="pending";
Object.assign(pendingRitual.payload.event,{dateState:"pending",allDay:false,recordingNotes:"合成攝影限制"});
const cancelled=event("f06eb969-8b85-41ea-bab8-92cdef1a5730","cancelled-event","合成取消活動","culture","2027-01-02T16:00:00Z","2027-01-03T16:00:00Z");
cancelled.eventState="cancelled";cancelled.payload.event.override="cancelled";
const batch=Array.from({length:52},(_,index)=>event("90000000-2026-4fc3-9b00-"+(index+1).toString(16).padStart(12,"0"),
 "batch-"+(index+1),"多頁測試活動 "+(index+1),"course","2027-02-28T16:00:00Z","2027-03-01T16:00:00Z"));
const manyVillages=Array.from({length:22},(_,index)=>{
 const suffix=String(index+1).padStart(2,"0");
 return event("80000000-2026-4fc3-9b00-"+suffix.padStart(12,"0"),"village-"+suffix,"分頁部落活動 "+suffix,"culture","2027-06-01T16:00:00Z","2027-06-02T16:00:00Z","合成部落 "+suffix);
});
const taipeiToday=taipeiCalendarDay();
const taipeiDateAt=offset=>new Date(shiftCalendarDay(taipeiToday,offset)+"T00:00:00+08:00").toISOString();
const quickEvents=[
 event("80000000-2026-4fc3-9b00-000000000101","quick-today","快速日期跨日","culture",taipeiDateAt(-1),taipeiDateAt(1),"Máta"),
 event("80000000-2026-4fc3-9b00-000000000102","quick-future","快速日期後續","culture",taipeiDateAt(8),taipeiDateAt(9),"Máta"),
 event("80000000-2026-4fc3-9b00-000000000103","quick-other-village","快速日期其他部落","culture",taipeiDateAt(0),taipeiDateAt(1),"Máta北"),
];
const publicRows=search=>search.get("q")==="快速日期"?quickEvents:search.get("q")==="週曆時段"?[timedWeek]:[...items,...manyVillages];
const overlap=(e,from,to)=>(!from||Date.parse(e.payload.event.endsAt)>Date.parse(from+"T00:00:00+08:00"))&&(!to||Date.parse(e.payload.event.startsAt)<Date.parse(to+"T00:00:00+08:00")+86400000);
const matching=(e,p)=>(!p.get("q")||e.payload.title.includes(p.get("q")))
 &&((p.get("category")??"all")==="all"||e.payload.category===p.get("category"))
 &&((p.get("state")??"all")==="all"||e.eventState===p.get("state"))
 &&(!p.get("village")||e.payload.villageLabel.normalize("NFC")===p.get("village"));
const calendarRequests=[],facetRequests=[];
const fixture=createServer((req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1:19301"),p=u.searchParams;res.setHeader("content-type","application/json");res.setHeader("cache-control","no-store");
 if(u.pathname==="/api/v1/events/calendar"){
  const month=p.get("month");if(month==="2027-02"){res.statusCode=503;return res.end("{}");}
  calendarRequests.push(Object.fromEntries(p));
  const selected=(p.get("q")==="週曆時段"?[timedWeek]:items).filter(e=>matching(e,p));
  const n=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
  return res.end(JSON.stringify({schemaVersion:"1.0.0",generation,month,timezone:"Asia/Taipei",days:Array.from({length:n},(_,i)=>{const date=month+"-"+String(i+1).padStart(2,"0");return{date,count:selected.filter(e=>overlap(e,date,date)).length};})}));
 }
 if(u.pathname==="/api/v1/events/villages"){
  facetRequests.push(Object.fromEntries(p));
  if(p.get("q")==="部落選項故障"){res.statusCode=503;return res.end("{}");}
  const page=Number(p.get("page")),limit=Number(p.get("limit")),counts=new Map();
  for(const row of publicRows(p).filter(e=>matching(e,p)&&overlap(e,p.get("from"),p.get("to")))){
   const label=row.payload.villageLabel.normalize("NFC");
   counts.set(label,(counts.get(label)??0)+1);
  }
  const options=[...counts].sort(([left,a],[right,b])=>b-a||Buffer.compare(Buffer.from(left),Buffer.from(right))).map(([label,count])=>({label,count}));
  return res.end(JSON.stringify({schemaVersion:"1.0.0",generation,total:options.length,page,limit,items:options.slice((page-1)*limit,page*limit)}));
 }
 if(u.pathname==="/api/v1/content/events"){
  if(p.get("q")==="故障測試"){res.statusCode=503;return res.end("{}");}
  const page=Number(p.get("page")),limit=Number(p.get("limit"));
  const a=p.get("q")==="分頁異動"?batch.slice(0,page===2?-1:batch.length):
   p.get("q")==="多頁"?batch:p.get("q")==="村落範圍舊結果"?[items[1]]:
   publicRows(p).filter(e=>overlap(e,p.get("from"),p.get("to"))&&matching(e,p));
  return res.end(JSON.stringify({schemaVersion:"1.0.0",generation,kind:"events",total:a.length,page,limit,items:a.slice((page-1)*limit,page*limit)}));
 }
 if(u.pathname.startsWith("/api/v1/content/events/")){
  const slug=u.pathname.split("/").at(-1);
  const item=[...items,cancelled,pendingRitual].find(event=>event.slug===slug);
  if(item)return res.end(JSON.stringify(item));
  res.statusCode=404;return res.end("{}");
 }
 res.statusCode=503;res.end("{}");
});
let web,chrome,ws;const pending=new Map();let seq=0;
const check=(name,value)=>{checks.push({name,passed:!!value});assert.ok(value,name);console.log("PASS "+name);};
const path="/events/calendar?view=week&day=2027-01-01";
try{
 await new Promise((r,j)=>{fixture.once("error",j);fixture.listen(19301,"127.0.0.1",r);});
 web=spawn(process.execPath,["/work/node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","19302"],{cwd:"/work/apps/web",env:{...process.env,STATUS_API_ORIGIN:"http://127.0.0.1:19301",NEXT_TELEMETRY_DISABLED:"1"},stdio:["ignore","inherit","inherit"]});
 let ready=false;for(let n=0;n<100;n++){try{if((await fetch("http://127.0.0.1:19302"+path)).ok){ready=true;break;}}catch{}await delay(250);}assert.ok(ready);
 chrome=spawn("/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=19303","--user-data-dir=/tmp/r23-calendar-chrome","about:blank"],{stdio:"ignore"});
 let targets;for(let n=0;n<60;n++){try{targets=await(await fetch("http://127.0.0.1:19303/json/list")).json();if(targets?.length)break;}catch{}await delay(150);}assert.ok(targets?.length);
 ws=new WebSocket(targets.find(x=>x.type==="page").webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result);}else if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.text);};
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});
 const ev=async expression=>{const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value;};
 const until=async expr=>{for(let n=0;n<100;n++){try{if(await ev(expr))return true;}catch{}await delay(100);}return false;};
 const nav=async p=>{await send("Page.navigate",{url:"http://127.0.0.1:19302"+p});assert.ok(await until("document.readyState==='complete' && !!document.querySelector('main') && location.pathname+location.search==="+JSON.stringify(p)));await delay(350);};
 await send("Page.enable");await send("Runtime.enable");
 for(const [w,theme] of [[320,"light"],[390,"dark"],[768,"light"],[1440,"dark"]]){
  await send("Emulation.setDeviceMetricsOverride",{width:w,height:900,deviceScaleFactor:1,mobile:false});
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});
  await nav(path);
  check(w+"px "+theme+" no overflow",await ev("document.documentElement.scrollWidth<=innerWidth+1"));
  check(w+"px seven date cells",await ev("document.querySelectorAll('.calendar-grid>a').length===7"));
 }
 check("cross-year week groups both published events by their Taipei dates",await ev("document.querySelector('.calendar-head h2').textContent==='2026-12-27 至 2027-01-02'&&document.querySelectorAll('.calendar-agenda-days .content-list-row').length===3&&document.querySelector('section[aria-labelledby=calendar-agenda-title] [role=status]').textContent.startsWith('2 項')"));
 check("cross-month calendar counts are real fixture responses",await ev("[...document.querySelectorAll('.calendar-grid>a')].filter(a=>a.textContent.includes('1 項')).length===3"));
 check("unfiltered date counts still use month-only requests",calendarRequests.some(p=>p.month==="2026-12"&&Object.keys(p).length===1));
 await ev("document.querySelector('.content-filter input[name=q]').value='跨年';document.querySelector('.content-filter select[name=category]').value='culture';document.querySelector('.content-filter select[name=state]').value='upcoming';document.querySelector('form.content-filter').requestSubmit();true");
 check("shared filter actually submits and reduces results",await until("location.search.includes('category=culture')&&document.querySelectorAll('.calendar-agenda-days .content-list-row').length===2&&document.querySelector('section[aria-labelledby=calendar-agenda-title] [role=status]').textContent.startsWith('1 項')&&document.querySelector('.content-list-row').textContent.includes('跨年測試活動')"));
 check("both months request the same three applied filters",["2026-12","2027-01"].every(month=>calendarRequests.some(p=>p.month===month&&p.q==="跨年"&&p.category==="culture"&&p.state==="upcoming")));
 check("cross-month filtered counts and agenda agree",await ev("[...document.querySelectorAll('.calendar-grid>a')].filter(a=>a.textContent.includes('1 項')).length===2&&!!document.querySelector('.calendar-grid [aria-label=\"2027-01-02，0 項活動\"]')"));
 check("three active filters can be removed",await ev("document.querySelectorAll('nav[aria-label=\"已套用的行事曆篩選\"] a').length===3"));
 check("navigation retains filter",await ev("new URL(document.querySelector('.calendar-head a:nth-of-type(2)').href).searchParams.get('category')==='culture'"));
 await ev("document.querySelector('.calendar-grid [aria-label=\"2027-01-02，0 項活動\"]').click();true");
 check("clicking a cross-year weekday keeps the week view and filters and focuses an empty day",await until("(()=>{const p=new URLSearchParams(location.search);const h=document.querySelector('#agenda-2027-01-02[aria-current=date]');return p.get('view')==='week'&&p.get('day')==='2027-01-02'&&p.get('q')==='跨年'&&p.get('state')==='upcoming'&&p.get('category')==='culture'&&location.hash==='#agenda-2027-01-02'&&document.querySelector('.calendar-grid [aria-current=date]')?.getAttribute('aria-label')==='2027-01-02，0 項活動'&&h?.parentElement.textContent.includes('這一天沒有符合條件')&&document.querySelectorAll('.calendar-agenda-days .content-list-row').length===2})()"));
 await ev("document.querySelector('.calendar-grid [aria-label=\"2027-01-01，1 項活動\"]').click();true");
 check("clicking a populated weekday restores its own agenda and updates the date control",await until("document.querySelector('#agenda-2027-01-01[aria-current=date]')?.parentElement.textContent.includes('跨年測試活動')&&document.querySelector('input[type=date]').value==='2027-01-01'&&new URLSearchParams(location.search).get('view')==='week'"));
 await ev("[...document.querySelectorAll('.calendar-views a')].find(a=>a.textContent==='議程').click();true");
 check("agenda view groups the matching multi-day event without a date grid",await until("location.search.includes('view=agenda')&&!document.querySelector('.calendar-grid')&&document.querySelectorAll('.calendar-agenda-days h3').length===2&&document.querySelectorAll('.calendar-agenda-days .content-list-row h4').length===2"));
 await ev("document.querySelector('form[aria-label=\"跳至指定日期\"] input[name=day]').value='2027-01-01';document.querySelector('form[aria-label=\"跳至指定日期\"]').requestSubmit();true");
 check("date jump keeps agenda and active filters",await until("document.readyState==='complete'&&location.search.includes('day=2027-01-01')&&location.search.includes('view=agenda')&&location.search.includes('category=culture')&&document.querySelectorAll('.calendar-agenda-days .content-list-row').length===2&&[...document.querySelectorAll('nav[aria-label=\"已套用的行事曆篩選\"] a')].some(a=>a.textContent.startsWith('移除搜尋'))"));
 await ev("[...document.querySelectorAll('nav[aria-label=\"已套用的行事曆篩選\"] a')].find(a=>a.textContent.startsWith('移除搜尋')).click();true");
 check("removing one filter retains remaining filters, date and view",await until("(()=>{const p=new URLSearchParams(location.search);return p.get('q')===''&&p.get('category')==='culture'&&p.get('state')==='upcoming'&&p.get('view')==='agenda'&&p.get('day')==='2027-01-01'&&document.querySelectorAll('nav[aria-label=\"已套用的行事曆篩選\"] a').length===2})()"));
 await send("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:false});
 await nav("/events/calendar?view=agenda&day=2027-01-01");
 check("agenda uses the full Taipei week, separates local dates and fits a narrow phone",await ev("[...document.querySelectorAll('.calendar-agenda-days h3 time')].map(t=>t.dateTime).join(',')==='2026-12-31,2027-01-01,2027-01-02'&&document.documentElement.scrollWidth<=innerWidth+1"));
 check("event is marked continuing on its second day and does not spill beyond the exclusive end",await ev("document.querySelector('.calendar-agenda-days section[aria-labelledby=agenda-2027-01-01]').textContent.includes('跨日延續')&&!document.querySelector('.calendar-agenda-days section[aria-labelledby=agenda-2027-01-02]').textContent.includes('跨年測試活動')&&document.querySelector('section[aria-labelledby=calendar-agenda-title] [role=status]').textContent.includes('2 項')"));
 await nav("/events/calendar?view=agenda&day=2027-03-01&q="+encodeURIComponent("多頁"));
 check("the agenda indicates the unique event display limit and keeps the date and keyword when linking to all results",await ev("(()=>{const a=document.querySelector('section[aria-labelledby=calendar-agenda-title]>a');const p=new URL(a.href).searchParams;return document.querySelectorAll('.calendar-agenda-days .content-list-row').length===50&&document.querySelector('section[aria-labelledby=calendar-agenda-title] [role=status]').textContent.includes('52 項符合條件的活動，顯示前 50 項')&&p.get('from')==='2027-02-28'&&p.get('to')==='2027-03-06'&&p.get('q')==='多頁'})()"));
 await nav("/events/calendar?view=month&day=2027-01-01&state=ended");
 check("month view honors the active event state for the grid and agenda",await ev("!!document.querySelector('.calendar-grid [aria-label=\"2027-01-01，0 項活動\"]')&&document.querySelector('main').textContent.includes('此期間沒有符合條件')"));
 await send("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:false});
 await nav("/events/calendar?view=week&day=2027-01-01&q="+"m".repeat(100));
 check("long active search filter wraps on a narrow phone",await ev("!!document.querySelector('.calendar-filter-summary a')&&document.documentElement.scrollWidth<=innerWidth+1"));
 await nav("/events/calendar?view=month&day=1901-01-01");
 check("calendar lower navigation bound disabled",await ev("!!document.querySelector('.calendar-head [aria-disabled=true]')"));
 await nav("/events/calendar?view=month&day=2027-01-01");
 check("month view has January days and selected daily agenda",await ev("document.querySelectorAll('.calendar-grid>a').length===31&&document.querySelectorAll('.content-list-row').length===1"));
 await nav("/events/calendar?view=week&day=2027-02-02");
 check("calendar outage is unknown rather than zero",await ev("document.querySelector('.event-calendar').textContent.includes('暫時無法取得')&&[...document.querySelectorAll('.calendar-grid>a')].some(a=>a.textContent.includes('未知'))"));
 await nav("/events/calendar?view=week&day=2027-01-01&q="+encodeURIComponent("故障測試"));
 check("agenda outage not mistaken for empty data",await ev("document.querySelector('main').textContent.includes('無法取得選定期間的活動')"));
 await nav("/events/calendar?day=2026-02-30");
 check("invalid date is rejected",await ev("document.querySelector('[role=alert]')?.textContent==='日期或篩選條件無效。'"));
 await nav("/events/calendar?view=week&day=2027-01-01&q="+encodeURIComponent("跨年")+"&category=culture");
 const exportUrl=await ev("document.querySelector('a[href*=\"export.ics\"]').href");
 check("period export action carries exact calendar filters",new URL(exportUrl).searchParams.get("q")==="跨年"&&new URL(exportUrl).searchParams.get("category")==="culture");
 const period=await fetch(exportUrl),periodIcs=await period.text();
 check("filtered period sends an uncached ICS attachment",period.status===200&&period.headers.get("content-type")==="text/calendar; charset=utf-8"&&period.headers.get("cache-control")==="no-store"&&period.headers.get("content-disposition").includes("attachment")&&periodIcs.includes("SUMMARY:跨年測試活動")&&!periodIcs.includes("第二項測試活動"));
 const origin="http://127.0.0.1:19302";
 const monthExport=await fetch(origin+"/events/calendar/export.ics?view=month&day=2027-03-13&q="+encodeURIComponent("多頁"));
 check("month download collects all available pages",monthExport.status===200&&(await monthExport.text()).match(/BEGIN:VEVENT/g)?.length===52);
 const changed=await fetch(origin+"/events/calendar/export.ics?view=month&day=2027-03-13&q="+encodeURIComponent("分頁異動"));
 check("changing pagination totals fail without a partial download",changed.status===503&&!changed.headers.has("content-disposition"));
 const invalid=await fetch(origin+"/events/calendar/export.ics?day=2027-01-01&q=a&q=b");
 check("duplicated download query is rejected",invalid.status===400);
 await nav("/events/year-boundary");
 const action=await ev("document.querySelector('nav[aria-label=\"匯出活動行事曆\"] a[href^=\"https://calendar.google.com\"]').href");
 check("public event has a correctly dated Google Calendar draft link",new URL(action).searchParams.get("dates")==="20261231/20270102"&&!new URL(action).searchParams.has("location"));
 const eventFile=await fetch(origin+"/events/year-boundary/calendar.ics");
 check("event download uses Taipei all-day start and exclusive end without withheld location",eventFile.status===200&&/DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270102\r\n/.test(await eventFile.clone().text())&&!(await eventFile.text()).includes("LOCATION:"));
 await nav("/events/cancelled-event");
 const denied=await fetch(origin+"/events/cancelled-event/calendar.ics");
 check("canceled event remains readable but has no export action or file",await ev("document.querySelector('h1').textContent==='合成取消活動'&&!document.querySelector('nav[aria-label=\"匯出活動行事曆\"]')")&&denied.status===404);
 await nav(path);
 check("week visible village options include adjacent but distinct public labels",await ev("[...document.querySelector('select[name=village]').options].map(o=>o.value).join('/')==='/Máta/Máta北'"));
 await ev("document.querySelector('select[name=village]').value='Máta';document.querySelector('form.content-filter').requestSubmit();true");
 check("selecting a village refetches grid and agenda with exact NFC scope",await until("new URLSearchParams(location.search).get('village')==='Máta'&&document.querySelectorAll('.calendar-agenda-days .content-list-row h4').length===2&&document.querySelector('.content-list-row h4').textContent==='跨年測試活動'&&document.querySelector('section[aria-labelledby=calendar-agenda-title] [role=status]').textContent.startsWith('1 項')"));
 check("cross-year count requests and facet date range carry the same selected period",["2026-12","2027-01"].every(month=>calendarRequests.some(p=>p.month===month&&p.village==="Máta"))&&facetRequests.some(p=>p.from==="2026-12-27"&&p.to==="2027-01-02"&&!p.village));
 const villageIcsUrl=await ev("document.querySelector('a[href*=\"export.ics\"]').href");
 const villageIcs=await fetch(villageIcsUrl),villageBody=await villageIcs.text();
 check("scoped ICS exports only the exact selected village",villageIcs.status===200&&new URL(villageIcsUrl).searchParams.get("village")==="Máta"&&villageBody.includes("SUMMARY:跨年測試活動")&&!villageBody.includes("第二項測試活動"));
 await ev("document.querySelector('form[aria-label=\"跳至指定日期\"] input[name=day]').value='2027-01-02';document.querySelector('form[aria-label=\"跳至指定日期\"]').requestSubmit();true");
 check("date jump and switching view retain selected village",await until("new URLSearchParams(location.search).get('day')==='2027-01-02'&&new URLSearchParams(location.search).get('village')==='Máta'&&new URL(document.querySelector('.calendar-views a').href).searchParams.get('village')==='Máta'"));
 await ev("document.querySelector('nav[aria-label=\"目前位置\"] a').click();true");
 check("calendar links to an equally scoped activity list",await until("location.pathname==='/events'&&new URLSearchParams(location.search).get('village')==='Máta'&&document.querySelectorAll('.content-list-row').length===1&&document.querySelector('select[name=village]').value==='Máta'"));
 check("activity list sends its selected village back to the calendar",await ev("new URL(document.querySelector('.heading>a').href).searchParams.get('village')==='Máta'"));
 await ev("document.querySelector('nav[aria-label=\"已套用的部落篩選\"] a').click();true");
 check("removing village restores all matching events",await until("!new URLSearchParams(location.search).has('village')&&document.querySelectorAll('.content-list-row').length>1"));
 await nav("/events?"+new URLSearchParams({q:"分頁部落",category:"culture",from:"2027-06-01",to:"2027-06-30",village:"合成部落 22"}));
 check("selected option survives a page where its facet is absent",await ev("document.querySelector('select[name=village]').value==='合成部落 22'&&document.querySelector('select[name=village]').options.length===22"));
 await ev("document.querySelector('nav[aria-label=\"部落選項分頁\"] a').click();true");
 const pagedFacets=await until("new URLSearchParams(location.search).get('villagePage')==='2'&&new URLSearchParams(location.search).get('from')==='2027-06-01'&&document.querySelector('select[name=village]').options.length===3&&document.querySelector('select[name=village]').value==='合成部落 22'");
 if(!pagedFacets)console.error("Facet page state",await ev("({url:location.href,selection:document.querySelector('select[name=village]')?.value,options:[...document.querySelectorAll('select[name=village] option')].map(o=>o.value)})"));
 check("later facet options are selectable and preserve the applied date range",pagedFacets);
 check("only the facet query receives the display page and date constraints",facetRequests.some(p=>p.page==="2"&&p.limit==="20"&&p.category==="culture"&&p.from==="2027-06-01"&&p.to==="2027-06-30"&&!p.village));
 await nav("/events?"+new URLSearchParams({q:"部落選項故障",village:"Máta"}));
 check("unavailable facets preserve the active selection and allow clearing it",await ev("document.querySelector('#event-village-filter [role=status]').textContent.includes('暫時無法')&&document.querySelector('select[name=village]').value==='Máta'&&!!document.querySelector('nav[aria-label=\"已套用的部落篩選\"] a')"));
 const staleVillage=await fetch(origin+"/events/calendar/export.ics?"+new URLSearchParams({day:"2027-01-01",q:"村落範圍舊結果",village:"Máta"}));
 check("out-of-scope upstream content cannot leak into a village export",staleVillage.status===503&&!staleVillage.headers.has("content-disposition"));
 await nav("/events?"+new URLSearchParams({q:"快速日期",category:"culture",state:"upcoming",village:"Máta",sort:"latest",page:"2",limit:"1"}));
 const quickNav="nav[aria-label=\"活動日期快速篩選\"]";
 const quickSelector=JSON.stringify(quickNav);
 const links=await ev(`Array.from(document.querySelectorAll(${quickSelector}+' a')).map(a=>({label:a.textContent,query:Object.fromEntries(new URL(a.href).searchParams)}))`);
 check("all quick date links use exact Taipei dates and retain the saved filters",eventQuickDateRanges(taipeiToday).every(({label,from,to},index)=>{
  const actual=links[index];
  return actual?.label===label&&actual.query.from===from&&actual.query.to===to&&actual.query.q==="快速日期"&&actual.query.category==="culture"&&actual.query.village==="Máta"&&actual.query.state==="upcoming"&&actual.query.sort==="latest"&&actual.query.page==="1"&&actual.query.limit==="1";
 }));
 await ev("document.querySelector('input[name=from]').value='2000-01-01';document.querySelector('input[name=to]').value='2000-01-02';true");
 await ev(`document.querySelector(${quickSelector}+' a').click();true`);
 check("today replaces draft dates, marks the preset current and includes a Taipei cross-day event",await until(`document.querySelector(${quickSelector}+' [aria-current=page]')?.textContent==='今天'&&document.querySelector('input[name=from]').value===${JSON.stringify(taipeiToday)}&&document.querySelector('input[name=to]').value===${JSON.stringify(taipeiToday)}&&document.querySelector('.content-list-row h2')?.textContent==='快速日期跨日'&&document.querySelector('.content-results-count').textContent.startsWith('1 ')`));
 await ev(`Array.from(document.querySelectorAll(${quickSelector}+' a')).find(a=>a.textContent==='清除日期').click();true`);
 check("clearing just dates retains the exact village and restores both events",await until("(()=>{const p=new URLSearchParams(location.search);return !p.has('from')&&!p.has('to')&&p.get('village')==='Máta'&&p.get('category')==='culture'&&p.get('q')==='快速日期'&&document.querySelector('.content-results-count')?.textContent.startsWith('2 ')})()"));
 await nav("/events/calendar?view=week&day=2027-01-02&q="+encodeURIComponent("週曆時段"));
 check("weekly daily groups show the real Taiwan times for a timed event crossing midnight",await ev("(()=>{const first=document.querySelector('#agenda-2027-01-01')?.parentElement.textContent,second=document.querySelector('#agenda-2027-01-02[aria-current=date]')?.parentElement.textContent;return first?.includes('23:30')&&first.includes('00:30')&&second?.includes('跨日延續')&&second.includes('00:30')})()"));
 await nav("/events/pending-ritual");
 check("an undated public ritual shows no invented schedule or export and suppresses the location",await ev("(()=>{const details=document.querySelector('.event-facts');return details?.textContent.includes('日期待確認')&&details.textContent.includes('地點未公開')&&details.textContent.includes('合成攝影限制')&&!document.querySelector('nav[aria-label=\"匯出活動行事曆\"]')})()"));
 check("no uncaught browser exceptions",errors.length===0);
}catch(e){console.error(e);process.exitCode=1;}
finally{ws?.close();chrome?.kill();web?.kill();fixture.close();await writeFile("/out/calendar-browser-results.json",JSON.stringify({scope:"actual candidate browser against isolated synthetic loopback fixture; not real publication",checks,errors},null,2));}
