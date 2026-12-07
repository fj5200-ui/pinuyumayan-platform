import {GENERATION} from "./status.ts";
import {notificationCursor,type NotificationInbox} from "./notifications.ts";
import {isContext} from "./communication.ts";
export const ATTENTION_VERSION="1.1.0";
export type AttentionPreferences={editorialAttention:boolean;supportAttention:boolean;quietEnabled:boolean;quietStart:string|null;quietEnd:string|null};
export type AttentionUpdate={context:string;expectedVersion:number;preferences:AttentionPreferences};
export type AttentionSnapshot={schemaVersion:"1.1.0";generation:typeof GENERATION;scope:"self";context:string;version:number;preferences:AttentionPreferences};
export const DEFAULT_ATTENTION:AttentionPreferences={editorialAttention:true,supportAttention:true,quietEnabled:false,quietStart:null,quietEnd:null};
const record=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const version=(x:unknown):x is number=>typeof x==="number"&&Number.isInteger(x)&&x>=0&&x<=2147483647;
export const isClock=(x:unknown):x is string=>typeof x==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x);
export function isAttentionPreferences(x:unknown):x is AttentionPreferences{
 if(!record(x)||!exact(x,["editorialAttention","supportAttention","quietEnabled","quietStart","quietEnd"])||typeof x.editorialAttention!=="boolean"||typeof x.supportAttention!=="boolean"||typeof x.quietEnabled!=="boolean")return false;
 return x.quietStart===null&&x.quietEnd===null?!x.quietEnabled:isClock(x.quietStart)&&isClock(x.quietEnd)&&x.quietStart!==x.quietEnd;
}
export function isAttentionUpdate(x:unknown):x is AttentionUpdate{return record(x)&&exact(x,["context","expectedVersion","preferences"])&&isContext(x.context)&&version(x.expectedVersion)&&isAttentionPreferences(x.preferences);}
export function isAttentionSnapshot(x:unknown):x is AttentionSnapshot{return record(x)&&exact(x,["schemaVersion","generation","scope","context","version","preferences"])&&x.schemaVersion===ATTENTION_VERSION&&x.generation===GENERATION&&x.scope==="self"&&isContext(x.context)&&version(x.version)&&isAttentionPreferences(x.preferences)&&(x.version!==0||JSON.stringify(x.preferences)===JSON.stringify(DEFAULT_ATTENTION)||x.preferences.editorialAttention===true&&x.preferences.supportAttention===true&&x.preferences.quietEnabled===false&&x.preferences.quietStart===null&&x.preferences.quietEnd===null);}
const minute=(x:string)=>Number(x.slice(0,2))*60+Number(x.slice(3));
export function quietAt(p:AttentionPreferences,now:number):boolean{
 if(!isAttentionPreferences(p)||!p.quietEnabled||p.quietStart===null||p.quietEnd===null||!Number.isFinite(now))return false;
 // Taipei is UTC+08:00; compare local minute using explicit timezone, not device timezone.
 const current=((Math.floor(now/60000)+480)%1440+1440)%1440,a=minute(p.quietStart),b=minute(p.quietEnd);
 return a<b?current>=a&&current<b:current>=a||current<b;
}
export function shouldRing(previous:string|null,inbox:NotificationInbox,p:AttentionPreferences|null,now:number):boolean{
 const item=inbox.items[0];
 // Only a newly observed, genuinely unread latest event can animate. An older unread count
 // cannot turn an already-read latest event into a new notification.
 if(previous===null||inbox.latest===null||inbox.latest<=previous||!item||item.hidden||item.read||notificationCursor(item)!==inbox.latest||inbox.unread===0)return false;
 if(item.category==="security")return true;
 return !!p&&isAttentionPreferences(p)&&(item.category==="support"?p.supportAttention:p.editorialAttention)&&!quietAt(p,now);
}
