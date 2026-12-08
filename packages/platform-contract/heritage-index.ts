import {GENERATION} from "./status.ts";
import {plain} from "./rights.ts";

// eng-30-03 官方標章與跨來源資料索引公開契約。
// 公開面只暴露核准並發布的出版版本（platform_heritage.public_items 既有 fail-closed 閘門）
// 與其上生效的官方標章；未核准、已下架、私限制了視界的項目一律不出現，亦不洩漏存在性。
export const HERITAGE_INDEX_VERSION="1.0.0" as const;
export const HERITAGE_KINDS=["culture","places"] as const;
export type HeritageKind=(typeof HERITAGE_KINDS)[number];
export type HeritageVisibility="precise"|"approximate"|"content";
export type HeritageBadgeSummary={code:string;label:string};
export type HeritageIndexItem={publicationId:string;kind:HeritageKind;category:string;title:string;tribes:string[];visibility:HeritageVisibility;badges:HeritageBadgeSummary[];publishedAt:string};
export type HeritageIndexResult={schemaVersion:"1.0.0";generation:typeof GENERATION;total:number;items:HeritageIndexItem[];nextCursor:string|null};
export type HeritagePublicationBadges={schemaVersion:"1.0.0";generation:typeof GENERATION;publicationId:string;badges:HeritageBadgeSummary[]};
/** 管理面契約（僅 system-operator(system) 等級 totp/passkey 可操作）。 */
export type BadgeAdminItem={id:string;code:string;label:string;description:string;active:boolean;createdAt:string;activeGrants:number};
export type BadgeAdminList={badges:BadgeAdminItem[];nextAt:string|null;nextId:string|null};
export type BadgeGrantResult={ok:true;grantId:string};

const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,ks:string[])=>Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const int=(x:unknown,min:number,max:number):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const iso=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x);
export const HERITAGE_BADGE_CODE_PATTERN="^[a-z][a-z0-9-]{1,62}[a-z0-9]$";
const badgeCodePattern=new RegExp(HERITAGE_BADGE_CODE_PATTERN);
const idPattern=/^[a-f0-9]{64}$/;
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const cursorPattern=/^[A-Za-z0-9_-]+$/;

export const isBadgeCode=(x:unknown):x is string=>typeof x==="string"&&badgeCodePattern.test(x);
export const isHeritageId=(x:unknown):x is string=>typeof x==="string"&&idPattern.test(x);
export const isBadgeSummary=(x:unknown):x is HeritageBadgeSummary=>rec(x)&&exact(x,["code","label"])&&isBadgeCode(x.code)&&plain(x.label,120,1);
const isTribes=(x:unknown):x is string[]=>Array.isArray(x)&&x.length<=20&&x.every(t=>typeof t==="string"&&plain(t,80,1));
const isVisibility=(x:unknown):x is HeritageVisibility=>x==="precise"||x==="approximate"||x==="content";
const isKind=(x:unknown):x is HeritageKind=>x==="culture"||x==="places";

export function isHeritageIndexItem(x:unknown):x is HeritageIndexItem{
 return rec(x)&&exact(x,["publicationId","kind","category","title","tribes","visibility","badges","publishedAt"])&&
  isHeritageId(x.publicationId)&&isKind(x.kind)&&plain(x.category,80,1)&&plain(x.title,200,1)&&
  isTribes(x.tribes)&&isVisibility(x.visibility)&&Array.isArray(x.badges)&&x.badges.length<=8&&
  x.badges.every(isBadgeSummary)&&iso(x.publishedAt);
}
export function isHeritageIndexResult(x:unknown):x is HeritageIndexResult{
 return rec(x)&&exact(x,["schemaVersion","generation","total","items","nextCursor"])&&
  x.schemaVersion==="1.0.0"&&x.generation===GENERATION&&int(x.total,0,1000000)&&
  Array.isArray(x.items)&&x.items.length<=50&&x.items.every(isHeritageIndexItem)&&
  (x.nextCursor===null||(typeof x.nextCursor==="string"&&cursorPattern.test(x.nextCursor)&&x.nextCursor.length<=192))&&
  x.items.length<=x.total;
}
export function isHeritagePublicationBadges(x:unknown):x is HeritagePublicationBadges{
 return rec(x)&&exact(x,["schemaVersion","generation","publicationId","badges"])&&
  x.schemaVersion==="1.0.0"&&x.generation===GENERATION&&isHeritageId(x.publicationId)&&
  Array.isArray(x.badges)&&x.badges.length<=8&&x.badges.every(isBadgeSummary);
}
export function isBadgeAdminItem(x:unknown):x is BadgeAdminItem{
 return rec(x)&&exact(x,["id","code","label","description","active","createdAt","activeGrants"])&&
  typeof x.id==="string"&&uuidPattern.test(x.id)&&isBadgeCode(x.code)&&plain(x.label,120,1)&&
  typeof x.description==="string"&&x.description.length<=500&&typeof x.active==="boolean"&&
  iso(x.createdAt)&&int(x.activeGrants,0,1000000);
}
export function isBadgeAdminList(x:unknown):x is BadgeAdminList{
 return rec(x)&&exact(x,["badges","nextAt","nextId"])&&Array.isArray(x.badges)&&x.badges.length<=50&&
  x.badges.every(isBadgeAdminItem)&&(x.nextAt===null||iso(x.nextAt))&&(x.nextId===null||(typeof x.nextId==="string"&&uuidPattern.test(x.nextId)));
}
export function isBadgeGrantResult(x:unknown):x is BadgeGrantResult{
 return rec(x)&&exact(x,["ok","grantId"])&&x.ok===true&&typeof x.grantId==="string"&&uuidPattern.test(x.grantId);
}

export type HeritageIndexQuery={category:string|null;kind:HeritageKind|null;limit:number;afterAt:Date|null;afterId:string|null;cursor:string|null};
/** URL 查詢解析：category/kind 為選填過濾、limit 1..50（預設 20）、cursor 為 base64url {at,id}。 */
export function parseHeritageIndexQuery(raw:Record<string,unknown>):HeritageIndexQuery|null{
 let category:string|null=null;
 if(raw.category!==undefined){
  if(typeof raw.category!=="string"||raw.category.length<1||raw.category.length>80)return null;
  category=raw.category;
 }
 let kind:HeritageKind|null=null;
 if(raw.kind!==undefined){
  if(typeof raw.kind!=="string"||!(HERITAGE_KINDS as readonly string[]).includes(raw.kind))return null;
  kind=raw.kind as HeritageKind;
 }
 let limit=20;
 if(raw.limit!==undefined){
  const n=Number(raw.limit);
  if(!int(n,1,50))return null;
  limit=n;
 }
 let afterAt:Date|null=null,afterId:string|null=null;
 if(raw.cursor!==undefined){
  if(typeof raw.cursor!=="string"||!cursorPattern.test(raw.cursor)||raw.cursor.length>192)return null;
  try{
   const decoded=JSON.parse(Buffer.from(raw.cursor,"base64url").toString("utf8")) as Record<string,unknown>;
   if(!rec(decoded)||!exact(decoded,["at","id"]))return null;
   const at=Date.parse(decoded.at as string);
   if(!Number.isFinite(at))return null;
   if(typeof decoded.id!=="string"||!isHeritageId(decoded.id))return null;
   afterAt=new Date(at);afterId=decoded.id;
  }catch{return null;}
 }
 return {category,kind,limit,afterAt,afterId,cursor:typeof raw.cursor==="string"?raw.cursor:null};
}
export const cursorEncode=(at:Date,id:string)=>Buffer.from(JSON.stringify({at:at.toISOString(),id}),"utf8").toString("base64url");
