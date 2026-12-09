// Revocation plans include the source and WAV derivatives; never interpolate raw object keys into URLs.
import {validBucket,validObjectKey,encodeObjectKey} from "./object-path.mjs";
const actions=new Set(["create","update","delete"]);
const plan=(bucket,key,action)=>{
 if(!validBucket(bucket)||!validObjectKey(key)||!actions.has(action))return null;
 const keys=[key];
 if(key.toLowerCase().endsWith(".wav")){
  const stem=key.slice(0,-4);
  keys.push(stem+".m4a",stem+".opus");
 }
 return {bucket,key,action,edgeUrls:keys.map(k=>"https://media.pinuyumayan.tw/"+bucket+"/"+encodeObjectKey(k)),strategy:"ban"};
};
export function purgePlanForEvent(ev){
 if(typeof ev!=="object"||ev===null||Array.isArray(ev))return null;
 const path=ev.FullPath??ev.fullPath??ev.file_path;
 const action=ev.action??ev.Action??"update";
 if(typeof path!=="string"||!path.startsWith("/buckets/"))return null;
 const rest=path.slice("/buckets/".length),i=rest.indexOf("/");
 if(i<=0)return null;
 return plan(rest.slice(0,i),rest.slice(i+1),action);
}
export function revokePlan(bucket,keys){
 if(!validBucket(bucket)||!Array.isArray(keys))return [];
 return [...new Set(keys)].map(key=>plan(bucket,key,"delete")).filter(Boolean);
}
