// S3-01 (V3.2 Batch 2): fail-closed public/private read boundary.
// Pure decision function. The caller resolves the stored record from its
// own authorised metadata source; this module never reads storage, never
// returns content, and never confirms existence to an unauthorised caller:
// a missing object is 404 whether or not the caller is authorised, and a
// private object without authorisation is 403 with no detail.
import {validBucket,validObjectKey} from "./object-path.mjs";

export const VISIBILITIES=Object.freeze(["public","private"]);

function deny(status,reason){return {allowed:false,status,reason};}

export function authorizeRead(record,options={}){
 if(!record||typeof record!=="object"||Array.isArray(record))return deny(404,"not-found");
 const {bucket,key,visibility,exists}=record;
 if(!validBucket(bucket)||!validObjectKey(key))return deny(404,"not-found");
 if(exists!==true)return deny(404,"not-found");
 if(!VISIBILITIES.includes(visibility))return deny(403,"denied");
 if(visibility==="private"&&options.authorized!==true)return deny(403,"denied");
 return {allowed:true,status:200,reason:"allowed"};
}
