// Quarantine is a plan only. Preserve object names and refuse ambiguous or nested quarantine keys.
import {validObjectKey} from "./object-path.mjs";
export const QUARANTINE_REASONS=["mime-mismatch","unknown-format","scan-failed","oversize"];
export function isQuarantined(key){return typeof key==="string"&&(key==="_quarantine"||key.startsWith("_quarantine/"));}
export function quarantinePath(key,reason){
 if(!QUARANTINE_REASONS.includes(reason))throw new Error("invalid-quarantine-reason");
 if(!validObjectKey(key)||isQuarantined(key))throw new Error("invalid-key");
 return "_quarantine/"+reason+"/"+key;
}
export function restorePath(qKey){
 if(!validObjectKey(qKey)||!isQuarantined(qKey))return null;
 const parts=qKey.split("/");
 if(parts.length<3||!QUARANTINE_REASONS.includes(parts[1]))return null;
 const key=parts.slice(2).join("/");
 return validObjectKey(key)&&!isQuarantined(key)?key:null;
}
