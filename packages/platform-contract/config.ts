import {GENERATION} from "./status.ts";
export const CONFIG_VERSION="1.0.0";
export const ROUTES={"web-service-status":{href:"/support/status",label:"服務狀態"},"web-appearance":{href:"/preferences/appearance",label:"外觀與閱讀"}} as const;
export type RouteId=keyof typeof ROUTES;
export const THEMES=["system","light","dark"] as const;
export type Theme=typeof THEMES[number];
export type Preferences={theme:Theme;textScale:number;lineHeight:number;density:"compact"|"standard"|"comfortable";motion:"system"|"reduce";enhancedLinks:boolean};
export const DEFAULT_PREFERENCES:Preferences={theme:"system",textScale:100,lineHeight:1.65,density:"standard",motion:"system",enhancedLinks:false};
const record=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function isPreferences(v:unknown):v is Preferences{
 return record(v)&&exact(v,["theme","textScale","lineHeight","density","motion","enhancedLinks"])&&THEMES.includes(v.theme as Theme)&&typeof v.textScale==="number"&&Number.isInteger(v.textScale)&&v.textScale>=85&&v.textScale<=130&&v.textScale%5===0&&[1.5,1.65,1.8].includes(v.lineHeight as number)&&["compact","standard","comfortable"].includes(v.density as string)&&["system","reduce"].includes(v.motion as string)&&typeof v.enhancedLinks==="boolean";
}
export type PublicConfig={brand:{name:string;logo:"pds-logo"};navigation:{routeId:RouteId;label:string}[];defaults:Preferences};
export type PublishedConfig={schemaVersion:typeof CONFIG_VERSION;generation:typeof GENERATION;revision:number;publishedAt:string;config:PublicConfig};
const label=(x:unknown,max:number):x is string=>typeof x==="string"&&x.length>0&&x.length<=max&&x===x.trim()&&!/[<>&\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
export function isPublicConfig(v:unknown):v is PublicConfig {
 if(!record(v)||!exact(v,["brand","navigation","defaults"])||!record(v.brand)||!exact(v.brand,["name","logo"])||!label(v.brand.name,40)||v.brand.logo!=="pds-logo"||!Array.isArray(v.navigation)||v.navigation.length<1||v.navigation.length>Object.keys(ROUTES).length||!isPreferences(v.defaults))return false;
 const ids=new Set<RouteId>();
 for(const n of v.navigation){if(!record(n)||!exact(n,["routeId","label"])||typeof n.routeId!=="string"||!Object.hasOwn(ROUTES,n.routeId)||ids.has(n.routeId as RouteId)||!label(n.label,24))return false;ids.add(n.routeId as RouteId);}
 return ids.has("web-service-status");
}
export function isPublishedConfig(v:unknown):v is PublishedConfig{
 return record(v)&&exact(v,["schemaVersion","generation","revision","publishedAt","config"])&&v.schemaVersion===CONFIG_VERSION&&v.generation===GENERATION&&typeof v.revision==="number"&&Number.isSafeInteger(v.revision)&&v.revision>0&&typeof v.publishedAt==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v.publishedAt)&&Number.isFinite(Date.parse(v.publishedAt))&&isPublicConfig(v.config);
}
// Safe built-in presentation baseline; never represented as a published DB revision.
export const SAFE_CONFIG:PublicConfig={brand:{name:"卑南族文化綜合平台",logo:"pds-logo"},navigation:[{routeId:"web-service-status",label:"服務狀態"},{routeId:"web-appearance",label:"外觀與閱讀"}],defaults:DEFAULT_PREFERENCES};
export const configETag=(revision:number)=>'"pinu-public-config-r'+revision+'"';
export const preferencesSchema={type:"object",additionalProperties:false,required:["theme","textScale","lineHeight","density","motion","enhancedLinks"],properties:{theme:{enum:[...THEMES]},textScale:{type:"integer",minimum:85,maximum:130,multipleOf:5},lineHeight:{enum:[1.5,1.65,1.8]},density:{enum:["compact","standard","comfortable"]},motion:{enum:["system","reduce"]},enhancedLinks:{type:"boolean"}}} as const;
export const publishedConfigSchema={type:"object",additionalProperties:false,required:["schemaVersion","generation","revision","publishedAt","config"],properties:{schemaVersion:{const:CONFIG_VERSION},generation:{const:GENERATION},revision:{type:"integer",minimum:1,maximum:Number.MAX_SAFE_INTEGER},publishedAt:{type:"string",format:"date-time"},config:{type:"object",additionalProperties:false,required:["brand","navigation","defaults"],properties:{brand:{type:"object",additionalProperties:false,required:["name","logo"],properties:{name:{type:"string",minLength:1,maxLength:40},logo:{const:"pds-logo"}}},navigation:{type:"array",minItems:1,maxItems:2,items:{type:"object",additionalProperties:false,required:["routeId","label"],properties:{routeId:{enum:Object.keys(ROUTES)},label:{type:"string",minLength:1,maxLength:24}}}},defaults:preferencesSchema}}}} as const;
export function parsePreferenceCookie(raw:string|undefined,defaults:Preferences):Preferences{
 if(!raw||raw.length>1000)return {...defaults};
 try{const v=JSON.parse(raw);return isPreferences(v)?v:{...defaults};}catch{return {...defaults};}
}
