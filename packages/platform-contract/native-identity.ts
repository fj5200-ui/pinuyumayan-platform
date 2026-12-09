import {GENERATION} from "./status.ts";
import {isIdentity,isLoginInput,isToken,isUuid,type Identity} from "./identity.ts";

export const NATIVE_IDENTITY_VERSION="1.0.0" as const;
export type NativePasswordLogin={identifier:string;password:string;otp?:string};
export type NativeSession={schemaVersion:typeof NATIVE_IDENTITY_VERSION;generation:typeof GENERATION;identity:Identity;sessionId:string};
export type NativeLogin=NativeSession & {token:string};
const record=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const exact=(x:Record<string,unknown>,keys:string[])=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
export function isNativePasswordLogin(x:unknown):x is NativePasswordLogin{
 return isLoginInput(x)&&"password" in x;
}
export function isNativeSession(x:unknown):x is NativeSession{
 return record(x)&&exact(x,["schemaVersion","generation","identity","sessionId"])&&x.schemaVersion===NATIVE_IDENTITY_VERSION&&x.generation===GENERATION&&isIdentity(x.identity)&&isUuid(x.sessionId);
}
export function isNativeLogin(x:unknown):x is NativeLogin{
 if(!record(x)||!exact(x,["schemaVersion","generation","identity","sessionId","token"])||!isToken(x.token))return false;
 const {token,...session}=x;return isNativeSession(session);
}
export const nativeSession=(identity:Identity,sessionId:string):NativeSession=>({schemaVersion:NATIVE_IDENTITY_VERSION,generation:GENERATION,identity,sessionId});
