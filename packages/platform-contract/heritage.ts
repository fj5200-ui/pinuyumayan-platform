import {GENERATION} from "./status.ts";
import {isRightsNotice,mayPublish,plain,type RightsNotice} from "./rights.ts";
export const HERITAGE_VERSION="1.0.0";
export const CULTURE_CATEGORIES={history:"族群與歷史",villages:"部落與文化差異",ritual:"歲時祭儀",myth:"神話與傳說",society:"年齡階級與社會組織",clothing:"傳統服飾",songs:"歌謠與舞蹈",craft:"傳統工藝",architecture:"傳統建築",food:"飲食文化",life:"生活與信仰",people:"人物與文化傳承",contemporary:"當代文化"} as const;
export const PLACE_CATEGORIES={village:"部落",landmark:"文化地標",historic:"歷史地點",landscape:"自然地景",facility:"公共設施"} as const;
export type HeritageKind="culture"|"places";
export type PublicVisibility="precise"|"approximate"|"content";
export type HeritageItem={id:string;kind:HeritageKind;title:string;indigenousTitle:string|null;category:string;summary:string;body:string[];tribes:string[];area:string|null;visibility:PublicVisibility;point:[number,number]|null;rights:RightsNotice;publishedAt:string};
export type HeritageResult={schemaVersion:"1.0.0";generation:typeof GENERATION;kind:HeritageKind;total:number;page:number;limit:number;items:HeritageItem[]};
export type HeritageBounds=[west:number,south:number,east:number,north:number];
export type HeritageQuery={q:string;category:string;page:number;limit:number;bbox?:HeritageBounds};
export const HERITAGE_MAP_GRIDS=[4,8,16] as const;
type MapGrid=(typeof HERITAGE_MAP_GRIDS)[number];
export type HeritageClusterQuery={q:string;category:string;bbox:HeritageBounds;grid:MapGrid;markerDetails?:true};
export type HeritageMarker={title:string;indigenousTitle:string|null;category:keyof typeof PLACE_CATEGORIES};
export type HeritageCluster={column:number;row:number;center:[number,number];count:number;placeId:string|null;marker?:HeritageMarker|null};
export type HeritageClusterResult={schemaVersion:typeof HERITAGE_VERSION;generation:typeof GENERATION;bbox:HeritageBounds;grid:MapGrid;total:number;clusters:HeritageCluster[]};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,ks:string[])=>Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const int=(x:unknown,min:number,max:number):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
export const isKind=(x:unknown):x is HeritageKind=>x==="culture"||x==="places";
export const isId=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const coordinatePattern="-?(?:0|[1-9][0-9]{0,2})(?:\\.[0-9]{1,16})?";
export const HERITAGE_BOUNDS_PATTERN=`^${coordinatePattern}(?:,${coordinatePattern}){3}(?![\\s\\S])`;
const boundsPattern=new RegExp(HERITAGE_BOUNDS_PATTERN);

function parseHeritageBounds(value:unknown):HeritageBounds|null{
 if(typeof value!=="string"||!boundsPattern.test(value))return null;
 const [west,south,east,north]=value.split(",").map(Number);
 return west>=-180&&east<=180&&south>=-90&&north<=90&&west<east&&south<north
  ? [west,south,east,north] : null;
}

export function isPointWithinHeritageBounds(point:[number,number],[west,south,east,north]:HeritageBounds):boolean{
 const [longitude,latitude]=point;
 return longitude>=west&&longitude<=east&&latitude>=south&&latitude<=north;
}

export function parseHeritageQuery(kind:HeritageKind,x:unknown):HeritageQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["q","category","page","limit","bbox"].includes(k)))return null;
 const q=x.q??"",category=x.category??"all";
 const parse=(s:unknown,d:number,m:number)=>s===undefined?d:typeof s==="string"&&/^[1-9]\d{0,4}$/.test(s)&&int(Number(s),1,m)?Number(s):null;
 const page=parse(x.page,1,2000),limit=parse(x.limit,20,50);
 if(!plain(q,100)||typeof category!=="string"||category!=="all"&&!Object.hasOwn(kind==="culture"?CULTURE_CATEGORIES:PLACE_CATEGORIES,category)||page===null||limit===null)return null;
 const query={q:q.trim().normalize("NFC"),category,page,limit};
 if(!Object.hasOwn(x,"bbox"))return query;
 if(kind!=="places")return null;
 const bbox=parseHeritageBounds(x.bbox);
 return bbox?{...query,bbox}:null;
}

export function parseHeritageClusterQuery(value:unknown):HeritageClusterQuery|null{
 if(!rec(value)||Object.keys(value).some(key=>!["q","category","bbox","grid","markers"].includes(key)))return null;
 const {grid:rawGrid="8",markers,...filters}=value;
 if(markers!==undefined&&markers!=="1")return null;
 const grid=HERITAGE_MAP_GRIDS.find(size=>String(size)===rawGrid);
 const query=parseHeritageQuery("places",filters);
 return grid&&query?.bbox?{q:query.q,category:query.category,bbox:query.bbox,grid,...(markers==="1"?{markerDetails:true}:{})}:null;
}

export function matchesHeritageClusters(value:unknown,q:HeritageClusterQuery):value is HeritageClusterResult{
 if(!rec(value)||!exact(value,["schemaVersion","generation","bbox","grid","total","clusters"])||
  value.schemaVersion!==HERITAGE_VERSION||value.generation!==GENERATION||value.grid!==q.grid||
  !Array.isArray(value.bbox)||value.bbox.length!==4||value.bbox.some((bound,index)=>bound!==q.bbox[index])||
  !int(value.total,0,10000000)||!Array.isArray(value.clusters)||value.clusters.length>q.grid*q.grid)return false;
 let prior=-1,total=0;
 const singletonIds=new Set<string>();
 const clusterKeys=["column","row","center","count","placeId",...(q.markerDetails?["marker"]:[])];
 for(const cluster of value.clusters){
  if(!rec(cluster)||!exact(cluster,clusterKeys)||
   !int(cluster.column,0,q.grid-1)||!int(cluster.row,0,q.grid-1)||!int(cluster.count,1,10000000)||
   !Array.isArray(cluster.center)||cluster.center.length!==2||
   !cluster.center.every(v=>typeof v==="number"&&Number.isFinite(v))||
   !isPointWithinHeritageBounds([cluster.center[0],cluster.center[1]],q.bbox))return false;
  if(cluster.count===1){
   if(!isId(cluster.placeId)||singletonIds.has(cluster.placeId))return false;
   singletonIds.add(cluster.placeId);
   if(q.markerDetails){
    const marker=cluster.marker;
    if(!rec(marker)||!exact(marker,["title","indigenousTitle","category"])||!plain(marker.title,200,1)||
     !(marker.indigenousTitle===null||plain(marker.indigenousTitle,160,1))||
     typeof marker.category!=="string"||!Object.hasOwn(PLACE_CATEGORIES,marker.category)||
     (q.category!=="all"&&marker.category!==q.category))return false;
   }
  }else if(cluster.placeId!==null||(q.markerDetails&&cluster.marker!==null))return false;
  const cell=cluster.row*q.grid+cluster.column;
  if(cell<=prior)return false;
  prior=cell;
  total+=cluster.count;
 }
 return total===value.total;
}
export function heritageQueryString(q:HeritageQuery):string{
 const params=new URLSearchParams({q:q.q,category:q.category,page:String(q.page),limit:String(q.limit)});
 if(q.bbox)params.set("bbox",q.bbox.map(n=>{
  const value=String(n);
  return value.includes("e")?n.toFixed(16).replace(/\.?0+$/, ""):value;
 }).join(","));
 return params.toString();
}
export function heritageClusterQueryString(query:HeritageClusterQuery):string{
 const params=new URLSearchParams(heritageQueryString({...query,page:1,limit:20}));
 params.delete("page");
 params.delete("limit");
 params.set("grid",String(query.grid));
 if(query.markerDetails)params.set("markers","1");
 return params.toString();
}
export function isHeritageItem(x:unknown):x is HeritageItem{
 if(!rec(x)||!exact(x,["id","kind","title","indigenousTitle","category","summary","body","tribes","area","visibility","point","rights","publishedAt"])||!isId(x.id)||!isKind(x.kind)||!plain(x.title,200,1)||!(x.indigenousTitle===null||plain(x.indigenousTitle,160,1))||typeof x.category!=="string"||!Object.hasOwn(x.kind==="culture"?CULTURE_CATEGORIES:PLACE_CATEGORIES,x.category)||!plain(x.summary,1000,1)||!Array.isArray(x.body)||x.body.length>30||!x.body.every(b=>plain(b,2000,1))||!Array.isArray(x.tribes)||x.tribes.length>20||!x.tribes.every(t=>plain(t,100,1))||!(x.area===null||plain(x.area,160,1))||!isRightsNotice(x.rights)||!mayPublish(x.rights)||typeof x.publishedAt!=="string"||!Number.isFinite(Date.parse(x.publishedAt)))return false;
 if(x.visibility==="content")return x.point===null&&x.area===null;
 if(x.kind!=="places")return false;
 if(x.visibility==="approximate")return x.point===null&&plain(x.area,160,1);
 return x.visibility==="precise"&&Array.isArray(x.point)&&x.point.length===2&&x.point.every(v=>typeof v==="number"&&Number.isFinite(v))&&x.point[0]>=-180&&x.point[0]<=180&&x.point[1]>=-90&&x.point[1]<=90;
}
export function isHeritageResult(x:unknown):x is HeritageResult{
 return rec(x)&&exact(x,["schemaVersion","generation","kind","total","page","limit","items"])&&x.schemaVersion===HERITAGE_VERSION&&x.generation===GENERATION&&isKind(x.kind)&&int(x.total,0,10000000)&&int(x.page,1,2000)&&int(x.limit,1,50)&&Array.isArray(x.items)&&x.items.length<=x.limit&&x.items.every(i=>isHeritageItem(i)&&i.kind===x.kind);
}

/** Query-bound public projection rejects stale pages, duplicate and off-viewport records. */
export function matchesHeritageQuery(x:unknown,kind:HeritageKind,q:HeritageQuery):x is HeritageResult{
 if(!isHeritageResult(x)||x.kind!==kind||x.page!==q.page||x.limit!==q.limit)return false;
 const offset=(q.page-1)*q.limit;
 if(x.items.length!==Math.min(q.limit,Math.max(0,x.total-offset))||new Set(x.items.map(i=>i.id)).size!==x.items.length)return false;
 return x.items.every(i=>(q.category==="all"||i.category===q.category)&&
  (!q.bbox||(kind==="places"&&i.visibility==="precise"&&i.point!==null&&isPointWithinHeritageBounds(i.point,q.bbox))));
}
