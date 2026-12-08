// 隔離政策（eng-30-04）：未通過掃描的物件移入同 bucket 的 _quarantine/<原因>/ 前綴，保留原 key 供覆核。
export const QUARANTINE_REASONS=["mime-mismatch","unknown-format","scan-failed","oversize"];
export function quarantinePath(key,reason){
 if(!QUARANTINE_REASONS.includes(reason))throw new Error("invalid-quarantine-reason");
 if(typeof key!=="string"||key.length===0||key.startsWith("/"))throw new Error("invalid-key");
 return "_quarantine/"+reason+"/"+key.replace(/^\/+/,"");
}
export function isQuarantined(key){return key.startsWith("_quarantine/");}
export function restorePath(qKey){if(!isQuarantined(qKey))return null;const parts=qKey.split("/");if(parts.length<3)return null;return parts.slice(2).join("/");}
