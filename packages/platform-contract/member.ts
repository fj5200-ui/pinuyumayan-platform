import {isUuid} from "./identity.ts";
import {isSearchKind,isSearchId,isSearchHit,type SearchKind,type SearchHit} from "./search.ts";
export const MEMBER_VERSION="1.0.0";
export type Visibility="private"|"public";
export type ProfileInput={displayName:string;handle:string;indigenousName:string;village:string;bio:string;visibility:Visibility;showIndigenousName:boolean;showVillage:boolean;showBio:boolean};
export type OwnProfile=ProfileInput&{version:number;updatedAt:string|null;validationOnly:true};
export type VisitorProfile={handle:string;displayName:string;indigenousName:string|null;village:string|null;bio:string|null};
export type ProfileUpdate={expectedVersion:number;profile:ProfileInput};
export type BookmarkTarget={kind:SearchKind;id:string};
export type Bookmark={kind:SearchKind;id:string;savedAt:string;item:SearchHit|null};
export type BookmarkQuery={q:string;kind:SearchKind|"all";sort:"newest"|"oldest";limit:number;cursor:string|null};
export type BookmarkResult={total:number;items:Bookmark[];nextCursor:string|null;query:BookmarkQuery};
export type BookmarkMutation={action:"set";target:BookmarkTarget;saved:boolean}|{action:"remove";targets:BookmarkTarget[]};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,k:string[])=>Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const n=(x:unknown,min:number,max=Number.MAX_SAFE_INTEGER):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const iso=(s:unknown):s is string=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const plain=(x:unknown,max:number,min=0,multi=false):x is string=>typeof x==="string"&&x.length>=min&&x.length<=max&&x===x.trim()&&!(multi?/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u:/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u).test(x);
export const isHandle=(x:unknown):x is string=>typeof x==="string"&&/^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(x)&&!x.includes("--")&&!["admin","administrator","root","system","support","platform","official","pinuyumayan","member","login","account","cms","api","null","undefined"].includes(x);
const profileFields=["displayName","handle","indigenousName","village","bio","visibility","showIndigenousName","showVillage","showBio"];
function validFields(x:Record<string,unknown>,emptyHandle=false){return plain(x.displayName,80,1)&&(isHandle(x.handle)||emptyHandle&&x.handle==="")&&plain(x.indigenousName,80)&&plain(x.village,100)&&plain(x.bio,1000,0,true)&&(x.visibility==="private"||x.visibility==="public")&&["showIndigenousName","showVillage","showBio"].every(k=>typeof x[k]==="boolean");}
export function isProfileInput(x:unknown):x is ProfileInput{return rec(x)&&exact(x,profileFields)&&validFields(x);}
export function isOwnProfile(x:unknown):x is OwnProfile{return rec(x)&&exact(x,[...profileFields,"version","updatedAt","validationOnly"])&&n(x.version,0,2147483647)&&validFields(x,x.version===0)&&(x.version===0?x.handle===""&&x.updatedAt===null&&x.visibility==="private":iso(x.updatedAt))&&x.validationOnly===true;}
export function isProfileUpdate(x:unknown):x is ProfileUpdate{return rec(x)&&exact(x,["expectedVersion","profile"])&&n(x.expectedVersion,0,2147483647)&&isProfileInput(x.profile);}
export function isVisitorProfile(x:unknown):x is VisitorProfile{return rec(x)&&exact(x,["handle","displayName","indigenousName","village","bio"])&&isHandle(x.handle)&&plain(x.displayName,80,1)&&(x.indigenousName===null||plain(x.indigenousName,80,1))&&(x.village===null||plain(x.village,100,1))&&(x.bio===null||plain(x.bio,1000,1,true));}
export function isVisitorPreview(x:unknown):x is {profile:VisitorProfile|null;validationOnly:true}{return rec(x)&&exact(x,["profile","validationOnly"])&&x.validationOnly===true&&(x.profile===null||isVisitorProfile(x.profile));}
export function isBookmarkTarget(x:unknown):x is BookmarkTarget{return rec(x)&&exact(x,["kind","id"])&&isSearchKind(x.kind)&&isSearchId(x.kind,x.id);}
export function isBookmarkMutation(x:unknown):x is BookmarkMutation{
 if(!rec(x))return false;
 if(x.action==="set")return exact(x,["action","target","saved"])&&isBookmarkTarget(x.target)&&typeof x.saved==="boolean";
 return x.action==="remove"&&exact(x,["action","targets"])&&Array.isArray(x.targets)&&x.targets.length>0&&x.targets.length<=50&&x.targets.every(isBookmarkTarget)&&new Set(x.targets.map(t=>t.kind+":"+t.id)).size===x.targets.length;
}
export function parseCursor(x:unknown):{at:string;key:string}|null{
 if(typeof x!=="string"||x.length!==61)return null;const [at,key,...extra]=x.split("~");return extra.length===0&&iso(at)&&isUuid(key)?{at,key}:null;
}
export function parseBookmarkQuery(x:unknown):BookmarkQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["q","kind","sort","limit","cursor"].includes(k)))return null;
 const raw=x.q??"",kind=x.kind??"all",sort=x.sort??"newest",limit=x.limit===undefined?20:typeof x.limit==="string"&&/^[1-9]\d?$/.test(x.limit)?Number(x.limit):0,cursor=x.cursor??null;
 if(typeof raw!=="string"||raw.length>100||/[\u0000-\u001f\u007f]/u.test(raw)||!(kind==="all"||isSearchKind(kind))||!(sort==="newest"||sort==="oldest")||!n(limit,1,50)||!(cursor===null||parseCursor(cursor)))return null;
 return {q:raw.trim().normalize("NFC"),kind,sort,limit,cursor:cursor as string|null};
}
export const bookmarkQueryString=(q:BookmarkQuery)=>new URLSearchParams({q:q.q,kind:q.kind,sort:q.sort,limit:String(q.limit),...(q.cursor?{cursor:q.cursor}:{})}).toString();
export function isBookmarkResult(x:unknown):x is BookmarkResult{
 if(!rec(x)||!exact(x,["total","items","nextCursor","query"])||!n(x.total,0,10000)||!rec(x.query)||!exact(x.query,["q","kind","sort","limit","cursor"]))return false;
 const q=parseBookmarkQuery({...x.query,limit:String(x.query.limit),cursor:x.query.cursor??undefined});if(!q||!Array.isArray(x.items)||x.items.length>q.limit||x.items.length>x.total||!(x.nextCursor===null||parseCursor(x.nextCursor)))return false;
 return x.items.every(b=>rec(b)&&exact(b,["kind","id","savedAt","item"])&&isSearchKind(b.kind)&&isSearchId(b.kind,b.id)&&iso(b.savedAt)&&(b.item===null||isSearchHit(b.item)&&b.item.kind===b.kind&&b.item.id===b.id))&&new Set(x.items.map(b=>b.kind+":"+b.id)).size===x.items.length;
}
export const isBookmarkStatus=(x:unknown):x is {saved:boolean;available:boolean}=>rec(x)&&exact(x,["saved","available"])&&typeof x.saved==="boolean"&&typeof x.available==="boolean";
export const isBookmarkReceipt=(x:unknown):x is {changed:number}=>rec(x)&&exact(x,["changed"])&&n(x.changed,0,50);
