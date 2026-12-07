import {GENERATION} from "./status.ts";
export const LANGUAGE_VERSION="1.0.0";
export const DIALECT_NAMES={Nanwang:"南王",Zhiben:"知本",Jianhe:"建和",Xiqun:"西群"} as const;
export type Dialect=keyof typeof DIALECT_NAMES;
export type CorpusSource="ilrdf"|"epark";
export type Query={q:string;dialect:Dialect|"all";source:CorpusSource|"all";audio:"all"|"referenced"|"missing";page:number;limit:number};
export type LanguageEntry={id:string;dialect:Dialect;source:CorpusSource;sourceRecordId:string;sourcePath:string;sourceSha256:string;sourceCommit:string;original:string;standard:string;originalPhonetic:string|null;standardPhonetic:string|null;zh:string[];en:string[];citation:string;declaredLicense:"CC BY-NC 4.0"|"CC BY-NC-SA 4.0";sourceRights:"review-required"|"approved";cultureState:"pending"|"approved";audioReferences:number};
export type LanguageResult={schemaVersion:"1.0.0";generation:typeof GENERATION;scope:"validation"|"public";total:number;page:number;limit:number;items:LanguageEntry[];counts:{dialect:Dialect;source:CorpusSource;count:number}[]};
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const int=(x:unknown,min:number,max:number):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=min&&x<=max;
const str=(x:unknown,n:number):x is string=>typeof x==="string"&&x.length<=n&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(x);
const hex=(x:unknown,n:number)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/.test(x);
const dialect=(x:unknown):x is Dialect=>typeof x==="string"&&Object.hasOwn(DIALECT_NAMES,x);
const source=(x:unknown):x is CorpusSource=>x==="ilrdf"||x==="epark";
const texts=(x:unknown,n:number):x is string[]=>Array.isArray(x)&&x.length<=n&&x.every(v=>str(v,256)&&v.length>0);
const positive=(s:unknown,min:number,max:number)=>typeof s==="string"&&/^[1-9]\d{0,5}$/.test(s)&&int(Number(s),min,max)?Number(s):null;
export function parseLanguageQuery(x:unknown):Query|null{
 if(!rec(x)||Object.keys(x).some(k=>!["q","dialect","source","audio","page","limit"].includes(k)))return null;
 const q=x.q??"",d=x.dialect??"all",s=x.source??"all",a=x.audio??"all",p=x.page===undefined?1:positive(x.page,1,2000),l=x.limit===undefined?20:positive(x.limit,1,50);
 if(!str(q,100)||!(d==="all"||dialect(d))||!(s==="all"||source(s))||!(a==="all"||a==="referenced"||a==="missing")||p===null||l===null)return null;
 return {q:q.trim().normalize("NFC"),dialect:d,source:s,audio:a,page:p,limit:l};
}
export function queryString(q:Query){return new URLSearchParams({q:q.q,dialect:q.dialect,source:q.source,audio:q.audio,page:String(q.page),limit:String(q.limit)}).toString();}
export function isLanguageEntry(x:unknown):x is LanguageEntry{
 if(!rec(x)||!exact(x,["id","dialect","source","sourceRecordId","sourcePath","sourceSha256","sourceCommit","original","standard","originalPhonetic","standardPhonetic","zh","en","citation","declaredLicense","sourceRights","cultureState","audioReferences"]))return false;
 return hex(x.id,64)&&dialect(x.dialect)&&source(x.source)&&str(x.sourceRecordId,120)&&str(x.sourcePath,400)&&hex(x.sourceSha256,64)&&hex(x.sourceCommit,40)&&str(x.original,256)&&x.original.length>0&&str(x.standard,256)&&x.standard.length>0&&(x.originalPhonetic===null||str(x.originalPhonetic,256))&&(x.standardPhonetic===null||str(x.standardPhonetic,256))&&texts(x.zh,32)&&x.zh.length>0&&texts(x.en,32)&&str(x.citation,1500)&&x.citation.length>0&&(x.source==="ilrdf"?x.declaredLicense==="CC BY-NC 4.0":x.declaredLicense==="CC BY-NC-SA 4.0")&&(x.sourceRights==="review-required"||x.sourceRights==="approved")&&(x.cultureState==="pending"||x.cultureState==="approved")&&int(x.audioReferences,0,100);
}
export function isLanguageResult(x:unknown):x is LanguageResult{
 return rec(x)&&exact(x,["schemaVersion","generation","scope","total","page","limit","items","counts"])&&x.schemaVersion===LANGUAGE_VERSION&&x.generation===GENERATION&&(x.scope==="public"||x.scope==="validation")&&int(x.total,0,10000000)&&int(x.page,1,2000)&&int(x.limit,1,50)&&Array.isArray(x.items)&&x.items.length<=x.limit&&x.items.every(isLanguageEntry)&&new Set(x.items.map(r=>r.id)).size===x.items.length&&(x.scope!=="public"||x.items.every(r=>r.sourceRights==="approved"&&r.cultureState==="approved"))&&Array.isArray(x.counts)&&x.counts.length<=8&&x.counts.every(r=>rec(r)&&exact(r,["dialect","source","count"])&&dialect(r.dialect)&&source(r.source)&&int(r.count,0,10000000));
}
export function isLanguageResultForQuery(x:unknown,q:Query,scope:LanguageResult["scope"]):x is LanguageResult{
 return isLanguageResult(x)&&x.scope===scope&&x.page===q.page&&x.limit===q.limit&&x.items.length===Math.min(q.limit,Math.max(0,x.total-(q.page-1)*q.limit))&&x.items.every(i=>(q.dialect==="all"||i.dialect===q.dialect)&&(q.source==="all"||i.source===q.source)&&(q.audio==="all"||q.audio==="referenced"&&i.audioReferences>0||q.audio==="missing"&&i.audioReferences===0))&&new Set(x.counts.map(c=>c.dialect+":"+c.source)).size===x.counts.length&&x.total<=x.counts.filter(c=>(q.dialect==="all"||c.dialect===q.dialect)&&(q.source==="all"||c.source===q.source)).reduce((n,c)=>n+c.count,0);
}
export const languageValidationEnabled=(x:string|undefined)=>x===GENERATION;
export const licenseUrl=(l:LanguageEntry["declaredLicense"])=>l==="CC BY-NC 4.0"?"https://creativecommons.org/licenses/by-nc/4.0/":"https://creativecommons.org/licenses/by-nc-sa/4.0/";
export const SOURCE_RIGHTS_URL="https://e-dictionary.ilrdf.org.tw/about?id=6c987092-47c7-ef11-bd58-00155db40116";
