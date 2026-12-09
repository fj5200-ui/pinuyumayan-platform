import {GENERATION} from "./status.ts";
import {isUuid,isIdentity,type Identity} from "./identity.ts";
import {KNOWLEDGE_CATEGORIES,isKnowledgeMetadata,type KnowledgeMetadata} from "./knowledge-metadata.ts";
export const CONTENT_VERSION="1.0.0";
export const CONTENT_VILLAGE_LABEL_MAX_LENGTH=120;
// Canonical decomposition can expand existing labels. Keep the storage cap and
// allow the normalized facet label to round-trip as a query.
export const EVENT_VILLAGE_FILTER_MAX_LENGTH=CONTENT_VILLAGE_LABEL_MAX_LENGTH*4;
export const CATEGORIES={news:{"village":"部落消息","culture":"文化消息","language":"族語消息","ritual":"祭儀紀事","public":"公共資訊","platform":"平台公告"},events:{"ritual":"歲時祭儀","culture":"文化活動","course":"課程講座","performance":"展覽演出"},knowledge:KNOWLEDGE_CATEGORIES} as const;
export type Kind=keyof typeof CATEGORIES;
export type Window={from:string;until:string;rank:number};
export type EventInfo={dateState:"confirmed"|"pending";startsAt:string|null;endsAt:string|null;allDay:boolean;override:"none"|"postponed"|"cancelled";organizer:string;place:string|null;locationVisibility:"public"|"withheld";participation:"public"|"restricted"|"closed";participationNotes:string;recordingNotes:string;registrationMode:"none"|"external"|"unconfigured";registrationUrl:string|null;registrationOpensAt:string|null;registrationClosesAt:string|null};
export type DocumentPayload={title:string;indigenousTitle:string;summary:string;blocks:{type:"heading"|"paragraph";text:string}[];category:string;publisher:string;villageLabel:string;tags:string[];sourceName:string;sourceUrl:string|null;license:string;featured:Window|null;announcement:Window|null;event:EventInfo|null;relatedEventId:string|null;knowledge?:KnowledgeMetadata};
export const STATES=["draft","submitted","returned","approved","scheduled","published","withdrawn","archived"] as const;
export const ACTIONS=["create","save","submit","return","approve","publish","schedule","revise","cancelSchedule","withdraw","archive"] as const;
export type State=typeof STATES[number];
export type Action=typeof ACTIONS[number];
export type Mutation={id:string;kind:Kind;action:Action;expectedVersion:number;note:string;payload?:DocumentPayload;slug?:string;rightsEvidence?:string;cultureEvidence?:string;publishAt?:string;context?:string};
export type WorkflowItem={id:string;kind:Kind;slug:string;ownerId:string;reviewerId:string|null;state:State;version:number;revision:number;updatedAt:string;title:string;publishAt:string|null;hasPublicVersion:boolean};
export type WorkflowDetail=WorkflowItem&{payload:DocumentPayload;note:string;rightsEvidence:string|null;cultureEvidence:string|null};
export type WorkflowResult={schemaVersion:"1.0.0";generation:typeof GENERATION;identity:Identity;kind:Kind;total:number;page:number;limit:number;items:WorkflowItem[];detail:WorkflowDetail|null;context?:string};
export type PublicItem={id:string;kind:Kind;slug:string;revision:number;publishedAt:string;updatedAt:string;payload:DocumentPayload;featuredActive:boolean;announcementActive:boolean;eventState:"pending"|"upcoming"|"ongoing"|"ended"|"postponed"|"cancelled"|null;registrationState:"none"|"unconfigured"|"not-open"|"open"|"closed"|null};
export type PublicResult={schemaVersion:"1.0.0";generation:typeof GENERATION;kind:Kind;total:number;page:number;limit:number;items:PublicItem[]};
export type PublicQuery={kind:Kind;q:string;category:string;page:number;limit:number;from:string|null;to:string|null;sort:"latest"|"oldest"|"upcoming";state:"all"|"pending"|"upcoming"|"ongoing"|"ended"|"postponed"|"cancelled";village?:string};
export type EventVillageResult={schemaVersion:typeof CONTENT_VERSION;generation:typeof GENERATION;total:number;page:number;limit:number;items:{label:string;count:number}[]};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const integer=(x:unknown,min:number,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const text=(x:unknown,max:number,min=0):x is string=>typeof x==="string"&&x.length>=min&&x.length<=max&&x===x.trim()&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
const eventVillageLabel=(x:unknown):string|null=>{
 if(!text(x,EVENT_VILLAGE_FILTER_MAX_LENGTH))return null;
 const normalized=x.normalize("NFC");
 return text(normalized,EVENT_VILLAGE_FILTER_MAX_LENGTH)?normalized:null;
};
export const isKind=(x:unknown):x is Kind=>x==="news"||x==="events"||x==="knowledge";
export const isSlug=(x:unknown):x is string=>typeof x==="string"&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)&&x.length<=100;
export const isInstant=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x.replace(/Z$/,x.includes(".")?"Z":".000Z");
export function isDay(x:unknown):x is string{return typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;}
function url(x:unknown):x is string{if(!text(x,1000,1)||!/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:443)?([/?#][^\s]*)?$/.test(x))return false;try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password&&(!u.port||u.port==="443")&&u.hostname.includes(".")&&!u.hostname.endsWith(".invalid");}catch{return false;}}
const maybeInstant=(x:unknown)=>x===null||isInstant(x);
const timePair=(a:unknown,b:unknown)=>isInstant(a)&&isInstant(b)&&Date.parse(a)<Date.parse(b);
const midnightTaipei=(x:string)=>new Date(Date.parse(x)+8*3600000).toISOString().slice(11)==="00:00:00.000Z";
const window=(x:unknown):x is Window=>rec(x)&&exact(x,["from","until","rank"])&&timePair(x.from,x.until)&&integer(x.rank,0,1000);
export function isEventInfo(x:unknown):x is EventInfo{
 if(!rec(x)||!exact(x,["dateState","startsAt","endsAt","allDay","override","organizer","place","locationVisibility","participation","participationNotes","recordingNotes","registrationMode","registrationUrl","registrationOpensAt","registrationClosesAt"]))return false;
 if(!(x.dateState==="confirmed"||x.dateState==="pending")||typeof x.allDay!=="boolean"||!["none","postponed","cancelled"].includes(String(x.override))||!text(x.organizer,120,1)||!(x.place===null||text(x.place,200,1))||!["public","withheld"].includes(String(x.locationVisibility))||!["public","restricted","closed"].includes(String(x.participation))||!text(x.participationNotes,500)||!text(x.recordingNotes,500))return false;
 if(x.locationVisibility==="withheld"&&x.place!==null)return false;
 if(x.participation!=="public"&&(x.locationVisibility!=="withheld"||x.place!==null||!x.participationNotes))return false;
 if(x.dateState==="pending"){if(x.startsAt!==null||x.endsAt!==null||x.allDay)return false;}
 else{if(!isInstant(x.startsAt)||!isInstant(x.endsAt)||Date.parse(x.startsAt)>=Date.parse(x.endsAt))return false;if(x.allDay&&(!midnightTaipei(x.startsAt)||!midnightTaipei(x.endsAt)))return false;}
 if(!["none","external","unconfigured"].includes(String(x.registrationMode))||!maybeInstant(x.registrationOpensAt)||!maybeInstant(x.registrationClosesAt))return false;
 if(x.registrationMode!=="external")return x.registrationUrl===null&&x.registrationOpensAt===null&&x.registrationClosesAt===null;
 return x.participation==="public"&&url(x.registrationUrl)&&timePair(x.registrationOpensAt,x.registrationClosesAt)&&x.dateState==="confirmed"&&Date.parse(String(x.registrationClosesAt))<=Date.parse(String(x.endsAt));
}
export function isPayload(x:unknown,kind:Kind):x is DocumentPayload{
 if(!rec(x)||!exact(x,["title","indigenousTitle","summary","blocks","category","publisher","villageLabel","tags","sourceName","sourceUrl","license","featured","announcement","event","relatedEventId",...(kind==="knowledge"?["knowledge"]:[])]))return false;
 return text(x.title,160,1)&&text(x.indigenousTitle,160)&&text(x.summary,500,1)&&Array.isArray(x.blocks)&&x.blocks.length>=1&&x.blocks.length<=30&&x.blocks.every(b=>rec(b)&&exact(b,["type","text"])&&["heading","paragraph"].includes(String(b.type))&&text(b.text,b.type==="heading"?160:2000,1))&&x.blocks.reduce((n,b)=>n+b.text.length,0)<=10000&&typeof x.category==="string"&&Object.hasOwn(CATEGORIES[kind],x.category)&&text(x.publisher,120,1)&&text(x.villageLabel,CONTENT_VILLAGE_LABEL_MAX_LENGTH)&&Array.isArray(x.tags)&&x.tags.length<=12&&new Set(x.tags).size===x.tags.length&&x.tags.every(t=>text(t,40,1))&&text(x.sourceName,200,1)&&(x.sourceUrl===null||url(x.sourceUrl))&&text(x.license,200,1)&&(x.featured===null||window(x.featured))&&(kind==="news"?(x.announcement===null||window(x.announcement))&&x.event===null&&(x.relatedEventId===null||isUuid(x.relatedEventId)):kind==="knowledge"?x.featured===null&&x.announcement===null&&x.event===null&&x.relatedEventId===null&&isKnowledgeMetadata(x.knowledge,x.blocks.length):x.announcement===null&&isEventInfo(x.event)&&x.relatedEventId===null);
}
export function isMutation(x:unknown):x is Mutation{
 if(!rec(x)||!isUuid(x.id)||!isKind(x.kind)||!ACTIONS.includes(x.action as Action)||!integer(x.expectedVersion,0,2147483647)||!text(x.note,400))return false;
 if(x.kind==="knowledge"&&(typeof x.context!=="string"||! /^[a-f0-9]{64}$/.test(x.context)))return false;
 const keys=["id","kind","action","expectedVersion","note",...(x.kind==="knowledge"?["context"]:[])];
 if(x.action==="create")return exact(x,[...keys,"slug","payload"])&&x.expectedVersion===0&&isSlug(x.slug)&&isPayload(x.payload,x.kind);
 if(x.expectedVersion<1||!x.note)return false;
 if(x.action==="save")return exact(x,[...keys,"payload"])&&isPayload(x.payload,x.kind);
 if(x.action==="approve")return exact(x,[...keys,"rightsEvidence","cultureEvidence"])&&text(x.rightsEvidence,500,1)&&text(x.cultureEvidence,500,1);
 if(x.action==="schedule")return exact(x,[...keys,"publishAt"])&&isInstant(x.publishAt);
 return exact(x,keys);
}
const eventStates=["pending","upcoming","ongoing","ended","postponed","cancelled"];
const regStates=["none","unconfigured","not-open","open","closed"];
export function eventState(e:EventInfo,now:number):NonNullable<PublicItem["eventState"]>{
 if(e.override!=="none")return e.override;
 if(e.dateState==="pending")return "pending";
 return now<Date.parse(e.startsAt!)?"upcoming":now<Date.parse(e.endsAt!)?"ongoing":"ended";
}
export function registrationState(e:EventInfo,now:number):NonNullable<PublicItem["registrationState"]>{
 if(e.registrationMode!=="external")return e.registrationMode;
 if(e.override!=="none"||now>=Date.parse(e.registrationClosesAt!))return "closed";
 return now<Date.parse(e.registrationOpensAt!)?"not-open":"open";
}
export const activeWindow=(w:Window|null,now:number)=>w!==null&&Date.parse(w.from)<=now&&now<Date.parse(w.until);
export function allowedActions(identity:Identity,row:WorkflowItem):Action[]{
 if(identity.level==="password")return [];
 const role=(r:string)=>identity.grants.some(g=>g.scope===row.kind&&g.role===r),own=identity.id===row.ownerId,a:Action[]=[];
 if(own&&role("content-editor")&&["draft","returned"].includes(row.state)){a.push("save","submit");if(!row.hasPublicVersion)a.push("archive");}
 if(own&&role("content-editor")&&["published","withdrawn"].includes(row.state))a.push("revise");
 if(!own&&role("content-reviewer")&&row.state==="submitted")a.push("return","approve");
 if(!own&&row.reviewerId!==identity.id&&role("content-publisher")&&row.state==="approved")a.push("publish","schedule");
 if(role("content-publisher")&&row.state==="scheduled")a.push("cancelSchedule");
 if(role("content-publisher")&&row.hasPublicVersion)a.push("withdraw");
 return a;
}
function item(x:unknown,detail=false):x is WorkflowItem|WorkflowDetail{
 if(!rec(x)||!exact(x,["id","kind","slug","ownerId","reviewerId","state","version","revision","updatedAt","title","publishAt","hasPublicVersion",...(detail?["payload","note","rightsEvidence","cultureEvidence"]:[])]))return false;
 return isUuid(x.id)&&isKind(x.kind)&&isSlug(x.slug)&&isUuid(x.ownerId)&&(x.reviewerId===null||isUuid(x.reviewerId))&&STATES.includes(x.state as State)&&integer(x.version,1)&&integer(x.revision,1)&&isInstant(x.updatedAt)&&text(x.title,160,1)&&maybeInstant(x.publishAt)&&typeof x.hasPublicVersion==="boolean"&&(!detail||isPayload(x.payload,x.kind)&&text(x.note,400)&&(x.rightsEvidence===null||text(x.rightsEvidence,500,1))&&(x.cultureEvidence===null||text(x.cultureEvidence,500,1)));
}
export const isWorkflowItem=(x:unknown):x is WorkflowItem=>item(x);
export const isWorkflowDetail=(x:unknown):x is WorkflowDetail=>item(x,true);
export function isWorkflowResult(x:unknown):x is WorkflowResult{return rec(x)&&exact(x,["schemaVersion","generation","identity","kind","total","page","limit","items","detail",...(x.kind==="knowledge"?["context"]:[])])&&(x.kind!=="knowledge"||typeof x.context==="string"&&/^[a-f0-9]{64}$/.test(x.context))&&x.schemaVersion===CONTENT_VERSION&&x.generation===GENERATION&&isIdentity(x.identity)&&isKind(x.kind)&&integer(x.total,0)&&integer(x.page,1,2000)&&integer(x.limit,1,50)&&Array.isArray(x.items)&&x.items.length<=x.limit&&x.items.every(isWorkflowItem)&&(x.detail===null||isWorkflowDetail(x.detail));}
export function isPublicItem(x:unknown):x is PublicItem{
 if(!rec(x)||!exact(x,["id","kind","slug","revision","publishedAt","updatedAt","payload","featuredActive","announcementActive","eventState","registrationState"]))return false;
 return isUuid(x.id)&&isKind(x.kind)&&isSlug(x.slug)&&integer(x.revision,1)&&isInstant(x.publishedAt)&&isInstant(x.updatedAt)&&isPayload(x.payload,x.kind)&&typeof x.featuredActive==="boolean"&&typeof x.announcementActive==="boolean"&&(x.kind!=="events"?x.eventState===null&&x.registrationState===null:x.payload.event?.participation==="public"&&eventStates.includes(String(x.eventState))&&regStates.includes(String(x.registrationState)));
}
export function isPublicResult(x:unknown):x is PublicResult{return rec(x)&&exact(x,["schemaVersion","generation","kind","total","page","limit","items"])&&x.schemaVersion===CONTENT_VERSION&&x.generation===GENERATION&&isKind(x.kind)&&integer(x.total,0)&&integer(x.page,1,2000)&&integer(x.limit,1,50)&&Array.isArray(x.items)&&x.items.length<=x.limit&&x.items.every(isPublicItem)&&new Set(x.items.map(i=>i.id)).size===x.items.length&&x.items.every(i=>i.kind===x.kind);}
function number(s:unknown,def:number,max:number){if(s===undefined)return def;return typeof s==="string"&&/^[1-9]\d{0,4}$/.test(s)&&integer(Number(s),1,max)?Number(s):null;}
export function parsePublicQuery(kind:Kind,x:unknown):PublicQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["q","category","page","limit","from","to","sort","state","village"].includes(k)))return null;
 const village=x.village===undefined?"":eventVillageLabel(x.village);
 if(village===null||(kind!=="events"&&x.village!==undefined))return null;
 const q=x.q??"",c=x.category??"all",p=number(x.page,1,2000),l=number(x.limit,20,50),from=x.from||null,to=x.to||null,sort=x.sort??(kind==="events"?"upcoming":"latest"),state=x.state??"all";
 if(!text(q,100)||typeof c!=="string"||c!=="all"&&!Object.hasOwn(CATEGORIES[kind],c)||p===null||l===null||!(from===null||isDay(from))||!(to===null||isDay(to))||from&&to&&from>to||!(sort==="latest"||sort==="oldest"||sort==="upcoming"&&kind==="events")||!(state==="all"||kind==="events"&&eventStates.includes(String(state))))return null;
 return {kind,q:q.normalize("NFC"),category:c,page:p,limit:l,from,to,sort,state:state as PublicQuery["state"],...(village?{village}:{})};
}
export const queryString=(q:PublicQuery)=>new URLSearchParams({q:q.q,category:q.category,page:String(q.page),limit:String(q.limit),sort:q.sort,state:q.state,...(q.from?{from:q.from}:{}),...(q.to?{to:q.to}:{}),...(q.village?{village:q.village}:{})}).toString();
export const matchesEventVillage=(x:PublicItem,q:PublicQuery):boolean=>
 !q.village||(x.kind==="events"&&eventVillageLabel(x.payload.villageLabel)===q.village);
// Village facet queries are fixed-kind: only "news" and "events" have a village
// facet. Any other kind (including "knowledge" or an unknown string) is rejected
// here and never bound to SQL.
export function parseVillagesQuery(kind:unknown,x:unknown):PublicQuery|null{
 if(kind!=="news"&&kind!=="events")return null;
 if(!rec(x)||Object.entries(x).some(([k,v])=>!["q","category","state","from","to","page","limit"].includes(k)||typeof v!=="string"))return null;
 return parsePublicQuery(kind,x);
}
export function parseEventVillagesQuery(x:unknown):PublicQuery|null{
 return parseVillagesQuery("events",x);
}
export function parseNewsVillagesQuery(x:unknown):PublicQuery|null{
 return parseVillagesQuery("news",x);
}
export function matchesEventVillagesResult(x:unknown,q:PublicQuery):x is EventVillageResult{
 if(!rec(x)||!exact(x,["schemaVersion","generation","total","page","limit","items"])||
  x.schemaVersion!==CONTENT_VERSION||x.generation!==GENERATION||x.page!==q.page||x.limit!==q.limit||
  !integer(x.total,0)||!Array.isArray(x.items)||x.items.length!==Math.min(q.limit,Math.max(0,x.total-(q.page-1)*q.limit)))return false;
 const seen=new Set<string>();
 let priorCount=Number.MAX_SAFE_INTEGER;
 for(const item of x.items){
  if(!rec(item)||!exact(item,["label","count"])||typeof item.label!=="string"||!item.label||
   eventVillageLabel(item.label)!==item.label||seen.has(item.label)||!integer(item.count,1,priorCount))return false;
  seen.add(item.label);
  priorCount=item.count;
 }
 return true;
}
// Kind-agnostic alias: the village-facet result shape (label/count, count-desc,
// unique NFC labels) is identical for news and events.
export const matchesVillagesResult = matchesEventVillagesResult;
export function parseWorkflowQuery(x:unknown):{page:number;limit:number;id:string|null}|null{
 if(!rec(x)||Object.keys(x).some(k=>!["page","limit","id"].includes(k)))return null;const p=number(x.page,1,2000),l=number(x.limit,20,50),id=x.id??null;
 return p!==null&&l!==null&&(id===null||isUuid(id))?{page:p,limit:l,id}:null;
}
export function blankPayload(kind:Kind):DocumentPayload{return {title:"",indigenousTitle:"",summary:"",blocks:[{type:"paragraph",text:""}],category:Object.keys(CATEGORIES[kind])[0],publisher:"",villageLabel:"",tags:[],sourceName:"",sourceUrl:null,license:"",featured:null,announcement:null,event:kind!=="events"?null:{dateState:"pending",startsAt:null,endsAt:null,allDay:false,override:"none",organizer:"",place:null,locationVisibility:"withheld",participation:"public",participationNotes:"",recordingNotes:"",registrationMode:"unconfigured",registrationUrl:null,registrationOpensAt:null,registrationClosesAt:null},relatedEventId:null,...(kind==="knowledge"?{knowledge:{format:"guide",functions:[],problemTypes:[],keywords:[],synonyms:[],appliesToVersion:"",relatedIds:[],sectionIds:["section-introduction"]} as KnowledgeMetadata}:{})};}
