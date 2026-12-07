import {GENERATION} from "./status.ts";
export const HOME_VERSION="1.0.0";
export const QUICK_ENTRIES=[
 ["web-culture","文化探索","歷史與生活","py-06-01-book"],
 ["web-villages","認識部落","地方與人文","py-06-24-pin"],
 ["web-map","部落地圖","文化地景","py-06-02-map"],
 ["web-learn","族語學習","辭典與課程","py-06-04-speech"],
 ["web-events","活動資訊","日曆與參與","py-06-05-event"],
 ["web-news","最新消息","公告與消息","py-06-06-news"],
 ["web-media","影音典藏","影像與聲音","py-06-03-film"],
 ["web-community","社群交流","討論與分享","pds-comment"]
] as const;
export const HOME_SECTIONS=[["announcement","重要公告"],["hero","文化主視覺"],["quick","探索文化入口"],["today","今日與近期資訊"],["news","最新消息"],["culture","文化主題策展"],["villages","部落探索"],["media","影音典藏"],["language","族語學習"],["social","社群動態"],["personalized","個人化推薦"],["partners","合作與相關資源"],["services","平台服務"]] as const;
type QuickId=typeof QUICK_ENTRIES[number][0];
type SectionId=typeof HOME_SECTIONS[number][0];
export type HomeConfig={title:string;summary:string;quickEntryIds:QuickId[];sections:{id:SectionId;enabled:boolean}[]};
export type PublicHeroAsset={id:string;title:string;alt:string;credit:string;sha256:string;mime:"image/webp"};
export type HomeSnapshot={schemaVersion:typeof HOME_VERSION;generation:typeof GENERATION;revision:number;publishedAt:string;config:HomeConfig;assets:PublicHeroAsset[]};
export type GalleryItem={id:string;title:string;alt:string;credit:string;url:string};
const rec=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,k:string[])=>Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v:unknown,n:number):v is string=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=n&&!/[<>&\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v);
export const assetId=(v:unknown):v is string=>typeof v==="string"&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(v);
export const hexSha=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const ids=(v:unknown[],expected:readonly string[])=>v.length===expected.length&&new Set(v).size===v.length&&v.every(x=>typeof x==="string"&&expected.includes(x));
export function isHomeConfig(v:unknown):v is HomeConfig{
 if(!rec(v)||!exact(v,["title","summary","quickEntryIds","sections"])||!text(v.title,80)||!text(v.summary,240)||!Array.isArray(v.quickEntryIds)||!ids(v.quickEntryIds,QUICK_ENTRIES.map(x=>x[0]))||!Array.isArray(v.sections))return false;
 if(!v.sections.every(s=>rec(s)&&exact(s,["id","enabled"])&&typeof s.enabled==="boolean")||!ids(v.sections.map(s=>s.id),HOME_SECTIONS.map(x=>x[0])))return false;
 return v.sections.some(s=>s.id==="hero"&&s.enabled)&&v.sections.some(s=>s.id==="quick"&&s.enabled);
}
export function isPublicHeroAsset(v:unknown):v is PublicHeroAsset{
 return rec(v)&&exact(v,["id","title","alt","credit","sha256","mime"])&&assetId(v.id)&&text(v.title,100)&&text(v.alt,240)&&text(v.credit,300)&&hexSha(v.sha256)&&v.mime==="image/webp";
}
export function isHomeSnapshot(v:unknown):v is HomeSnapshot{
 return rec(v)&&exact(v,["schemaVersion","generation","revision","publishedAt","config","assets"])&&v.schemaVersion===HOME_VERSION&&v.generation===GENERATION&&typeof v.revision==="number"&&Number.isSafeInteger(v.revision)&&v.revision>0&&typeof v.publishedAt==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v.publishedAt)&&Number.isFinite(Date.parse(v.publishedAt))&&isHomeConfig(v.config)&&Array.isArray(v.assets)&&v.assets.length<=12&&v.assets.every(isPublicHeroAsset)&&new Set(v.assets.map(x=>x.id)).size===v.assets.length;
}
export const SAFE_HOME:HomeConfig={title:"走進卑南，遇見生活的故事",summary:"從日常、土地、工藝與語言出發，走進卑南族的文化脈動。",quickEntryIds:QUICK_ENTRIES.map(x=>x[0]),sections:HOME_SECTIONS.map(([id])=>({id,enabled:true}))};
export const homeSnapshotSchema={type:"object",additionalProperties:false,required:["schemaVersion","generation","revision","publishedAt","config","assets"],properties:{schemaVersion:{const:HOME_VERSION},generation:{const:GENERATION},revision:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER},publishedAt:{type:"string",format:"date-time"},config:{type:"object",additionalProperties:false,required:["title","summary","quickEntryIds","sections"],properties:{title:{type:"string",minLength:1,maxLength:80},summary:{type:"string",minLength:1,maxLength:240},quickEntryIds:{type:"array",uniqueItems:true,minItems:8,maxItems:8,items:{enum:QUICK_ENTRIES.map(x=>x[0])}},sections:{type:"array",minItems:HOME_SECTIONS.length,maxItems:HOME_SECTIONS.length,items:{type:"object",additionalProperties:false,required:["id","enabled"],properties:{id:{enum:HOME_SECTIONS.map(x=>x[0])},enabled:{type:"boolean"}}}}}},assets:{type:"array",maxItems:12,items:{type:"object",additionalProperties:false,required:["id","title","alt","credit","sha256","mime"],properties:{id:{type:"string",pattern:"^[a-z0-9][a-z0-9-]{0,63}$"},title:{type:"string",minLength:1,maxLength:100},alt:{type:"string",minLength:1,maxLength:240},credit:{type:"string",minLength:1,maxLength:300},sha256:{type:"string",pattern:"^[a-f0-9]{64}$"},mime:{const:"image/webp"}}}}}} as const;
export const PREVIEW_ASSETS=[
 {id:"illustration-1",sha256:"1e02702dc1f8791abd2cd8030c72d89c161adde5ec9c12b6d94bfad0b33318fe"},
 {id:"illustration-2",sha256:"bfa4680f3ccfee11eeda424ebb4e302e91e5d92fc134d04584c6ceac52fbd7aa"},
 {id:"illustration-3",sha256:"a5b0677db2b5789a42265cacdf4ae7173d789a8ea7f3cf94586f42b770a9081f"},
 {id:"illustration-4",sha256:"1826f48a9d173b11510fd7cf88a1220072af8e38e7ff741827c35e41652ad745"}
] as const;
export const canUsePrivatePreview=(generation:string|undefined,dir:string|undefined)=>generation===GENERATION&&typeof dir==="string"&&dir.startsWith("/")&&dir.length>1;
