// Shared versioned public contract. No internal topology or private error messages.
export const GENERATION = "rebuild-20261206-1820";
export const CONTRACT_VERSION = "1.0.0";
export const SERVICES = [
 ["web","網站前台"],["identity","會員與身分認證"],["content-search","內容與搜尋服務"],["gis","部落地圖服務"],["media","影音播放服務"],["language","族語查詢與語音服務"],["social-message","社群與私人訊息"],["notification","通知服務"],["object-storage","媒體物件儲存"],["android-api","Android App API"]
] as const;
export type ServiceId = typeof SERVICES[number][0];
export const STATES = ["operational","degraded","partial","outage","maintenance","unknown"] as const;
export type ServiceState = typeof STATES[number];
export const DETAILS = ["readiness_passed","readiness_failed","not_monitored","stale","invalid_evidence"] as const;
export type Detail = typeof DETAILS[number];
export type ServiceObservation = {id:ServiceId;state:ServiceState;checkedAt:string|null;detail:Detail};
export type StatusSnapshot = {version:typeof CONTRACT_VERSION;generation:typeof GENERATION;environment:"validation";generatedAt:string;services:ServiceObservation[]};
export const FRESHNESS_SECONDS=120;
export const statusSchema = {
 type:"object",additionalProperties:false,required:["version","generation","environment","generatedAt","services"],
 properties:{version:{const:CONTRACT_VERSION},generation:{const:GENERATION},environment:{const:"validation"},generatedAt:{type:"string",format:"date-time"},
 services:{type:"array",minItems:SERVICES.length,maxItems:SERVICES.length,items:{type:"object",additionalProperties:false,required:["id","state","checkedAt","detail"],properties:{id:{enum:SERVICES.map(s=>s[0])},state:{enum:[...STATES]},checkedAt:{anyOf:[{type:"string",format:"date-time"},{type:"null"}]},detail:{enum:[...DETAILS]}}}}}
} as const;
const iso = (s:unknown):s is string => typeof s==="string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(s) && Number.isFinite(Date.parse(s));
const exact = (o:Record<string,unknown>,keys:string[])=>Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const record=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
export function isStatusSnapshot(x:unknown):x is StatusSnapshot {
 if(!record(x)||!exact(x,["version","generation","environment","generatedAt","services"])||x.version!==CONTRACT_VERSION||x.generation!==GENERATION||x.environment!=="validation"||!iso(x.generatedAt)||!Array.isArray(x.services)||x.services.length!==SERVICES.length)return false;
 const seen=new Set<string>();
 for(const r of x.services){
  if(!record(r)||!exact(r,["id","state","checkedAt","detail"])||typeof r.id!=="string"||!SERVICES.some(([id])=>id===r.id)||seen.has(r.id)||!STATES.includes(r.state as ServiceState)||!DETAILS.includes(r.detail as Detail)||!(r.checkedAt===null||iso(r.checkedAt)))return false;
  if(r.state!=="unknown"&&(r.checkedAt===null||Date.parse(r.checkedAt)>Date.parse(x.generatedAt)+5000||Date.parse(x.generatedAt)-Date.parse(r.checkedAt)>FRESHNESS_SECONDS*1000))return false;
  if(r.detail==="not_monitored"&&(r.state!=="unknown"||r.checkedAt!==null))return false;
  if(r.detail==="readiness_passed"&&r.state!=="operational")return false;
  if(r.detail==="readiness_failed"&&r.state!=="outage")return false;
  if((r.detail==="stale"||r.detail==="invalid_evidence")&&r.state!=="unknown")return false;
  seen.add(r.id);
 }
 return true;
}
export function snapshotFromRows(rows:{id:string;state:ServiceState;checkedAt:Date;detail:Detail}[],now=new Date()):StatusSnapshot{
 const latest=new Map(rows.map(r=>[r.id,r]));
 return {version:CONTRACT_VERSION,generation:GENERATION,environment:"validation",generatedAt:now.toISOString(),services:SERVICES.map(([id])=>{
  const r=latest.get(id);
  if(!r)return {id,state:"unknown",checkedAt:null,detail:"not_monitored"};
  const t=r.checkedAt.getTime(),delta=now.getTime()-t;
  if(!Number.isFinite(t)||delta < -5000)return {id,state:"unknown",checkedAt:null,detail:"invalid_evidence"};
  if(delta>FRESHNESS_SECONDS*1000)return {id,state:"unknown",checkedAt:r.checkedAt.toISOString(),detail:"stale"};
  return {id,state:r.state,checkedAt:r.checkedAt.toISOString(),detail:r.detail};
 })};
}
