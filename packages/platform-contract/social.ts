import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
import {isHandle,parseCursor} from "./member.ts";
import {isContext} from "./communication.ts";
export const TOPICS={culture:"文化知識",history:"歷史與記憶",language:"族語交流",songs:"傳統歌謠",ritual:"祭儀與活動",clothing:"傳統服飾",life:"部落生活",general:"一般交流"} as const;
export type Topic=keyof typeof TOPICS;
export type Audience="private"|"followers"|"public";
export type SocialState="draft"|"pending"|"returned"|"published"|"withdrawn";
export type PostInput={body:string;topic:Topic;audience:Audience;commentsEnabled:boolean};
export type SocialEntry={id:string;parentId:string|null;author:string;own:boolean;body:string;topic:Topic|null;audience:Audience|"inherit";commentsEnabled:boolean;state:SocialState;version:number;updatedAt:string;publishedAt:string|null;reviewReason:string|null;reviewContext:string|null;likes:number;liked:boolean;commentCount:number;canComment:boolean;canReact:boolean};
export type SocialQuery={view:"feed";filter:"latest"|"following"|"mine";topic:Topic|"all";limit:number;cursor:string|null}|{view:"thread";id:string;limit:number;cursor:string|null}|{view:"review";limit:number;cursor:string|null};
export type SocialPage={post:SocialEntry|null;items:SocialEntry[];nextCursor:string|null};
export type SocialEnvelope={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;view:SocialQuery["view"];data:SocialPage};
export type SocialCommand=({action:"createPost";id:string;post:PostInput}|{action:"createComment";id:string;parentId:string;body:string}|{action:"savePost";id:string;expectedVersion:number;post:PostInput}|{action:"saveComment";id:string;expectedVersion:number;body:string}|{action:"submit"|"withdraw";id:string;expectedVersion:number}|{action:"review";id:string;expectedVersion:number;decision:"approve"|"return";reason:string}|{action:"react";id:string;liked:boolean});
export type SocialMutation=SocialCommand&{context:string};
export type SocialReceipt={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;action:SocialCommand["action"];id:string;version:number;state:SocialState;changed:boolean};
const rec=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const n=(v:unknown,min:number,max=2147483647):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const topic=(x:unknown):x is Topic=>typeof x==="string"&&Object.hasOwn(TOPICS,x);
const audience=(x:unknown):x is Audience=>x==="private"||x==="followers"||x==="public";
const state=(x:unknown):x is SocialState=>x==="draft"||x==="pending"||x==="returned"||x==="published"||x==="withdrawn";
const plain=(x:unknown,min:number,max:number,multi=true):x is string=>typeof x==="string"&&x.length>=min&&x.length<=max&&x===x.trim()&&!(multi?/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u:/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u).test(x);
export const isSocialText=(x:unknown):x is string=>plain(x,1,3000);
export const isPostInput=(x:unknown):x is PostInput=>rec(x)&&exact(x,["body","topic","audience","commentsEnabled"])&&isSocialText(x.body)&&topic(x.topic)&&audience(x.audience)&&typeof x.commentsEnabled==="boolean";
export function parseSocialQuery(x:unknown):SocialQuery|null{
 if(!rec(x))return null;
 const limit=x.limit===undefined?20:typeof x.limit==="string"&&/^[1-9]\d?$/.test(x.limit)?Number(x.limit):0,cursor=x.cursor??null;
 if(!n(limit,1,30)||!(cursor===null||parseCursor(cursor)))return null;
 if(x.view==="feed"){
  if(Object.keys(x).some(k=>!["view","filter","topic","limit","cursor"].includes(k)))return null;
  const filter=x.filter??"latest",t=x.topic??"all";
  if(!(filter==="latest"||filter==="following"||filter==="mine")||!(t==="all"||topic(t)))return null;
  return {view:"feed",filter,topic:t,limit,cursor:cursor as string|null};
 }
 if(x.view==="thread"&&isUuid(x.id)&&!Object.keys(x).some(k=>!["view","id","limit","cursor"].includes(k)))return {view:"thread",id:x.id,limit,cursor:cursor as string|null};
 if(x.view==="review"&&!Object.keys(x).some(k=>!["view","limit","cursor"].includes(k)))return {view:"review",limit,cursor:cursor as string|null};
 return null;
}
export const socialQueryString=(q:SocialQuery)=>new URLSearchParams(Object.entries(q).filter(([,v])=>v!==null).map(([k,v])=>[k,String(v)])).toString();
export function isSocialMutation(v:unknown):v is SocialMutation{
 if(!rec(v)||!isContext(v.context)||!isUuid(v.id))return false;
 const k=["context","action","id"],expected=[...k,"expectedVersion"];
 switch(v.action){
 case "createPost":return exact(v,[...k,"post"])&&isPostInput(v.post);
 case "createComment":return exact(v,[...k,"parentId","body"])&&isUuid(v.parentId)&&v.parentId!==v.id&&plain(v.body,1,2000);
 case "savePost":return exact(v,[...expected,"post"])&&n(v.expectedVersion,1,2147483646)&&isPostInput(v.post);
 case "saveComment":return exact(v,[...expected,"body"])&&n(v.expectedVersion,1,2147483646)&&plain(v.body,1,2000);
 case "submit":case "withdraw":return exact(v,expected)&&n(v.expectedVersion,1,2147483646);
 case "review":return exact(v,[...expected,"decision","reason"])&&n(v.expectedVersion,1,2147483646)&&(v.decision==="approve"||v.decision==="return")&&plain(v.reason,1,500);
 case "react":return exact(v,[...k,"liked"])&&typeof v.liked==="boolean";
 default:return false;
 }
}
export function isSocialEntry(v:unknown):v is SocialEntry{
 if(!rec(v)||!exact(v,["id","parentId","author","own","body","topic","audience","commentsEnabled","state","version","updatedAt","publishedAt","reviewReason","reviewContext","likes","liked","commentCount","canComment","canReact"])||!isUuid(v.id)||!(v.parentId===null||isUuid(v.parentId)&&v.parentId!==v.id)||!isHandle(v.author)||typeof v.own!=="boolean"||!plain(v.body,1,v.parentId===null?3000:2000)||!state(v.state)||!n(v.version,1)||!iso(v.updatedAt)||!(v.publishedAt===null||iso(v.publishedAt))||!(v.reviewReason===null||plain(v.reviewReason,1,500))||!(v.reviewContext===null||plain(v.reviewContext,1,3000))||!n(v.likes,0)||!n(v.commentCount,0)||typeof v.commentsEnabled!=="boolean"||typeof v.liked!=="boolean"||typeof v.canComment!=="boolean"||typeof v.canReact!=="boolean")return false;
 if((v.state==="published")!==(v.publishedAt!==null)||v.publishedAt!==null&&v.publishedAt>v.updatedAt||(!v.own&&v.reviewReason!==null)||v.state!=="returned"&&v.reviewReason!==null)return false;
 if(v.parentId!==null)return v.topic===null&&v.audience==="inherit"&&!v.commentsEnabled&&v.likes===0&&!v.liked&&v.commentCount===0&&!v.canComment&&!v.canReact;
 return topic(v.topic)&&audience(v.audience)&&!(v.audience==="private"&&v.state!=="draft"&&v.state!=="withdrawn")&&(!v.liked||v.likes>0)&&(!v.canComment||v.canReact&&v.commentsEnabled)&&(!v.canReact||v.state==="published")&&(v.state==="published"||v.likes===0&&!v.liked&&v.commentCount===0);
}
export function isSocialEnvelope(v:unknown,q:SocialQuery):v is SocialEnvelope{
 if(!rec(v)||!exact(v,["schemaVersion","generation","scope","context","view","data"])||v.schemaVersion!=="1.0.0"||v.generation!==GENERATION||v.scope!=="self"||!isContext(v.context)||v.view!==q.view||!rec(v.data))return false;
 const d=v.data;if(!exact(d,["post","items","nextCursor"])||!Array.isArray(d.items)||d.items.length>q.limit||!d.items.every(isSocialEntry)||!(d.nextCursor===null||parseCursor(d.nextCursor)))return false;
 const items=d.items as SocialEntry[],key=(x:SocialEntry)=>x.updatedAt+"~"+x.id;
 if(new Set(items.map(i=>i.id)).size!==items.length||items.some((i,j)=>j>0&&key(items[j-1])<=key(i)||q.cursor!==null&&key(i)>=q.cursor!))return false;
 if(q.view!=="review"&&items.some(i=>i.reviewContext!==null))return false;
 if(q.view==="thread"){
  if(!isSocialEntry(d.post)||d.post.id!==q.id||d.post.parentId!==null||d.post.reviewContext!==null||!d.post.own&&d.post.state!=="published"||items.some(i=>i.parentId!==q.id||!i.own&&i.state!=="published"))return false;
 }else{
  if(d.post!==null)return false;
  if(q.view==="review"&&items.some(i=>i.own||i.state!=="pending"||i.audience==="private"||(i.parentId!==null)!==(i.reviewContext!==null)))return false;
  if(q.view==="feed"&&items.some(i=>q.filter==="mine"?!i.own||(q.topic!=="all"&&i.topic!==q.topic):i.parentId!==null||i.state!=="published"||i.audience==="private"||(q.topic!=="all"&&i.topic!==q.topic)))return false;
 }
 return d.nextCursor===null||items.length===q.limit&&d.nextCursor===key(items[items.length-1]);
}
export function isSocialReceipt(x:unknown,m:SocialMutation):x is SocialReceipt{
 if(!rec(x)||!exact(x,["schemaVersion","generation","scope","context","action","id","version","state","changed"])||x.schemaVersion!=="1.0.0"||x.generation!==GENERATION||x.scope!=="self"||x.context!==m.context||x.action!==m.action||x.id!==m.id||!n(x.version,1)||!state(x.state)||typeof x.changed!=="boolean")return false;
 if(m.action==="createPost"||m.action==="createComment")return !x.changed||x.version===1&&x.state===(m.action==="createPost"?"draft":"pending");
 if(m.action==="react")return x.state==="published";
 if(!x.changed||x.version!==m.expectedVersion+1)return false;
 if(m.action==="review")return x.state===(m.decision==="approve"?"published":"returned");
 return x.state===(m.action==="savePost"?"draft":m.action==="saveComment"||m.action==="submit"?"pending":"withdrawn");
}
