import {GENERATION} from "./status.ts";
export const MEDIA_VERSION="1.0.0";
export const CORPUS_ORIGIN="https://s3.pinuyumayan.tw";
export const CORPUS_RELEASE="fb-20261115-0e62494a532a";
export const DIALECTS={Jianhe:"建和",Nanwang:"南王",Xiqun:"西群",Zhiben:"知本"} as const;
export const PLAYBACK_SPEEDS=[0.75,1,1.25,1.5,2] as const;
export type MediaItem={id:string;dialect:keyof typeof DIALECTS;mime:"audio/wav";bytes:number;sha256:string;durationMs:number;waveform:number[];rightsState:"source-review-required"};
export type MediaCatalog={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"validation";verifiedAt:string;source:{releaseId:string;commit:string;licenseBlob:string;licenseSha256:string};items:MediaItem[]};
const object=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const hex=(x:unknown,n:number)=>typeof x==="string"&&x.length===n&&/^[0-9a-f]+$/.test(x);
const int=(x:unknown,lo:number,hi:number):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=lo&&x<=hi;
export function isMediaItem(x:unknown):x is MediaItem{
 return object(x)&&exact(x,["id","dialect","mime","bytes","sha256","durationMs","waveform","rightsState"])&&hex(x.id,64)&&typeof x.dialect==="string"&&Object.hasOwn(DIALECTS,x.dialect)&&x.mime==="audio/wav"&&int(x.bytes,65,1048576)&&hex(x.sha256,64)&&int(x.durationMs,1,60000)&&Array.isArray(x.waveform)&&x.waveform.length===48&&x.waveform.every(p=>typeof p==="number"&&Number.isFinite(p)&&p>=0&&p<=1)&&x.rightsState==="source-review-required";
}
export function isMediaCatalog(x:unknown):x is MediaCatalog{
 return object(x)&&exact(x,["schemaVersion","generation","scope","verifiedAt","source","items"])&&x.schemaVersion===MEDIA_VERSION&&x.generation===GENERATION&&x.scope==="validation"&&typeof x.verifiedAt==="string"&&Number.isFinite(Date.parse(x.verifiedAt))&&object(x.source)&&exact(x.source,["releaseId","commit","licenseBlob","licenseSha256"])&&typeof x.source.releaseId==="string"&&/^fb-[a-z0-9-]{1,80}$/.test(x.source.releaseId)&&hex(x.source.commit,40)&&hex(x.source.licenseBlob,40)&&hex(x.source.licenseSha256,64)&&Array.isArray(x.items)&&x.items.length>=1&&x.items.length<=16&&x.items.every(isMediaItem)&&new Set(x.items.map(i=>i.id)).size===x.items.length;
}
export function corpusUrl(item:MediaItem):string{
 if(!isMediaItem(item))throw Error("invalid corpus media");
 return CORPUS_ORIGIN+"/__pinu_corpus_audio/v1/"+item.id+"/"+item.sha256+".wav";
}
export type ByteRange={start:number;end:number};
export function parseSingleRange(value:string|null,size:number):ByteRange|null|"invalid"{
 if(value===null)return null;
 if(value.length>100||!Number.isSafeInteger(size)||size<=0)return "invalid";
 const m=/^bytes=(\d*)-(\d*)$/.exec(value);
 if(!m||(!m[1]&&!m[2]))return "invalid";
 if(!m[1]){const suffix=Number(m[2]);if(!Number.isSafeInteger(suffix)||suffix<=0)return "invalid";return {start:Math.max(0,size-suffix),end:size-1};}
 const start=Number(m[1]),end=m[2]?Math.min(Number(m[2]),size-1):size-1;
 return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&start<size&&end>=start?{start,end}:"invalid";
}
export const mediaValidationEnabled=(value:string|undefined)=>value===GENERATION;
export const mediaItemSchema={type:"object",additionalProperties:false,required:["id","dialect","mime","bytes","sha256","durationMs","waveform","rightsState"],properties:{id:{type:"string",pattern:"^[a-f0-9]{64}$"},dialect:{enum:Object.keys(DIALECTS)},mime:{const:"audio/wav"},bytes:{type:"integer",minimum:65,maximum:1048576},sha256:{type:"string",pattern:"^[a-f0-9]{64}$"},durationMs:{type:"integer",minimum:1,maximum:60000},waveform:{type:"array",minItems:48,maxItems:48,items:{type:"number",minimum:0,maximum:1}},rightsState:{const:"source-review-required"}}} as const;
export const mediaCatalogSchema={type:"object",additionalProperties:false,required:["schemaVersion","generation","scope","verifiedAt","source","items"],properties:{schemaVersion:{const:MEDIA_VERSION},generation:{const:GENERATION},scope:{const:"validation"},verifiedAt:{type:"string",format:"date-time"},source:{type:"object",additionalProperties:false,required:["releaseId","commit","licenseBlob","licenseSha256"],properties:{releaseId:{type:"string",pattern:"^fb-[a-z0-9-]{1,80}$"},commit:{type:"string",pattern:"^[a-f0-9]{40}$"},licenseBlob:{type:"string",pattern:"^[a-f0-9]{40}$"},licenseSha256:{type:"string",pattern:"^[a-f0-9]{64}$"}}},items:{type:"array",minItems:1,maxItems:16,items:mediaItemSchema}}} as const;
// Contract only until real quarantine provider, scan, RBAC and source approval are wired.
export const mediaUploadIntentSchema={type:"object",additionalProperties:false,required:["filename","mime","bytes","sha256","purpose"],properties:{filename:{type:"string",minLength:1,maxLength:160,pattern:"^[^/\\\\\\u0000-\\u001f\\u007f]+$"},mime:{enum:["audio/wav","audio/mpeg","audio/mp4","audio/flac","video/mp4","image/webp","image/jpeg","image/png"]},bytes:{type:"integer",minimum:1,maximum:134217728},sha256:{type:"string",pattern:"^[a-f0-9]{64}$"},purpose:{const:"quarantine"}}} as const;
export const mediaRightsRecordSchema={type:"object",additionalProperties:false,required:["assetId","sourceReference","rightsState","cultureState","scanState","deliveryState"],properties:{assetId:{type:"string",format:"uuid"},sourceReference:{type:"string",minLength:1,maxLength:500},rightsState:{enum:["pending","approved","denied"]},cultureState:{enum:["pending","approved","denied"]},scanState:{enum:["pending","clean","rejected"]},deliveryState:{enum:["quarantine","private","published","withdrawn"]}}} as const;
