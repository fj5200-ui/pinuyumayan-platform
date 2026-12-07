import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
import {isHandle} from "./member.ts";
export const CONTACT_MODES=["invite","direct","mutual","closed"] as const;
export type ContactMode=typeof CONTACT_MODES[number];
export type ContactPreferences={discoverable:boolean;mode:ContactMode;shareRead:boolean};
export type ContactSettings={version:number;preferences:ContactPreferences;ownHandle:string|null};
export type Person={handle:string;following:boolean;blocked:boolean};
export type People={following:string[];blocked:string[]};
export const CONVERSATION_STATES=["pending","active","declined","closed"] as const;
export type ConversationState=typeof CONVERSATION_STATES[number];
export type Conversation={id:string;peer:string;state:ConversationState;direction:"incoming"|"outgoing";updatedAt:string;unread:number;canSend:boolean;blockedBySelf:boolean};
export type Message={seq:string;clientId:string;own:boolean;text:string;sentAt:string;status:"saved"|"read"|null};
export type Inbox={items:Conversation[];nextCursor:string|null};
export type Thread={conversation:Conversation;items:Message[];nextBefore:string|null};
export type CommunicationQuery={view:"settings"|"people"}|{view:"lookup";handle:string}|{view:"inbox";filter:"all"|"requests"|"unread";limit:number;cursor:string|null;q?:string}|{view:"thread";id:string;limit:number;before:string|null};
export type CommunicationView=CommunicationQuery["view"];
export type CommunicationEnvelope={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;view:CommunicationView;data:ContactSettings|People|Person|Inbox|Thread};
export type CommunicationMutation={context:string}&({action:"preferences";expectedVersion:number;preferences:ContactPreferences}|{action:"relationship";handle:string;operation:"follow"|"unfollow"|"block"|"unblock"}|{action:"start";handle:string}|{action:"decide";id:string;accept:boolean}|{action:"send";id:string;clientId:string;text:string}|{action:"read";id:string;through:string});
export type CommunicationReceipt={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;action:CommunicationMutation["action"];changed:boolean;conversationId:string|null;messageSeq:string|null};
const rec=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const n=(v:unknown,min:number,max=2147483647):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
export const isInboxSearch=(v:unknown):v is string=>typeof v==="string"&&/^[a-z0-9-]{1,32}$/.test(v);
export const isContext=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export const isSeq=(v:unknown):v is string=>typeof v==="string"&&/^[1-9]\d{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
export const isMessageText=(v:unknown):v is string=>typeof v==="string"&&v.length>=1&&v.length<=2000&&v===v.trim()&&!/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
export function isContactPreferences(v:unknown):v is ContactPreferences{return rec(v)&&exact(v,["discoverable","mode","shareRead"])&&typeof v.discoverable==="boolean"&&typeof v.shareRead==="boolean"&&CONTACT_MODES.includes(v.mode as ContactMode);}
export function parseConversationCursor(v:unknown):{at:string;id:string}|null{if(typeof v!=="string"||v.length!==61)return null;const p=v.split("~");return p.length===2&&iso(p[0])&&isUuid(p[1])?{at:p[0],id:p[1]}:null;}
export function parseCommunicationQuery(x:unknown):CommunicationQuery|null{
 if(!rec(x)||typeof x.view!=="string")return null;
 if(x.view==="settings"||x.view==="people")return exact(x,["view"])?{view:x.view}:null;
 if(x.view==="lookup")return exact(x,["view","handle"])&&isHandle(x.handle)?{view:"lookup",handle:x.handle}:null;
 const limit=x.limit===undefined?20:typeof x.limit==="string"&&/^[1-9]\d?$/.test(x.limit)?Number(x.limit):0;if(!n(limit,1,30))return null;
 if(x.view==="inbox"){
  if(Object.keys(x).some(k=>!["view","filter","limit","cursor","q"].includes(k)))return null;
  const f=x.filter??"all",c=x.cursor??null;if(!(f==="all"||f==="requests"||f==="unread")||!(c===null||parseConversationCursor(c)))return null;
  if(x.q!==undefined&&!isInboxSearch(x.q))return null;
  return {view:"inbox",filter:f,limit,cursor:c as string|null,...(x.q===undefined?{}:{q:x.q})};
 }
 if(x.view==="thread"){
  if(Object.keys(x).some(k=>!["view","id","limit","before"].includes(k))||!isUuid(x.id))return null;
  const before=x.before??null;if(!(before===null||isSeq(before)))return null;
  return {view:"thread",id:x.id,limit,before};
 }
 return null;
}
export function communicationQueryString(q:CommunicationQuery){const p=new URLSearchParams();for(const [k,v] of Object.entries(q))if(v!==null)p.set(k,String(v));return p.toString();}
export function isConversation(v:unknown):v is Conversation{return rec(v)&&exact(v,["id","peer","state","direction","updatedAt","unread","canSend","blockedBySelf"])&&isUuid(v.id)&&isHandle(v.peer)&&CONVERSATION_STATES.includes(v.state as ConversationState)&&(v.direction==="incoming"||v.direction==="outgoing")&&iso(v.updatedAt)&&n(v.unread,0)&&typeof v.canSend==="boolean"&&typeof v.blockedBySelf==="boolean"&&(!v.canSend||v.state==="active"&&!v.blockedBySelf);}
export function isMessage(v:unknown):v is Message{return rec(v)&&exact(v,["seq","clientId","own","text","sentAt","status"])&&isSeq(v.seq)&&isUuid(v.clientId)&&typeof v.own==="boolean"&&isMessageText(v.text)&&iso(v.sentAt)&&(v.own?v.status==="saved"||v.status==="read":v.status===null);}
const handleList=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=500&&v.every(isHandle)&&new Set(v).size===v.length;
export function isCommunicationEnvelope(x:unknown,q:CommunicationQuery):x is CommunicationEnvelope{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","context","view","data"])||x.schemaVersion!=="1.0.0"||x.generation!==GENERATION||x.scope!=="self"||!isContext(x.context)||x.view!==q.view||!rec(x.data))return false;
 const d=x.data;
 if(q.view==="settings")return exact(d,["version","preferences","ownHandle"])&&n(d.version,0)&&isContactPreferences(d.preferences)&&(d.ownHandle===null||isHandle(d.ownHandle));
 if(q.view==="people")return exact(d,["following","blocked"])&&handleList(d.following)&&handleList(d.blocked)&&!d.following.some(h=>(d.blocked as string[]).includes(h));
 if(q.view==="lookup")return exact(d,["handle","following","blocked"])&&d.handle===q.handle&&typeof d.following==="boolean"&&typeof d.blocked==="boolean"&&!(d.following&&d.blocked);
 if(q.view==="inbox"){
  if(!exact(d,["items","nextCursor"])||!Array.isArray(d.items)||d.items.length>q.limit||!d.items.every(isConversation)||new Set(d.items.map(i=>i.id)).size!==d.items.length||!(d.nextCursor===null||parseConversationCursor(d.nextCursor)))return false;
  const items=d.items as Conversation[];
  const key=(i:Conversation)=>i.updatedAt+"~"+i.id;
  if(items.some((i,j)=>j>0&&key(items[j-1])<=key(i)||q.cursor!==null&&key(i)>=q.cursor||q.q!==undefined&&!i.peer.includes(q.q)||q.filter==="unread"&&i.unread===0||q.filter==="requests"&&(i.state!=="pending"||i.direction!=="incoming")))return false;
  return d.nextCursor===null||items.length===q.limit&&d.nextCursor===key(items[items.length-1]);
 }
 if(q.view!=="thread"||!exact(d,["conversation","items","nextBefore"])||!isConversation(d.conversation)||d.conversation.id!==q.id||!Array.isArray(d.items)||d.items.length>q.limit||!d.items.every(isMessage)||!(d.nextBefore===null||isSeq(d.nextBefore)))return false;
 const items=d.items as Message[];
 if(items.some((i,j)=>j>0&&BigInt(items[j-1].seq)>=BigInt(i.seq)||q.before!==null&&BigInt(i.seq)>=BigInt(q.before)))return false;
 return d.nextBefore===null||items.length===q.limit&&d.nextBefore===items[0].seq;
}
export function isCommunicationMutation(v:unknown):v is CommunicationMutation{
 if(!rec(v)||!isContext(v.context)||typeof v.action!=="string")return false;
 const key=["context","action"];
 switch(v.action){
 case "preferences":return exact(v,[...key,"expectedVersion","preferences"])&&n(v.expectedVersion,0,2147483646)&&isContactPreferences(v.preferences);
 case "relationship":return exact(v,[...key,"handle","operation"])&&isHandle(v.handle)&&typeof v.operation==="string"&&["follow","unfollow","block","unblock"].includes(v.operation);
 case "start":return exact(v,[...key,"handle"])&&isHandle(v.handle);
 case "decide":return exact(v,[...key,"id","accept"])&&isUuid(v.id)&&typeof v.accept==="boolean";
 case "send":return exact(v,[...key,"id","clientId","text"])&&isUuid(v.id)&&isUuid(v.clientId)&&isMessageText(v.text);
 case "read":return exact(v,[...key,"id","through"])&&isUuid(v.id)&&isSeq(v.through);
 default:return false;
 }
}
export function isCommunicationReceipt(v:unknown,m:CommunicationMutation):v is CommunicationReceipt{return rec(v)&&exact(v,["schemaVersion","generation","scope","context","action","changed","conversationId","messageSeq"])&&v.schemaVersion==="1.0.0"&&v.generation===GENERATION&&v.scope==="self"&&v.context===m.context&&v.action===m.action&&typeof v.changed==="boolean"&&((m.action==="preferences"||m.action==="relationship")?v.conversationId===null:isUuid(v.conversationId)&&(!("id" in m)||m.id===v.conversationId))&&(m.action==="send"?isSeq(v.messageSeq):v.messageSeq===null);}
