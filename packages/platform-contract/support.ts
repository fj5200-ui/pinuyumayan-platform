import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
import {isContext} from "./communication.ts";
import {parseCursor} from "./member.ts";
export const SUPPORT_CATEGORIES={website:"網站功能異常",language:"族語與音檔",culture:"文化資料更正",account:"會員使用問題",media:"影音播放問題",suggestion:"功能建議",accessibility:"無障礙問題",other:"一般聯絡"} as const;
export const SUPPORT_STATES={received:"已受理",processing:"處理中",waiting:"等待補充",resolved:"已解決",closed:"已結案",withdrawn:"已撤回"} as const;
export const SUPPORT_PRIORITIES={general:"一般",important:"重要",urgent:"緊急"} as const;
export const SUPPORT_DETAILS={website:["首頁","文化探索","部落地圖","影音典藏","族語學習","活動消息","最新消息","搜尋","社群","會員","其他"],language:["南王","知本","建和","西群","不確定"],accessibility:["鍵盤操作","螢幕閱讀器","文字閱讀","觸控操作","動態效果","其他"]} as const;
export type SupportCategory=keyof typeof SUPPORT_CATEGORIES;export type SupportState=keyof typeof SUPPORT_STATES;export type SupportPriority=keyof typeof SUPPORT_PRIORITIES;export type SupportView="mine"|"queue";
export type SupportAction="create"|"claim"|"reply"|"note"|"close"|"reopen"|"withdraw";
export type SupportQuery={view:SupportView;state:SupportState|"all";category:SupportCategory|"all";limit:number;cursor:string|null;id:string|null;before:number|null};
type Base={view:SupportView;id:string;opId:string;expectedVersion:number};
export type SupportCommand=Base&({action:"create";category:SupportCategory;subject:string;body:string;detail:string|null;reference:string|null;source:string|null;consent:true}|{action:"claim";priority:SupportPriority}|{action:"reply";message:string;nextState:"processing"|"waiting"|"resolved"|null}|{action:"note"|"close"|"reopen"|"withdraw";message:string});
export type SupportMutation=SupportCommand&{context:string};
export type SupportCase={id:string;category:SupportCategory;subject:string;detail:string|null;reference:string|null;source:string|null;state:SupportState;priority:SupportPriority;version:number;createdAt:string;updatedAt:string;assigned:boolean;actions:SupportAction[]};
export type SupportEvent={version:number;action:SupportAction;actor:"member"|"staff";message:string|null;state:SupportState;createdAt:string;internal:boolean};
export type SupportData={items:SupportCase[];nextCursor:string|null;case:SupportCase|null;events:SupportEvent[];nextBefore:number|null};
export type SupportEnvelope={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;view:SupportView;data:SupportData};
export type SupportReceipt={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;id:string;opId:string;action:SupportAction;version:number;state:SupportState;changed:boolean};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:string[])=>Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const n=(x:unknown,min:number,max=2147483647):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const enumOf=<T extends object>(m:T,x:unknown):x is keyof T=>typeof x==="string"&&Object.hasOwn(m,x);
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
export const supportText=(x:unknown,max:number,min=1,multi=false):x is string=>typeof x==="string"&&x.length>=min&&x.length<=max&&x===x.trim()&&!(multi?/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u:/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u).test(x);
const opt=(x:unknown,max:number)=>x===null||supportText(x,max);
const detailValid=(c:SupportCategory,d:unknown)=>Object.hasOwn(SUPPORT_DETAILS,c)?(SUPPORT_DETAILS[c as keyof typeof SUPPORT_DETAILS] as readonly string[]).includes(d as string):d===null;
const action=(x:unknown):x is SupportAction=>typeof x==="string"&&["create","claim","reply","note","close","reopen","withdraw"].includes(x);
export function parseSupportQuery(x:unknown):SupportQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["view","state","category","limit","cursor","id","before"].includes(k)))return null;
 const v=x.view??"mine",state=x.state??"all",category=x.category??"all",cursor=x.cursor??null,id=x.id??null;
 const parse=(y:unknown,d:number,max:number)=>y===undefined?d:typeof y==="string"&&/^[1-9]\d{0,9}$/.test(y)&&n(Number(y),1,max)?Number(y):null;
 const limit=parse(x.limit,20,30),before=x.before===undefined?null:parse(x.before,0,2147483647);
 if((v!=="mine"&&v!=="queue")||!(state==="all"||enumOf(SUPPORT_STATES,state))||!(category==="all"||enumOf(SUPPORT_CATEGORIES,category))||limit===null||!(id===null||isUuid(id))||!(cursor===null||parseCursor(cursor))||x.before!==undefined&&before===null||id===null&&before!==null||id!==null&&(cursor!==null||state!=="all"||category!=="all"))return null;
 return {view:v,state,category,limit,cursor:cursor as string|null,id,before};
}
export const supportQueryString=(q:SupportQuery)=>new URLSearchParams(Object.entries(q).filter(([,v])=>v!==null).map(([k,v])=>[k,String(v)])).toString();
export function isSupportMutation(x:unknown):x is SupportMutation{
 if(!rec(x)||!isContext(x.context)||!isUuid(x.id)||!isUuid(x.opId)||!(x.view==="mine"||x.view==="queue")||!action(x.action)||!n(x.expectedVersion,0,2147483646))return false;
 const keys=["view","id","opId","expectedVersion","action","context"];
 if(x.action==="create")return x.view==="mine"&&x.expectedVersion===0&&exact(x,[...keys,"category","subject","body","detail","reference","source","consent"])&&enumOf(SUPPORT_CATEGORIES,x.category)&&supportText(x.subject,120)&&supportText(x.body,4000,1,true)&&detailValid(x.category,x.detail)&&opt(x.reference,500)&&opt(x.source,500)&&x.consent===true;
 if(x.expectedVersion<1)return false;
 if(x.action==="claim")return x.view==="queue"&&exact(x,[...keys,"priority"])&&enumOf(SUPPORT_PRIORITIES,x.priority);
 if(x.action==="reply")return exact(x,[...keys,"message","nextState"])&&supportText(x.message,2000,1,true)&&(x.view==="mine"?x.nextState===null:x.nextState==="processing"||x.nextState==="waiting"||x.nextState==="resolved");
 if(x.action==="note"&&x.view!=="queue"||["reopen","withdraw"].includes(x.action)&&x.view!=="mine")return false;
 return exact(x,[...keys,"message"])&&supportText(x.message,2000,1,true);
}
export function isSupportCase(x:unknown,v:SupportView):x is SupportCase{
 if(!rec(x)||!exact(x,["id","category","subject","detail","reference","source","state","priority","version","createdAt","updatedAt","assigned","actions"])||!isUuid(x.id)||!enumOf(SUPPORT_CATEGORIES,x.category)||!supportText(x.subject,120)||!detailValid(x.category,x.detail)||!opt(x.reference,500)||!opt(x.source,500)||!enumOf(SUPPORT_STATES,x.state)||!enumOf(SUPPORT_PRIORITIES,x.priority)||!n(x.version,1)||!iso(x.createdAt)||!iso(x.updatedAt)||x.updatedAt<x.createdAt||typeof x.assigned!=="boolean"||!Array.isArray(x.actions)||x.actions.length>6||!x.actions.every(a=>action(a)&&a!=="create")||new Set(x.actions).size!==x.actions.length)return false;
 return v==="mine"?!x.actions.includes("claim")&&!x.actions.includes("note"):!x.actions.includes("withdraw")&&!x.actions.includes("reopen");
}
function isEvent(x:unknown,v:SupportView):x is SupportEvent{
 return rec(x)&&exact(x,["version","action","actor","message","state","createdAt","internal"])&&n(x.version,1)&&action(x.action)&&(x.actor==="member"||x.actor==="staff")&&(x.message===null||supportText(x.message,x.action==="create"?4000:2000,1,true))&&enumOf(SUPPORT_STATES,x.state)&&iso(x.createdAt)&&typeof x.internal==="boolean"&&x.internal===(x.action==="note")&&(v==="queue"||!x.internal);
}
export function isSupportEnvelope(x:unknown,q:SupportQuery):x is SupportEnvelope{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","context","view","data"])||x.schemaVersion!=="1.0.0"||x.generation!==GENERATION||x.scope!=="self"||!isContext(x.context)||x.view!==q.view||!rec(x.data)||!exact(x.data,["items","nextCursor","case","events","nextBefore"])||!Array.isArray(x.data.items)||!Array.isArray(x.data.events))return false;
 const d=x.data;
 if(!Array.isArray(d.items)||!Array.isArray(d.events))return false;
 if(q.id!==null){if(d.items.length||d.nextCursor!==null||!isSupportCase(d.case,q.view)||d.case.id!==q.id||d.events.length>q.limit||!d.events.every(e=>isEvent(e,q.view)))return false;
  const rows=d.events as SupportEvent[],caseVersion=d.case.version;if(rows.some((e,i)=>e.version>caseVersion||(q.before!==null&&e.version>=q.before)||i>0&&rows[i-1].version<=e.version))return false;
  return d.nextBefore===null||rows.length===q.limit&&d.nextBefore===rows[rows.length-1].version;
 }
 if(d.case!==null||d.events.length||d.nextBefore!==null||d.items.length>q.limit||!d.items.every(i=>isSupportCase(i,q.view)))return false;
 const rows=d.items as SupportCase[],key=(i:SupportCase)=>i.updatedAt+"~"+i.id;
 return new Set(rows.map(i=>i.id)).size===rows.length&&rows.every((i,j)=>(j===0||key(rows[j-1])>key(i))&&(q.cursor===null||key(i)<q.cursor)&&(q.state==="all"||i.state===q.state)&&(q.category==="all"||i.category===q.category))&&(d.nextCursor===null||rows.length===q.limit&&d.nextCursor===key(rows[rows.length-1]));
}
export function isSupportReceipt(x:unknown,m:SupportMutation):x is SupportReceipt{
 return rec(x)&&exact(x,["schemaVersion","generation","scope","context","id","opId","action","version","state","changed"])&&x.schemaVersion==="1.0.0"&&x.generation===GENERATION&&x.scope==="self"&&x.context===m.context&&x.id===m.id&&x.opId===m.opId&&x.action===m.action&&x.version===m.expectedVersion+1&&enumOf(SUPPORT_STATES,x.state)&&typeof x.changed==="boolean"&&(m.action!=="create"||x.state==="received")&&(m.action!=="close"||x.state==="closed")&&(m.action!=="withdraw"||x.state==="withdrawn");
}
