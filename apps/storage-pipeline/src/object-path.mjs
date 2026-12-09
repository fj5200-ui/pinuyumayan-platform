// Object keys are not URL paths. Refuse ambiguous segments before generating plans.
export const validBucket=b=>typeof b==="string"&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(b);
export function validObjectKey(k){
 if(typeof k!=="string"||!k||/[\u0000-\u001f\u007f\\]/u.test(k))return false;
 if(k.split("/").some(p=>p===""||p==="."||p===".."))return false;
 try{encodeURIComponent(k);return true;}catch{return false;}
}
export const encodeObjectKey=k=>k.split("/").map(encodeURIComponent).join("/");
