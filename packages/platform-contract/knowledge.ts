import {GENERATION} from "./status.ts";
import {isUuid,isIdentity,type Identity} from "./identity.ts";
import {isInstant,isPayload,isPublicItem,type DocumentPayload,type PublicItem} from "./content.ts";
import {KNOWLEDGE_CATEGORIES,KNOWLEDGE_FUNCTIONS,KNOWLEDGE_PROBLEM_TYPES} from "./knowledge-metadata.ts";
export {KNOWLEDGE_CATEGORIES,KNOWLEDGE_FUNCTIONS,KNOWLEDGE_PROBLEM_TYPES,isSectionId,isKnowledgeMetadata,type KnowledgeMetadata} from "./knowledge-metadata.ts";
export const KNOWLEDGE_VERSION="1.0.0";
export type KnowledgeQuery={q:string;format:"all"|"guide"|"faq";category:"all"|keyof typeof KNOWLEDGE_CATEGORIES;function:"all"|keyof typeof KNOWLEDGE_FUNCTIONS;problemType:"all"|keyof typeof KNOWLEDGE_PROBLEM_TYPES;page:number;limit:number;sort:"latest"|"oldest"};
export type KnowledgeSuggestions={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"public";query:{q:string;limit:number};items:{text:string;kind:"title"|"keyword"|"synonym"}[]};
export type KnowledgeRelated={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"public";sourceId:string;items:PublicItem[]};
export type KnowledgeHistory={schemaVersion:"1.0.0";generation:typeof GENERATION;identity:Identity;context:string;kind:"knowledge";id:string;items:{revision:number;createdAt:string;payload:DocumentPayload;feedback:{helpful:number;unhelpful:number}}[];nextBefore:number|null};
export type KnowledgeFeedback={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"self";context:string;id:string;revision:number;version:number;helpful:boolean|null};
export type KnowledgeFeedbackMutation={context:string;id:string;revision:number;expectedVersion:number;helpful:boolean|null};
export type KnowledgeFeedbackReceipt=KnowledgeFeedback&{changed:boolean};
const rec=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,ks:string[])=>Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const num=(v:unknown,min=0,max=2147483647):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const context=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const text=(v:unknown,max:number):v is string=>typeof v==="string"&&v.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
const qnum=(v:unknown,fallback:number,max:number)=>v===undefined?fallback:typeof v==="string"&&/^[1-9]\d{0,9}$/.test(v)&&num(Number(v),1,max)?Number(v):null;
const en=(v:unknown,x:object)=>v==="all"||typeof v==="string"&&Object.hasOwn(x,v);
export function parseKnowledgeQuery(v:unknown):KnowledgeQuery|null{
 if(!rec(v)||Object.keys(v).some(k=>!["q","format","category","function","problemType","page","limit","sort"].includes(k)))return null;
 const q=v.q??"",format=v.format??"all",category=v.category??"all",fn=v.function??"all",problemType=v.problemType??"all",sort=v.sort??"latest",page=qnum(v.page,1,2000),limit=qnum(v.limit,20,50);
 if(!text(q,100)||!["all","guide","faq"].includes(String(format))||!en(category,KNOWLEDGE_CATEGORIES)||!en(fn,KNOWLEDGE_FUNCTIONS)||!en(problemType,KNOWLEDGE_PROBLEM_TYPES)||!["latest","oldest"].includes(String(sort))||page===null||limit===null)return null;
 return {q:q.trim().normalize("NFC"),format,category,function:fn,problemType,sort,page,limit} as KnowledgeQuery;
}
export const knowledgeQueryString=(q:KnowledgeQuery)=>new URLSearchParams(Object.entries(q).map(([k,v])=>[k,String(v)])).toString();
export function parseKnowledgeSuggestionsQuery(v:unknown):{q:string;limit:number}|null{
 if(!rec(v)||Object.keys(v).some(k=>!["q","limit"].includes(k)))return null;
 const q=v.q??"",limit=qnum(v.limit,8,8);return text(q,100)&&limit!==null?{q:q.trim().normalize("NFC"),limit}:null;
}
export function parseKnowledgeHistoryQuery(v:unknown):{id:string;before:number|null;limit:number}|null{
 if(!rec(v)||Object.keys(v).some(k=>!["id","before","limit"].includes(k))||!isUuid(v.id))return null;
 const before=v.before===undefined?null:qnum(v.before,1,2147483647),limit=qnum(v.limit,5,10);
 return (v.before===undefined||before!==null)&&limit!==null?{id:v.id,before,limit}:null;
}
export function parseKnowledgeFeedbackQuery(v:unknown):{id:string;revision:number}|null{
 if(!rec(v)||!exact(v,["id","revision"])||!isUuid(v.id))return null;
 const revision=qnum(v.revision,1,2147483647);return revision===null?null:{id:v.id,revision};
}
const envelope=(v:Record<string,unknown>)=>v.schemaVersion===KNOWLEDGE_VERSION&&v.generation===GENERATION;
export function isKnowledgeSuggestions(v:unknown,query?:{q:string;limit:number}):v is KnowledgeSuggestions{
 return rec(v)&&exact(v,["schemaVersion","generation","scope","query","items"])&&envelope(v)&&v.scope==="public"&&rec(v.query)&&exact(v.query,["q","limit"])&&text(v.query.q,100)&&num(v.query.limit,1,8)&&Array.isArray(v.items)&&v.items.length<=v.query.limit&&v.items.every(i=>rec(i)&&exact(i,["text","kind"])&&text(i.text,160)&&i.text.length>0&&["title","keyword","synonym"].includes(String(i.kind)))&&new Set(v.items.map(i=>i.text)).size===v.items.length&&(!query||v.query.q===query.q&&v.query.limit===query.limit);
}
export function isKnowledgeRelated(v:unknown,id?:string):v is KnowledgeRelated{return rec(v)&&exact(v,["schemaVersion","generation","scope","sourceId","items"])&&envelope(v)&&v.scope==="public"&&isUuid(v.sourceId)&&Array.isArray(v.items)&&v.items.length<=8&&v.items.every(i=>isPublicItem(i)&&i.kind==="knowledge"&&i.id!==v.sourceId)&&new Set(v.items.map(i=>i.id)).size===v.items.length&&(id===undefined||v.sourceId===id);}
export function isKnowledgeHistory(v:unknown):v is KnowledgeHistory{
 if(!rec(v)||!exact(v,["schemaVersion","generation","identity","context","kind","id","items","nextBefore"])||!envelope(v)||!isIdentity(v.identity)||!context(v.context)||v.kind!=="knowledge"||!isUuid(v.id)||!Array.isArray(v.items)||v.items.length>10||!(v.nextBefore===null||num(v.nextBefore,1)))return false;
 const items=v.items;
 return items.every((i,n)=>rec(i)&&exact(i,["revision","createdAt","payload","feedback"])&&num(i.revision,1)&&isInstant(i.createdAt)&&isPayload(i.payload,"knowledge")&&rec(i.feedback)&&exact(i.feedback,["helpful","unhelpful"])&&num(i.feedback.helpful)&&num(i.feedback.unhelpful)&&(n===0||items[n-1].revision>i.revision))&&(v.nextBefore===null||v.items.length>0&&v.nextBefore===v.items.at(-1).revision);
}
const fbkeys=["schemaVersion","generation","scope","context","id","revision","version","helpful"];
function feedback(v:unknown,receipt:boolean):v is KnowledgeFeedbackReceipt{return rec(v)&&exact(v,[...fbkeys,...(receipt?["changed"]:[])])&&envelope(v)&&v.scope==="self"&&context(v.context)&&isUuid(v.id)&&num(v.revision,1)&&num(v.version)&& (v.helpful===null||typeof v.helpful==="boolean")&&(!receipt||typeof v.changed==="boolean");}
export const isKnowledgeFeedback=(v:unknown):v is KnowledgeFeedback=>feedback(v,false);
export const isKnowledgeFeedbackReceipt=(v:unknown,b?:KnowledgeFeedbackMutation):v is KnowledgeFeedbackReceipt=>feedback(v,true)&&(!b||v.context===b.context&&v.id===b.id&&v.revision===b.revision&&v.helpful===b.helpful&&(v.changed?v.version===b.expectedVersion+1:v.version===b.expectedVersion||v.version===b.expectedVersion+1));
export function isKnowledgeFeedbackMutation(v:unknown):v is KnowledgeFeedbackMutation{return rec(v)&&exact(v,["context","id","revision","expectedVersion","helpful"])&&context(v.context)&&isUuid(v.id)&&num(v.revision,1)&&num(v.expectedVersion)&& (v.helpful===null||typeof v.helpful==="boolean");}
