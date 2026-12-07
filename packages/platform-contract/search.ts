import {KNOWLEDGE_CATEGORIES} from "./knowledge-metadata.ts";
import {GENERATION} from "./status.ts";
import {isUuid} from "./identity.ts";
import {isSlug} from "./content.ts";
import {isId} from "./heritage.ts";
import {DIALECT_NAMES,type Dialect} from "./language.ts";
export const SEARCH_VERSION="1.1.0";
export const SEARCH_TYPES={culture:"文化探索",places:"部落與地點",language:"族語學習",events:"活動消息",news:"最新消息",knowledge:"服務與支援"} as const;
export type SearchKind=keyof typeof SEARCH_TYPES;
export type SearchQuery={q:string;terms:string[];kind:SearchKind|"all";dialect:Dialect|"all";sort:"relevance"|"latest"|"oldest"|"name";page:number;limit:number};
export type SearchHit={kind:SearchKind;id:string;routeKey:string;title:string;excerpt:string;category:string;dialect:Dialect|null;publishedAt:string|null;score:number};
export type SearchResult={schemaVersion:"1.1.0";generation:typeof GENERATION;scope:"public";total:number;page:number;limit:number;facets:{kind:SearchKind;count:number}[];items:SearchHit[]};
export type RelatedReason="editorial-event"|"reviewed";
export type RelatedResult={schemaVersion:"1.1.0";generation:typeof GENERATION;scope:"public";sourceKind:SearchKind;sourceId:string;items:{item:SearchHit;reason:RelatedReason}[]};
const obj=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const integer=(x:unknown,min:number,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const text=(x:unknown,n:number,min=0):x is string=>typeof x==="string"&&x.length>=min&&x.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
export const isSearchKind=(v:unknown):v is SearchKind=>typeof v==="string"&&Object.hasOwn(SEARCH_TYPES,v);
const isDialect=(v:unknown):v is Dialect=>typeof v==="string"&&Object.hasOwn(DIALECT_NAMES,v);
export const isSearchId=(kind:SearchKind,id:unknown):id is string=>kind==="news"||kind==="events"||kind==="knowledge"?isUuid(id):isId(id);
export function parseTerms(raw:string):string[]|null{
 if(!text(raw,100)||/[\r\n]/u.test(raw))return null;
 const s=raw.trim().normalize("NFC"),parts:string[]=[];
 let pos=0;
 while(pos<s.length){
  while(pos<s.length&&/\s/u.test(s[pos]))pos++;
  if(pos===s.length)break;
  let value="";
  if(s[pos]==='"'){
   const close=s.indexOf('"',pos+1);if(close<0)return null;
   value=s.slice(pos+1,close).trim();pos=close+1;
   if(pos<s.length&&!/\s/u.test(s[pos]))return null;
  }else{
   const start=pos;while(pos<s.length&&!/\s/u.test(s[pos]))pos++;
   value=s.slice(start,pos);if(value.includes('"'))return null;
  }
  if(!value||value.length>80||/[\u0000-\u001f\u007f]/u.test(value))return null;
  const normalized=value.normalize("NFC").toLowerCase();
  if(!parts.includes(normalized))parts.push(normalized);
  if(parts.length>8)return null;
 }
 return parts;
}
export function parseSearchQuery(x:unknown):SearchQuery|null{
 if(!obj(x)||Object.keys(x).some(k=>!["q","kind","dialect","sort","page","limit"].includes(k)))return null;
 const q=x.q??"",kind=x.kind??"all",dialect=x.dialect??"all",sort=x.sort??"relevance";
 const n=(v:unknown,def:number,max:number)=>v===undefined?def:typeof v==="string"&&/^[1-9]\d{0,4}$/.test(v)&&integer(Number(v),1,max)?Number(v):null;
 const page=n(x.page,1,2000),limit=n(x.limit,20,50);
 if(typeof q!=="string"||!(kind==="all"||isSearchKind(kind))||!(dialect==="all"||isDialect(dialect))||!(sort==="relevance"||sort==="latest"||sort==="oldest"||sort==="name")||page===null||limit===null)return null;
 const terms=parseTerms(q);if(!terms||kind!=="all"&&kind!=="language"&&dialect!=="all")return null;
 return {q:q.trim().normalize("NFC"),terms,kind,dialect,sort,page,limit};
}
export const searchQueryString=(q:SearchQuery)=>new URLSearchParams({q:q.q,kind:q.kind,dialect:q.dialect,sort:q.sort,page:String(q.page),limit:String(q.limit)}).toString();
export function isSearchHit(x:unknown):x is SearchHit{
 if(!obj(x)||!exact(x,["kind","id","routeKey","title","excerpt","category","dialect","publishedAt","score"])||!isSearchKind(x.kind)||!isSearchId(x.kind,x.id)||!text(x.title,300,1)||!text(x.excerpt,500)||!text(x.category,120,1)||!integer(x.score,0,100000))return false;
 if((x.kind==="news"||x.kind==="events"||x.kind==="knowledge")?!isSlug(x.routeKey):x.routeKey!==x.id)return false;
 if(x.kind==="language"?!isDialect(x.dialect):x.dialect!==null)return false;
 if(x.kind==="knowledge"&&(!(typeof x.category==="string"&&Object.hasOwn(KNOWLEDGE_CATEGORIES,x.category))||x.publishedAt===null))return false;
 return x.publishedAt===null||typeof x.publishedAt==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(x.publishedAt)&&Number.isFinite(Date.parse(x.publishedAt));
}
export function hitHref(h:SearchHit):string{
 if(!isSearchHit(h))throw Error("invalid search result");
 const prefix={culture:"/culture/article/",places:"/map/",language:"/learn/dictionary/",events:"/events/",news:"/news/",knowledge:"/support/help/"}[h.kind];
 return prefix+encodeURIComponent(h.routeKey);
}
export function isSearchResult(x:unknown):x is SearchResult{
 return obj(x)&&exact(x,["schemaVersion","generation","scope","total","page","limit","facets","items"])&&x.schemaVersion===SEARCH_VERSION&&x.generation===GENERATION&&x.scope==="public"&&integer(x.total,0)&&integer(x.page,1,2000)&&integer(x.limit,1,50)&&Array.isArray(x.facets)&&x.facets.length===6&&x.facets.every(f=>obj(f)&&exact(f,["kind","count"])&&isSearchKind(f.kind)&&integer(f.count,0))&&new Set(x.facets.map(f=>f.kind)).size===6&&Array.isArray(x.items)&&x.items.length<=x.limit&&x.items.length<=x.total&&x.items.every(isSearchHit)&&new Set(x.items.map(h=>h.kind+":"+h.id)).size===x.items.length;
}
// Bind the public envelope to the exact requested filters and page at both trust boundaries.
export function isSearchResultForQuery(x:unknown,q:SearchQuery):x is SearchResult{
 if(!isSearchResult(x)||x.page!==q.page||x.limit!==q.limit||
   x.items.some(h=>(q.kind!=="all"&&h.kind!==q.kind)||(q.dialect!=="all"&&h.dialect!==q.dialect)))return false;
 const expected=x.facets.filter(f=>q.kind==="all"||f.kind===q.kind).reduce((n,f)=>n+f.count,0);
 return Number.isSafeInteger(expected)&&x.total===expected&&
   x.items.length===Math.max(0,Math.min(q.limit,x.total-(q.page-1)*q.limit))&&
   x.facets.every(f=>x.items.filter(h=>h.kind===f.kind).length<=f.count)&&
   !(q.dialect!=="all"&&x.facets.some(f=>f.kind!=="language"&&f.count>0));
}
export function isRelatedResult(x:unknown):x is RelatedResult{
 return obj(x)&&exact(x,["schemaVersion","generation","scope","sourceKind","sourceId","items"])&&x.schemaVersion===SEARCH_VERSION&&x.generation===GENERATION&&x.scope==="public"&&isSearchKind(x.sourceKind)&&isSearchId(x.sourceKind,x.sourceId)&&Array.isArray(x.items)&&x.items.length<=8&&x.items.every(r=>obj(r)&&exact(r,["item","reason"])&&isSearchHit(r.item)&&(r.reason==="editorial-event"||r.reason==="reviewed")&&!(r.item.kind===x.sourceKind&&r.item.id===x.sourceId))&&new Set(x.items.map(r=>r.item.kind+":"+r.item.id)).size===x.items.length;
}
// Match canonically equivalent spelling while retaining the exact displayed source.
// Mapping at grapheme boundaries keeps combining marks and supplementary characters intact.
export function highlightParts(value:string,terms:readonly string[]):{text:string;matched:boolean}[]{
 const keys=[...new Set(terms.filter(t=>t.length>0&&t.length<=80).map(t=>t.normalize("NFC")))].slice(0,8).sort((a,b)=>b.length-a.length);
 if(!keys.length||!value)return [{text:value,matched:false}];
 const segments=new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(value);
 const offsets:number[]=[],ends:number[]=[];let normalized="";
 for(const {segment,index} of segments){
  const part=segment.normalize("NFC");normalized+=part;
  for(let i=0;i<part.length;i++){offsets.push(index);ends.push(index+segment.length);}
 }
 const escaped=keys.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
 const re=new RegExp(escaped.join("|"),"giu"),ranges:{start:number;end:number}[]=[];
 for(const match of normalized.matchAll(re)){
  const i=match.index!,start=offsets[i],end=ends[i+match[0].length-1],prev=ranges.at(-1);
  if(prev&&start<prev.end)prev.end=Math.max(prev.end,end);else ranges.push({start,end});
 }
 const out:{text:string;matched:boolean}[]=[];let end=0;
 for(const r of ranges){if(r.start>end)out.push({text:value.slice(end,r.start),matched:false});out.push({text:value.slice(r.start,r.end),matched:true});end=r.end;}
 if(end<value.length)out.push({text:value.slice(end),matched:false});
 return out.length?out:[{text:value,matched:false}];
}
