import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
import {parseNotificationCursor,parseNotificationQuery,isNotificationId,type NotificationQuery} from "./notification-query.ts";
export {FILTERS,parseNotificationCursor,parseNotificationQuery,isNotificationId,notificationQueryString} from "./notification-query.ts";
export type {Filter,NotificationQuery} from "./notification-query.ts";
export const NOTIFICATION_VERSION="1.1.0";
export const EVENTS=["login_success","session_revoked","return","approve","publish","schedule","withdraw","cancelSchedule","support_reply","support_waiting","support_resolved","support_closed","support_member_reply","support_member_closed","support_reopened","support_withdrawn"] as const;
export type NotificationEvent=typeof EVENTS[number];
export type NotificationItem={id:string;event:NotificationEvent;category:"security"|"system"|"support";occurredAt:string;read:boolean;hidden:boolean;target:{kind:"devices";id:null}|{kind:"news"|"events"|"knowledge"|"support-case"|"support-queue";id:string}};
export type NotificationInbox={schemaVersion:"1.1.0";generation:typeof GENERATION;scope:"self";total:number;unread:number;latest:string|null;nextCursor:string|null;query:NotificationQuery;items:NotificationItem[]};
export type NotificationMutation={action:"read"|"unread"|"hide"|"restore";ids:string[]}|{action:"readAll";through:string};
export type NotificationReceipt={changed:number};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:readonly string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const integer=(x:unknown,min:number,max=2147483647):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
export function isNotificationItem(x:unknown):x is NotificationItem{
 if(!rec(x)||!exact(x,["id","event","category","occurredAt","read","hidden","target"])||!isNotificationId(x.id)||!EVENTS.includes(x.event as NotificationEvent)||!iso(x.occurredAt)||typeof x.read!=="boolean"||typeof x.hidden!=="boolean"||!rec(x.target)||!exact(x.target,["kind","id"]))return false;
 const security=x.event==="login_success"||x.event==="session_revoked";
 if(security)return x.category==="security"&&x.id.startsWith("s:")&&!x.hidden&&x.target.kind==="devices"&&x.target.id===null;
 if(String(x.event).startsWith("support_")){
  const owner=["support_reply","support_waiting","support_resolved","support_closed"].includes(String(x.event));
  return x.category==="support"&&x.id.startsWith("h:")&&x.target.kind===(owner?"support-case":"support-queue")&&isUuid(x.target.id)&&x.target.id===x.id.split(":")[1];
 }
 return x.category==="system"&&x.id.startsWith("c:")&&(x.target.kind==="news"||x.target.kind==="events"||x.target.kind==="knowledge")&&isUuid(x.target.id);
}
export const notificationCursor=(x:NotificationItem)=>x.occurredAt+"~"+x.id;
export function isNotificationInbox(x:unknown,q?:NotificationQuery):x is NotificationInbox{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","total","unread","latest","nextCursor","query","items"])||x.schemaVersion!==NOTIFICATION_VERSION||x.generation!==GENERATION||x.scope!=="self"||!integer(x.total,0)||!integer(x.unread,0)||!rec(x.query)||!exact(x.query,["filter","limit","cursor"])||!(x.latest===null||parseNotificationCursor(x.latest))||!(x.nextCursor===null||parseNotificationCursor(x.nextCursor)))return false;
 const f=parseNotificationQuery({...x.query,limit:String(x.query.limit),cursor:x.query.cursor??undefined});
 if(!f||x.query.limit!==f.limit||(q&&(q.filter!==f.filter||q.limit!==f.limit||q.cursor!==f.cursor))||!Array.isArray(x.items)||x.items.length>f.limit||x.items.length>x.total||!x.items.every(isNotificationItem)||new Set(x.items.map(i=>i.id)).size!==x.items.length)return false;
 const items=x.items as NotificationItem[];
 if(x.latest===null&&(x.unread>0||items.some(i=>!i.hidden)))return false;
 if(f.filter==="unread"&&x.total!==x.unread||f.filter==="all"&&x.unread>x.total)return false;
 if(items.some(i=>f.filter==="hidden"?!i.hidden:i.hidden||f.filter==="unread"&&i.read||f.filter==="security"&&i.category!=="security"||f.filter==="system"&&i.category!=="system"||f.filter==="support"&&i.category!=="support"))return false;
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
 if(x.target.kind==="support-case")return "/support/cases/"+encodeURIComponent(x.target.id);
 if(x.target.kind==="support-queue")return "/cms/support/"+encodeURIComponent(x.target.id);
 return x.target.kind==="devices"?"/member/devices":"/cms/"+x.target.kind+"?id="+encodeURIComponent(x.target.id);
}
export const EVENT_LABELS:Record<NotificationEvent,string>={login_success:"帳號登入成功",session_revoked:"其他登入工作階段已撤銷",return:"內容已退回修正",approve:"內容已核准",publish:"內容已發布",schedule:"內容已設定排程發布",withdraw:"內容已取消發布",cancelSchedule:"內容已取消排程",support_reply:"客服已回覆案件",support_waiting:"客服請您補充案件資料",support_resolved:"客服已提出案件解決結果",support_closed:"客服已結束案件",support_member_reply:"會員已補充案件資料",support_member_closed:"會員已確認案件結案",support_reopened:"會員已重新開啟案件",support_withdrawn:"會員已撤回案件"};
