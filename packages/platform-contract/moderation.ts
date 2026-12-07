import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
import {parseCursor} from "./member.ts";
import {isContext} from "./communication.ts";
export const REPORT_CATEGORIES={culture:"文化公開限制",rights:"著作與使用權利",privacy:"隱私或個人資料",harassment:"騷擾或不當言論",spam:"垃圾或濫用內容",other:"其他"} as const;
export const CASE_STATES={pending:"待審查",investigating:"調查中",dismissed:"不成立",restricted:"已下架",appealed:"申訴審查中",restored:"解除下架",upheld:"維持下架"} as const;
export const RISKS={general:"一般",important:"重要",urgent:"緊急"} as const;
export type ReportCategory=keyof typeof REPORT_CATEGORIES;export type CaseState=keyof typeof CASE_STATES;export type Risk=keyof typeof RISKS;
export type ReportView="mine"|"received"|"review";
export type ReportQuery={view:ReportView;state:CaseState|"all";risk:Risk|"all";kind:"all"|"post"|"comment";limit:number;cursor:string|null};
export type ReportCommand={action:"create";id:string;targetId:string;targetVersion:number;category:ReportCategory;detail:string}|{action:"claim";id:string;expectedVersion:number;risk:Risk}|{action:"classify";id:string;expectedVersion:number;risk:Risk}|{action:"decide";id:string;expectedVersion:number;decision:"dismiss"|"restrict"|"restore"|"uphold";reason:string}|{action:"appeal";id:string;expectedVersion:number;reason:string};
export type ReportMutation=ReportCommand&{context:string};
export type ReportItem={id:string;targetId:string;targetKind:"post"|"comment";targetVersion:number;version:number;category:ReportCategory;risk:Risk;state:CaseState;updatedAt:string;detail:string|null;evidence:string|null;decisionReason:string|null;appealReason:string|null;finalReason:string|null;canClaim:boolean;canClassify:boolean;canDecide:boolean;canRestrict:boolean;canAppeal:boolean};
export type ReportPage={items:ReportItem[];nextCursor:string|null};
export type ReportEnvelope={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;view:ReportView;data:ReportPage};
export type ReportReceipt={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;action:ReportCommand["action"];id:string;version:number;state:CaseState;changed:boolean};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const number=(v:unknown,min:number,max=2147483647):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const category=(x:unknown):x is ReportCategory=>typeof x==="string"&&Object.hasOwn(REPORT_CATEGORIES,x);
const risk=(x:unknown):x is Risk=>typeof x==="string"&&Object.hasOwn(RISKS,x);
const state=(x:unknown):x is CaseState=>typeof x==="string"&&Object.hasOwn(CASE_STATES,x);
export const isReportText=(x:unknown,max=1000):x is string=>typeof x==="string"&&x.length>=1&&x.length<=max&&x===x.trim()&&!/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
export function parseReportQuery(x:unknown):ReportQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["view","state","risk","kind","limit","cursor"].includes(k)))return null;
 const view=x.view,s=x.state??"all",r=x.risk??"all",kind=x.kind??"all",limit=x.limit===undefined?20:typeof x.limit==="string"&&/^[1-9]\d?$/.test(x.limit)?Number(x.limit):0,cursor=x.cursor??null;
 if(!(view==="mine"||view==="received"||view==="review")||!(s==="all"||state(s))||!(r==="all"||risk(r))||view!=="review"&&r!=="all"||!(kind==="all"||kind==="post"||kind==="comment")||!number(limit,1,30)||!(cursor===null||parseCursor(cursor)))return null;
 return {view,state:s,risk:r,kind,limit,cursor:cursor as string|null};
}
export const reportQueryString=(q:ReportQuery)=>new URLSearchParams(Object.entries(q).filter(([,v])=>v!==null).map(([k,v])=>[k,String(v)])).toString();
export function isReportMutation(x:unknown):x is ReportMutation{
 if(!rec(x)||!isContext(x.context)||!isUuid(x.id))return false;
 const base=["context","action","id"],version=[...base,"expectedVersion"];
 if(x.action==="create")return exact(x,[...base,"targetId","targetVersion","category","detail"])&&isUuid(x.targetId)&&x.targetId!==x.id&&number(x.targetVersion,1)&&category(x.category)&&isReportText(x.detail);
 if(!number(x.expectedVersion,1,2147483646))return false;
 if(x.action==="claim"||x.action==="classify")return exact(x,[...version,"risk"])&&risk(x.risk);
 if(x.action==="decide")return exact(x,[...version,"decision","reason"])&&typeof x.decision==="string"&&["dismiss","restrict","restore","uphold"].includes(x.decision)&&isReportText(x.reason,500);
 return x.action==="appeal"&&exact(x,[...version,"reason"])&&isReportText(x.reason,1000);
}
const decided=(s:CaseState)=>["restricted","appealed","restored","upheld"].includes(s);
export function isReportItem(x:unknown,v:ReportView):x is ReportItem{
 if(!rec(x)||!exact(x,["id","targetId","targetKind","targetVersion","version","category","risk","state","updatedAt","detail","evidence","decisionReason","appealReason","finalReason","canClaim","canClassify","canDecide","canRestrict","canAppeal"])||!isUuid(x.id)||!isUuid(x.targetId)||!(x.targetKind==="post"||x.targetKind==="comment")||!number(x.targetVersion,1)||!number(x.version,1)||!category(x.category)||!risk(x.risk)||!state(x.state)||!iso(x.updatedAt))return false;
 for(const [k,max] of [["detail",1000],["evidence",3000],["decisionReason",500],["appealReason",1000],["finalReason",500]] as const)if(x[k]!==null&&!isReportText(x[k],max))return false;
 for(const k of ["canClaim","canClassify","canDecide","canRestrict","canAppeal"])if(typeof x[k]!=="boolean")return false;
 if(x.canRestrict&&(!x.canDecide||x.state!=="investigating")||x.canClassify!==x.canDecide||x.canClaim&&x.canDecide||x.canClaim&&!(x.state==="pending"||x.state==="investigating"||x.state==="appealed")||x.canDecide&&!(x.state==="investigating"||x.state==="appealed"))return false;
 if(v!=="review"&&(x.evidence!==null||x.canClaim||x.canClassify||x.canDecide||x.canRestrict))return false;
 if(v==="mine")return x.detail!==null&&x.decisionReason===null&&x.appealReason===null&&x.finalReason===null&&!x.canAppeal;
 if(v==="received")return x.detail===null&&decided(x.state)&&x.decisionReason!==null&&x.canAppeal===(x.state==="restricted");
 return x.detail!==null&&x.evidence!==null&&!x.canAppeal;
}
export function isReportEnvelope(x:unknown,q:ReportQuery):x is ReportEnvelope{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","context","view","data"])||x.schemaVersion!=="1.0.0"||x.generation!==GENERATION||x.scope!=="self"||!isContext(x.context)||x.view!==q.view||!rec(x.data)||!exact(x.data,["items","nextCursor"])||!Array.isArray(x.data.items)||x.data.items.length>q.limit||!x.data.items.every(i=>isReportItem(i,q.view))||!(x.data.nextCursor===null||parseCursor(x.data.nextCursor)))return false;
 const rows=x.data.items as ReportItem[],key=(i:ReportItem)=>i.updatedAt+"~"+i.id;
 if(new Set(rows.map(i=>i.id)).size!==rows.length||rows.some((i,n)=>n>0&&key(rows[n-1])<=key(i)||q.cursor!==null&&key(i)>=q.cursor||q.state!=="all"&&q.state!==i.state||q.kind!=="all"&&q.kind!==i.targetKind||q.risk!=="all"&&q.risk!==i.risk))return false;
 return x.data.nextCursor===null||rows.length===q.limit&&x.data.nextCursor===key(rows[rows.length-1]);
}
export function isReportReceipt(x:unknown,m:ReportMutation):x is ReportReceipt{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","context","action","id","version","state","changed"])||x.schemaVersion!=="1.0.0"||x.generation!==GENERATION||x.scope!=="self"||x.context!==m.context||x.action!==m.action||x.id!==m.id||!number(x.version,1)||!state(x.state)||typeof x.changed!=="boolean")return false;
 if(m.action==="create")return !x.changed||x.version===1&&x.state==="pending";
 if(!x.changed||x.version!==m.expectedVersion+1)return false;
 if(m.action==="claim"||m.action==="classify")return x.state==="investigating"||x.state==="appealed";
 if(m.action==="appeal")return x.state==="appealed";
 if(m.action==="decide")return x.state===({dismiss:"dismissed",restrict:"restricted",restore:"restored",uphold:"upheld"} as const)[m.decision];
 return false;
}
