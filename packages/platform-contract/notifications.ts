import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
export const NOTIFICATION_VERSION="1.0.0";
export const FILTERS=["all","unread","security","system","hidden"] as const;
export type Filter=typeof FILTERS[number];
export const EVENTS=["login_success","session_revoked","return","approve","publish","schedule","withdraw","cancelSchedule"] as const;
export type NotificationEvent=typeof EVENTS[number];
export type NotificationItem={id:string;event:NotificationEvent;category:"security"|"system";occurredAt:string;read:boolean;hidden:boolean;target:{kind:"devices";id:null}|{kind:"news"|"events";id:string}};
export type NotificationQuery={filter:Filter;limit:number;cursor:string|null};
export type NotificationInbox={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";total:number;unread:number;latest:string|null;nextCursor:string|null;query:NotificationQuery;items:NotificationItem[]};
export type NotificationMutation={action:"read"|"unread"|"hide"|"restore";ids:string[]}|{action:"readAll";through:string};
export type NotificationReceipt={changed:number};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:readonly string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const integer=(x:unknown,min:number,max=2147483647):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
export const isNotificationId=(v:unknown):v is string=>typeof v==="string"&&/^[sc]:[1-9]\d{0,18}$/.test(v);
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
export function parseNotificationCursor(x:unknown):{at:string;id:string}|null{
 if(typeof x!=="string"||x.length>50)return null;const p=x.split("~");return p.length===2&&iso(p[0])&&isNotificationId(p[1])?{at:p[0],id:p[1]}:null;
}
export function parseNotificationQuery(x:unknown):NotificationQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["filter","limit","cursor"].includes(k)))return null;
 const filter=x.filter??"all",limit=x.limit===undefined?20:typeof x.limit==="string"&&/^[1-9]\d?$/.test(x.limit)?Number(x.limit):0,cursor=x.cursor??null;
 if(!FILTERS.includes(filter as Filter)||!integer(limit,1,50)||!(cursor===null||parseNotificationCursor(cursor)))return null;
 return {filter:filter as Filter,limit,cursor:cursor as string|null};
}
export const notificationQueryString=(q:NotificationQuery)=>new URLSearchParams({filter:q.filter,limit:String(q.limit),...(q.cursor?{cursor:q.cursor}:{})}).toString();
export function isNotificationItem(x:unknown):x is NotificationItem{
 if(!rec(x)||!exact(x,["id","event","category","occurredAt","read","hidden","target"])||!isNotificationId(x.id)||!EVENTS.includes(x.event as NotificationEvent)||!iso(x.occurredAt)||typeof x.read!=="boolean"||typeof x.hidden!=="boolean"||!rec(x.target)||!exact(x.target,["kind","id"]))return false;
 const security=x.event==="login_success"||x.event==="session_revoked";
 return security?x.category==="security"&&x.id.startsWith("s:")&&!x.hidden&&x.target.kind==="devices"&&x.target.id===null:x.category==="system"&&x.id.startsWith("c:")&&(x.target.kind==="news"||x.target.kind==="events")&&isUuid(x.target.id);
}
export const notificationCursor=(x:NotificationItem)=>x.occurredAt+"~"+x.id;
export function isNotificationInbox(x:unknown,q?:NotificationQuery):x is NotificationInbox{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","total","unread","latest","nextCursor","query","items"])||x.schemaVersion!==NOTIFICATION_VERSION||x.generation!==GENERATION||x.scope!=="self"||!integer(x.total,0)||!integer(x.unread,0)||!rec(x.query)||!exact(x.query,["filter","limit","cursor"])||!(x.latest===null||parseNotificationCursor(x.latest))||!(x.nextCursor===null||parseNotificationCursor(x.nextCursor)))return false;
 const f=parseNotificationQuery({...x.query,limit:String(x.query.limit),cursor:x.query.cursor??undefined});
 if(!f||x.query.limit!==f.limit||(q&&(q.filter!==f.filter||q.limit!==f.limit||q.cursor!==f.cursor))||!Array.isArray(x.items)||x.items.length>f.limit||x.items.length>x.total||!x.items.every(isNotificationItem)||new Set(x.items.map(i=>i.id)).size!==x.items.length)return false;
 const items=x.items as NotificationItem[];
 if(x.latest===null&&(x.unread>0||items.some(i=>!i.hidden)))return false;
 if(f.filter==="unread"&&x.total!==x.unread||f.filter==="all"&&x.unread>x.total)return false;
 if(items.some(i=>f.filter==="hidden"?!i.hidden:i.hidden||f.filter==="unread"&&i.read||f.filter==="security"&&i.category!=="security"||f.filter==="system"&&i.category!=="system"))return false;
 if(items.some((i,n)=>n>0&&notificationCursor(items[n-1])<=notificationCursor(i)))return false;
 if(f.cursor&&items.some(i=>notificationCursor(i)>=f.cursor!))return false;
 if(x.latest!==null&&items.some(i=>!i.hidden&&notificationCursor(i)>String(x.latest)))return false;
 return x.nextCursor===null||items.length===f.limit&&x.nextCursor===notificationCursor(items[items.length-1]);
}
export function isNotificationMutation(x:unknown):x is NotificationMutation{
 if(!rec(x))return false;
 if(x.action==="readAll")return exact(x,["action","through"])&&!!parseNotificationCursor(x.through);
 return exact(x,["action","ids"])&&["read","unread","hide","restore"].includes(String(x.action))&&Array.isArray(x.ids)&&x.ids.length>=1&&x.ids.length<=50&&x.ids.every(isNotificationId)&&new Set(x.ids).size===x.ids.length;
}
export const isNotificationReceipt=(x:unknown):x is NotificationReceipt=>rec(x)&&exact(x,["changed"])&&integer(x.changed,0);
export function notificationHref(x:NotificationItem):string{
 if(!isNotificationItem(x))throw Error("invalid notification target");
 return x.target.kind==="devices"?"/member/devices":"/cms/"+x.target.kind+"?id="+encodeURIComponent(x.target.id);
}
export const EVENT_LABELS:Record<NotificationEvent,string>={login_success:"帳號登入成功",session_revoked:"其他登入工作階段已撤銷",return:"內容已退回修正",approve:"內容已核准",publish:"內容已發布",schedule:"內容已設定排程發布",withdraw:"內容已取消發布",cancelSchedule:"內容已取消排程"};
