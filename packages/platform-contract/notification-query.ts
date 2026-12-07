// Pure navigation/query validation shared by the inbox and login return-target policy.
// This module deliberately has no identity or presentation imports.
export const FILTERS=["all","unread","security","system","support","hidden"] as const;
export type Filter=typeof FILTERS[number];
export type NotificationQuery={filter:Filter;limit:number;cursor:string|null};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const integer=(x:unknown,min:number,max=2147483647):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
export const isNotificationId=(v:unknown):v is string=>{
 if(typeof v!=="string")return false;
 if(/^[sc]:[1-9]\d{0,18}$/.test(v))return true;
 const p=v.split(":");return p.length===3&&p[0]==="h"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(p[1])&&/^[1-9]\d{0,9}$/.test(p[2])&&integer(Number(p[2]),1);
};
export function parseNotificationCursor(x:unknown):{at:string;id:string}|null{
 if(typeof x!=="string"||x.length>74)return null;const p=x.split("~");return p.length===2&&iso(p[0])&&isNotificationId(p[1])?{at:p[0],id:p[1]}:null;
}
export function parseNotificationQuery(x:unknown):NotificationQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["filter","limit","cursor"].includes(k)))return null;
 const filter=x.filter??"all",limit=x.limit===undefined?20:typeof x.limit==="string"&&/^[1-9]\d?$/.test(x.limit)?Number(x.limit):0,cursor=x.cursor??null;
 if(!FILTERS.includes(filter as Filter)||!integer(limit,1,50)||!(cursor===null||parseNotificationCursor(cursor)))return null;
 return {filter:filter as Filter,limit,cursor:cursor as string|null};
}
export const notificationQueryString=(q:NotificationQuery)=>new URLSearchParams({filter:q.filter,limit:String(q.limit),...(q.cursor?{cursor:q.cursor}:{})}).toString();
