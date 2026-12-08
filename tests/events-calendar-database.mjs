import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import Fastify from "fastify";
import pg from "pg";
import {registerContentPublic} from "../apps/api/src/content-public.ts";
import {registerSearch} from "../apps/api/src/search.ts";
import {blankPayload,CONTENT_VILLAGE_LABEL_MAX_LENGTH} from "../packages/platform-contract/content.ts";

// A disposable database on the private calendar fixture network, with product migrations applied.
assert.equal(process.env.PGHOST,"r40-calendar-db");
assert.equal(process.env.PGDATABASE,"pinu_status");
const db=new pg.Client();
const app=Fastify({logger:false});
const before="2024-02-27T16:00:00.000Z";
const after="2024-03-01T16:00:00.000Z";
const leapDay={startsAt:"2024-02-28T16:00:00.000Z",endsAt:"2024-02-29T16:00:00.000Z"};
const baseEvent={...blankPayload("events").event,...leapDay,dateState:"confirmed",allDay:true,
 organizer:"Calendar fixture",registrationMode:"none"};
const payload={...blankPayload("events"),title:"Má % 活動",summary:"Calendar fixture",
 blocks:[{type:"paragraph",text:"Calendar fixture"}],category:"ritual",publisher:"Calendar fixture",
 sourceName:"Calendar fixture",license:"Fixture only",event:baseEvent};
const filters={q:"Ma\u0301 %",category:"ritual",state:"ended"};

async function get(path,params){
 const response=await app.inject(path+"?"+new URLSearchParams(params));
 assert.equal(response.statusCode,200,response.body);
 assert.equal(response.headers["cache-control"],"no-store");
 return response.json();
}
async function calendar(month,criteria={}){
 const {days,timezone}=await get("/api/v1/events/calendar",{month,...criteria});
 assert.equal(timezone,"Asia/Taipei");
 return days.filter(day=>day.count>0).map(({date,count})=>[date,count]);
}

await db.connect();
try{
 const {rows:[version]}=await db.query("SELECT current_database() AS database, current_setting('server_version') AS postgres");
 assert.equal(version.database,"pinu_status");
 assert.equal((await db.query("SELECT count(*)::integer AS total FROM platform_content.documents")).rows[0].total,0);
 registerContentPublic(app,db);
 registerSearch(app,db);
 await db.query("BEGIN; SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='2s';");
 const actors=[];
 for(const actor of ["editor","reviewer","publisher"]){
  const id=randomUUID();
  await db.query("INSERT INTO identity.accounts(id,identifier,display_name,password_hash) VALUES($1,$2,$3,'unused fixture')",
   [id,"r40-"+actor+"@validation.invalid",actor]);
  actors.push(id);
 }
 async function event(slug,overrides={},schedule="past"){
  const id=randomUUID();
  const [owner,reviewer,publisher]=actors;
  const document={...payload,...overrides,event:{...baseEvent,...overrides.event}};
  await db.query("INSERT INTO platform_content.documents(id,kind,slug,owner_id,reviewer_id,state,version,revision) VALUES($1,'events',$2,$3,$4,'published',1,1)",
   [id,slug,owner,reviewer]);
  await db.query("INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES($1,'events',1,$2::jsonb,$3)",
   [id,document,owner]);
  await db.query(`INSERT INTO platform_content.publications(document_id,revision,reviewer_id,publisher_id,rights_evidence,culture_evidence,effective_at,withdrawn_at)
   VALUES($1,1,$2,$3,'Fixture only','Fixture only',CASE WHEN $4='future' THEN now()+interval '1 hour' ELSE now()-interval '1 hour' END,
    CASE WHEN $4='withdrawn' THEN now() END)`,[id,reviewer,publisher,schedule]);
  return id;
 }
 const multi=await event("taipei-cross-month",{villageLabel:"Máta",event:{startsAt:before,endsAt:after}});
 await event("other-category",{villageLabel:"Ma\u0301ta",category:"course"});
 await event("other-text",{villageLabel:"Máta北",title:"Má x 活動"});
 await event("cancelled",{villageLabel:"Máta",event:{override:"cancelled"}});
 await event("postponed",{villageLabel:"Fixture postponed",event:{override:"postponed"}});
 await event("unscheduled",{villageLabel:"Fixture undated",event:{dateState:"pending",startsAt:null,endsAt:null,allDay:false}});
 await event("restricted",{villageLabel:"Fixture restricted",event:{participation:"restricted",participationNotes:"Fixture only"}});
 await event("withdrawn",{villageLabel:"Fixture withdrawn"},"withdrawn");
 await event("future-publication",{villageLabel:"Fixture future"},"future");
 await db.query("SET LOCAL ROLE status_reader_writer");
 const {rows:[role]}=await db.query("SELECT current_user AS name,has_table_privilege(current_user,'platform_content.revisions','SELECT') AS can_read_private");
 assert.deepEqual(role,{name:"status_reader_writer",can_read_private:false});
 const unfiltered=await calendar("2024-02");
 assert.deepEqual(unfiltered,[["2024-02-28",1],["2024-02-29",4]]);
 const filtered=await calendar("2024-02",filters);
 assert.deepEqual(filtered,[["2024-02-28",1],["2024-02-29",1]]);
 assert.deepEqual(await calendar("2024-02",{q:"Má %"}),[["2024-02-28",1],["2024-02-29",3]]);
 assert.deepEqual(await calendar("2024-02",{...filters,state:"cancelled"}),[["2024-02-29",1]]);
 assert.deepEqual(await calendar("2024-02",{state:"postponed"}),[]);
 assert.deepEqual(await calendar("2024-02",{state:"pending"}),[]);
 const adjacentMonth=await calendar("2024-03",filters);
 assert.deepEqual(adjacentMonth,[["2024-03-01",1]]);
 for(const [day,count] of [...filtered,...adjacentMonth]){
  const agenda=await get("/api/v1/content/events",{...filters,from:day,to:day});
  assert.equal(agenda.total,count);
  assert.deepEqual(agenda.items.map(({slug})=>slug),["taipei-cross-month"]);
 }
 const dates={from:"2024-02-28",to:"2024-02-29"};
 const facetPath="/api/v1/events/villages";
 const villages=await get(facetPath,dates);
 assert.equal(villages.total,2);
 assert.deepEqual(villages.items,[{label:"Máta",count:3},{label:"Máta北",count:1}]);
 assert.deepEqual((await get(facetPath,{...dates,limit:"1",page:"2"})).items,[{label:"Máta北",count:1}]);
 const beyond=await get(facetPath,{...dates,limit:"1",page:"3"});
 assert.equal(beyond.total,2);
 assert.deepEqual(beyond.items,[]);
 assert.deepEqual((await get(facetPath,{...dates,...filters})).items,[{label:"Máta",count:1}]);
 const exact={village:"Ma\u0301ta",state:"ended"};
 const list=await get("/api/v1/content/events",{...dates,...exact});
 assert.deepEqual(new Set(list.items.map(({slug})=>slug)),new Set(["taipei-cross-month","other-category"]));
 assert.equal(list.total,2);
 assert.deepEqual(await calendar("2024-02",exact),[["2024-02-28",1],["2024-02-29",2]]);
 assert.deepEqual(await calendar("2024-02",{village:"Máta北",state:"ended"}),[["2024-02-29",1]]);
 await db.query("RESET ROLE");
 const stored="部"+"\u0344".repeat(CONTENT_VILLAGE_LABEL_MAX_LENGTH-1);
 const expanded=stored.normalize("NFC");
 assert.ok(expanded.length>CONTENT_VILLAGE_LABEL_MAX_LENGTH);
 await event("legacy-expansion",{villageLabel:stored,title:"Legacy label fixture",event:{
  startsAt:"2024-03-04T16:00:00.000Z",endsAt:"2024-03-05T16:00:00.000Z",
 }});
 await db.query("SET LOCAL ROLE status_reader_writer");
 const legacyDates={from:"2024-03-05",to:"2024-03-05"};
 const legacyFacet=await get(facetPath,legacyDates);
 assert.deepEqual(legacyFacet.items,[{label:expanded,count:1}]);
 for(const village of [stored,legacyFacet.items[0].label]){
  const legacyList=await get("/api/v1/content/events",{...legacyDates,village});
  assert.deepEqual(legacyList.items.map(({slug})=>slug),["legacy-expansion"]);
  assert.equal(legacyList.items[0].payload.villageLabel,stored);
  assert.deepEqual(await calendar("2024-03",{village}),[["2024-03-05",1]]);
 }
 assert.deepEqual(await calendar("9999-12"),[]);
 await db.query("RESET ROLE");
 await db.query("UPDATE platform_content.publications SET withdrawn_at=now() WHERE document_id=$1",[multi]);
 await db.query("SET LOCAL ROLE status_reader_writer");
 assert.deepEqual(await calendar("2024-02",filters),[]);
 assert.deepEqual(await calendar("2024-03",filters),[]);
 const updated=await get(facetPath,dates);
 assert.deepEqual(updated.items,[{label:"Máta",count:2},{label:"Máta北",count:1}]);
 assert.deepEqual(await calendar("2024-02",exact),[["2024-02-29",1]]);
 await db.query("RESET ROLE");
 const sessions={};
 for(const [index,role] of ["editor","reviewer","publisher"].entries()){
  const account=actors[index];
  await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self'),($1,$2,'events')",
   [account,"content-"+role]);
  const tokenHash=createHash("sha256").update(randomUUID()).digest("hex");
  const {rows:[session]}=await db.query("INSERT INTO identity.sessions(account_id,token_hash,level) VALUES($1,$2,'totp') RETURNING id",
   [account,tokenHash]);
  sessions[role]=[account,session.id];
 }
 async function workflow(role,id,version,action,input={}){
  const {rows:[row]}=await db.query("SELECT platform_content.apply_document($1,$2,'events',$3,$4,$5,$6::jsonb,'r46-calendar-fixture') AS result",
   [...sessions[role],id,version,action,{note:"Synthetic calendar verification",...input}]);
  return row.result;
 }
 async function rejectsWorkflow(operation,code){
  await db.query("SAVEPOINT rejected_workflow");
  await assert.rejects(operation,{code});
  await db.query("ROLLBACK TO SAVEPOINT rejected_workflow; RELEASE SAVEPOINT rejected_workflow");
 }
 const slug="r46-verified-date";
 const title="R46RitualDate";
 const id=randomUUID();
 const unknownDate={...baseEvent,dateState:"pending",startsAt:null,endsAt:null,allDay:false};
 const pending={...payload,title,event:unknownDate};
 const knownDate={...baseEvent,startsAt:"2024-04-18T16:00:00.000Z",endsAt:"2024-04-19T16:00:00.000Z"};
 const evidence={rightsEvidence:"Synthetic rights evidence",cultureEvidence:"Synthetic culture evidence"};
 const paths={detail:"/api/v1/content/events/",list:"/api/v1/content/events",search:"/api/v1/search/public"};
 const dayFilter={from:"2024-04-19",to:"2024-04-19"};

 await db.query("SET LOCAL ROLE pinu_identity_runtime");
 await rejectsWorkflow(()=>workflow("editor",id,0,"create",{slug,payload:{...pending,event:{...unknownDate,startsAt:knownDate.startsAt}}}),"22023");
 await rejectsWorkflow(()=>workflow("editor",id,0,"create",{slug,payload:{...pending,event:{...unknownDate,place:"Private fixture location"}}}),"22023");
 let draft=await workflow("editor",id,0,"create",{slug,payload:pending});
 draft=await workflow("editor",id,draft.version,"submit");
 await rejectsWorkflow(()=>workflow("publisher",id,draft.version,"publish"),"40001");
 await rejectsWorkflow(()=>workflow("reviewer",id,draft.version,"approve",{rightsEvidence:evidence.rightsEvidence}),"22023");
 await rejectsWorkflow(()=>workflow("reviewer",id,draft.version,"approve",{cultureEvidence:evidence.cultureEvidence}),"22023");
 draft=await workflow("reviewer",id,draft.version,"approve",evidence);
 draft=await workflow("publisher",id,draft.version,"publish");

 await db.query("SET LOCAL ROLE status_reader_writer");
 let detail=await get(paths.detail+slug,{});
 assert.equal(detail.eventState,"pending");
 assert.deepEqual([detail.payload.event.startsAt,detail.payload.event.endsAt,detail.payload.event.place],[null,null,null]);
 assert.deepEqual(await calendar("2024-04",{q:title}),[]);
 assert.equal((await get(paths.list,{q:title,...dayFilter})).total,0);

 await db.query("SET LOCAL ROLE pinu_identity_runtime");
 draft=await workflow("editor",id,draft.version,"revise");
 draft=await workflow("editor",id,draft.version,"save",{payload:{...pending,event:knownDate}});
 draft=await workflow("editor",id,draft.version,"submit");
 await rejectsWorkflow(()=>workflow("publisher",id,draft.version,"publish"),"40001");
 draft=await workflow("reviewer",id,draft.version,"approve",evidence);
 await workflow("publisher",id,draft.version,"publish");

 for(const participation of ["restricted","closed"]){
  const restrictedId=randomUUID();
  const ritual={...pending,title:"R46Ritual"+participation,event:{...knownDate,participation,participationNotes:"Synthetic cultural restriction"}};
  let restricted=await workflow("editor",restrictedId,0,"create",{slug:"r46-"+participation,payload:ritual});
  restricted=await workflow("editor",restrictedId,restricted.version,"submit");
  restricted=await workflow("reviewer",restrictedId,restricted.version,"approve",evidence);
  await rejectsWorkflow(()=>workflow("publisher",restrictedId,restricted.version,"publish"),"42501");
  const publishAt=new Date(Date.now()+60*60*1000).toISOString();
  await rejectsWorkflow(()=>workflow("publisher",restrictedId,restricted.version,"schedule",{publishAt}),"42501");
  await db.query("RESET ROLE");
  await event("r46-legacy-"+participation,{title:ritual.title,event:ritual.event});
  await db.query("SET LOCAL ROLE pinu_identity_runtime");
 }

 await db.query("SET LOCAL ROLE status_reader_writer");
 detail=await get(paths.detail+slug,{});
 assert.equal(detail.payload.event.dateState,"confirmed");
 assert.deepEqual(detail.payload.event,knownDate);
 assert.deepEqual(await calendar("2024-04",{q:title}),[["2024-04-19",1]]);
 assert.deepEqual((await get(paths.list,{q:title,...dayFilter})).items.map(item=>item.id),[id]);
 assert.deepEqual((await get(paths.search,{q:title,kind:"events"})).items.map(item=>item.id),[id]);
 for(const participation of ["restricted","closed"]){
  const q="R46Ritual"+participation;
  assert.deepEqual(await calendar("2024-04",{q}),[]);
  assert.equal((await get(paths.list,{q})).total,0);
  assert.equal((await get(paths.search,{q,kind:"events"})).total,0);
  for(const prefix of ["r46-","r46-legacy-"]){
   const response=await app.inject(paths.detail+prefix+participation);
   assert.equal(response.statusCode,404);
  }
 }
 await db.query("ROLLBACK");
 assert.equal((await db.query("SELECT count(*)::integer AS total FROM platform_content.documents")).rows[0].total,0);
 console.log(JSON.stringify({scope:"Isolated Z1 Fastify and PostgreSQL synthetic fixtures",...version,role:role.name,
  roleCannotReadPrivateRevisions:true,unfiltered,filtered,adjacentMonth,countMatchesAgenda:true,
  literalNfcKeyword:true,categoryAndState:true,postponedPendingAndRestrictedExcluded:true,
  withdrawnAndFuturePublicationExcluded:true,withdrawalImmediatelyReflected:true,rollbackVerified:true,
  reviewedEventDate:{dateDraftRequiresSeparateReview:true,rightsAndCultureEvidenceRequired:true,
   pendingDatesExcludedFromDatedCalendarAndList:true,confirmedDay:"2024-04-19",withheldLocationStaysNull:true,
   restrictedAndClosedCannotPublishOrSchedule:true,legacyRestrictedAndClosedExcludedFromPublicDetailListSearchAndCalendar:true},
  villages:{publicOnly:true,nfcMergedLabels:true,exactSelectionWithoutPrefixMatch:true,monthAndAgendaParity:true,
   beforeWithdrawal:villages.items,afterWithdrawal:updated.items,boundedPagination:true,queryCategoryAndState:true,
   legacyExpandingLabelRoundTrip:true,legacyStoredUtf16Units:stored.length,legacyFacetUtf16Units:expanded.length}}));
}finally{
 await app.close();
 await db.end();
}
