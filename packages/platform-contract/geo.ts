import {GENERATION} from "./status.ts";
import {plain} from "./rights.ts";
export const GEO_VERSION="1.0.0";
export const GEO_KINDS=["tribes","places","layers"] as const;
export type GeoKind=(typeof GEO_KINDS)[number];
export type GeoPlaceKind="tribe"|"landmark"|"service"|"trail";
export type GeoLayerKind="base"|"overlay";
export type GeoPolygon={type:"Polygon";coordinates:number[][][]};
export type GeoTribe={slug:string;nameZh:string;nameTribal:string|null;center:[number,number];area:GeoPolygon|null;sourceLicense:string;sourceRef:string};
export type GeoPlace={id:string;name:string;kind:GeoPlaceKind;tribe:string|null;point:[number,number]};
export type GeoLayer={key:string;label:string;kind:GeoLayerKind;bounds:GeoPolygon|null;legendSource:string|null};
export type GeoResult={schemaVersion:"1.0.0";generation:typeof GENERATION;kind:GeoKind;total:number;items:(GeoTribe|GeoPlace|GeoLayer)[]};
/** Parsed public geo query. URL `near` is `lat,lng`; the parsed value is `[lng,lat]` (GeoJSON order). */
export type GeoQuery={kind:GeoKind;near?:[number,number];radiusM?:number;bbox?:[number,number,number,number];limit:number};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,ks:string[])=>Object.keys(x).length===ks.length&&ks.every(k=>Object.hasOwn(x,k));
const int=(x:unknown,min:number,max:number):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const isKind=(x:unknown):x is GeoKind=>x==="tribes"||x==="places"||x==="layers";
export const isGeoPlaceKind=(x:unknown):x is GeoPlaceKind=>x==="tribe"||x==="landmark"||x==="service"||x==="trail";
export const isGeoLayerKind=(x:unknown):x is GeoLayerKind=>x==="base"||x==="overlay";
export const GEO_SLUG_PATTERN="^[a-z][a-z0-9-]{1,62}[a-z0-9]$";
const slugPattern=new RegExp(GEO_SLUG_PATTERN);
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const coordinatePattern="-?(?:0|[1-9][0-9]{0,2})(?:\\.[0-9]{1,16})?";
const nearPattern=new RegExp(`^(${coordinatePattern}),(${coordinatePattern})(?![\\s\\S])$`);
const boundsPattern=new RegExp(`^${coordinatePattern}(?:,${coordinatePattern}){3}(?![\\s\\S])`);
export const isGeoPoint=(x:unknown):x is [number,number]=>Array.isArray(x)&&x.length===2&&x.every(v=>typeof v==="number"&&Number.isFinite(v))&&x[0]>=-180&&x[0]<=180&&x[1]>=-90&&x[1]<=90;
const ring=(points:unknown):points is number[][]=>Array.isArray(points)&&points.length>=4&&points.length<=1024&&points.every(p=>isGeoPoint(p)&&typeof p[0]==="number");
export const isGeoPolygon=(x:unknown):x is GeoPolygon=>rec(x)&&exact(x,["type","coordinates"])&&x.type==="Polygon"&&Array.isArray(x.coordinates)&&x.coordinates.length>=1&&x.coordinates.length<=16&&x.coordinates.every(ring);
/** Approximate great-circle distance in meters; only used for monotonic binding checks. */
function distanceM(a:[number,number],b:[number,number]):number{
 const rad=Math.PI/180,lat1=a[1]*rad,lat2=b[1]*rad,dLat=(b[1]-a[1])*rad,dLng=(b[0]-a[0])*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLng/2)**2;
 return 6371000*2*Math.asin(Math.min(1,Math.sqrt(h)));
}
export function isGeoTribe(x:unknown):x is GeoTribe{
 return rec(x)&&exact(x,["slug","nameZh","nameTribal","center","area","sourceLicense","sourceRef"])&&
  typeof x.slug==="string"&&slugPattern.test(x.slug)&&plain(x.nameZh,120,1)&&
  (x.nameTribal===null||plain(x.nameTribal,160,1))&&isGeoPoint(x.center)&&
  (x.area===null||isGeoPolygon(x.area))&&plain(x.sourceLicense,120,1)&&plain(x.sourceRef,500,1);
}
export function isGeoPlace(x:unknown):x is GeoPlace{
 return rec(x)&&exact(x,["id","name","kind","tribe","point"])&&typeof x.id==="string"&&uuidPattern.test(x.id)&&
  plain(x.name,120,1)&&isGeoPlaceKind(x.kind)&&(x.tribe===null||plain(x.tribe,60,1))&&isGeoPoint(x.point);
}
export function isGeoLayer(x:unknown):x is GeoLayer{
 return rec(x)&&exact(x,["key","label","kind","bounds","legendSource"])&&
  typeof x.key==="string"&&slugPattern.test(x.key)&&plain(x.label,120,1)&&isGeoLayerKind(x.kind)&&
  (x.bounds===null||isGeoPolygon(x.bounds))&&(x.legendSource===null||plain(x.legendSource,500,1));
}
export function parseGeoBounds(x:unknown):[number,number,number,number]|null{
 if(typeof x!=="string"||!boundsPattern.test(x))return null;
 const [west,south,east,north]=x.split(",").map(Number);
 return west>=-180&&east<=180&&south>=-90&&north<=90&&west<east&&south<north
  ? [west,south,east,north] : null;
}
/** Exact-key public query guard. `near=lat,lng`; layers carry no coordinates so spatial keys are rejected. */
export function parseGeoQuery(x:unknown):GeoQuery|null{
 if(!rec(x)||Object.keys(x).some(k=>!["kind","near","radius","bbox","limit"].includes(k)))return null;
 const kind=x.kind;
 if(typeof kind!=="string"||!isKind(kind))return null;
 const limit=x.limit===undefined?50:typeof x.limit==="string"&&/^[1-9][0-9]{0,2}$/.test(x.limit)&&Number(x.limit)<=200?Number(x.limit):null;
 if(limit===null)return null;
 if(kind==="layers"&&("near"in x||"radius"in x||"bbox"in x))return null;
 const query:GeoQuery={kind,limit};
 if(x.near!==undefined){
  if(typeof x.near!=="string")return null;
  const m=nearPattern.exec(x.near);
  if(!m)return null;
  const lat=Number(m[1]),lng=Number(m[2]);
  if(lat<-90||lat>90||lng<-180||lng>180)return null;
  query.near=[lng,lat];
 }
 if(x.radius!==undefined){
  if(query.near===undefined||typeof x.radius!=="string"||!/^[1-9][0-9]{0,5}$/.test(x.radius)||Number(x.radius)>100000)return null;
  query.radiusM=Number(x.radius);
 }
 if(x.bbox!==undefined){
  const bbox=parseGeoBounds(x.bbox);
  if(!bbox)return null;
  query.bbox=bbox;
 }
 return query;
}
/** Query-bound public projection: rejects wrong generation, duplicate identities, off-bbox and non-monotonic near ordering. */
export function matchesGeoPublic(x:unknown,q:GeoQuery):x is GeoResult{
 if(!rec(x)||!exact(x,["schemaVersion","generation","kind","total","items"])||
  x.schemaVersion!==GEO_VERSION||x.generation!==GENERATION||x.kind!==q.kind||
  !int(x.total,0,10000000)||!Array.isArray(x.items)||x.items.length>q.limit||x.items.length>x.total)return false;
 const guard=(i:unknown):i is GeoTribe|GeoPlace|GeoLayer=>q.kind==="tribes"?isGeoTribe(i):q.kind==="places"?isGeoPlace(i):isGeoLayer(i);
 if(!x.items.every(guard))return false;
 const identityOf=(i:unknown):string=>q.kind==="tribes"?(i as GeoTribe).slug:q.kind==="places"?(i as GeoPlace).id:(i as GeoLayer).key;
 const identities=x.items.map(identityOf);
 if(new Set(identities).size!==identities.length)return false;
 const pointOf=(i:unknown):[number,number]|null=>q.kind==="tribes"?(i as GeoTribe).center:q.kind==="places"?(i as GeoPlace).point:null;
 if(q.bbox&&!x.items.every(i=>{const p=pointOf(i);return p!==null&&p[0]>=q.bbox![0]&&p[0]<=q.bbox![2]&&p[1]>=q.bbox![1]&&p[1]<=q.bbox![3];}))return false;
 if(q.near){
  if(q.kind==="layers")return false;
  let prior=-1;
  for(const i of x.items){
   const p=pointOf(i);
   if(p===null)return false;
   const d=distanceM(q.near,p);
   // The database orders by spheroid distance; tolerate small model differences.
   if(prior>=0&&prior>d*1.01+1)return false;
   if(q.radiusM!==undefined&&d>q.radiusM*1.01+1)return false;
   prior=d;
  }
 }
 return true;
}
