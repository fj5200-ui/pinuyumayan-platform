import {randomBytes,createHash,scrypt,timingSafeEqual,createCipheriv,createDecipheriv} from "node:crypto";
import * as OTPAuth from "otpauth";
export const digest=(s:string)=>createHash("sha256").update(s).digest("hex");
export const newToken=()=>randomBytes(32).toString("base64url");
export function sameSecret(a:string,b:string){const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);}
const derive=(password:string,salt:Buffer)=>new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,64,{N:32768,r:8,p:1,maxmem:64*1024*1024},(e,k)=>e?reject(e):resolve(k)));
export async function passwordHash(password:string){const salt=randomBytes(16);return "scrypt-v1$"+salt.toString("hex")+"$"+(await derive(password,salt)).toString("hex");}
export async function verifyPassword(password:string,stored:string){const m=/^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(stored);if(!m)throw Error("invalid password storage");const key=await derive(password,Buffer.from(m[1],"hex"));return timingSafeEqual(key,Buffer.from(m[2],"hex"));}
export function encryptTotp(secret:string,key:Buffer){if(key.length!==32)throw Error("invalid key");const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv);cipher.setAAD(Buffer.from("pinu-identity-totp-v1"));const b=Buffer.concat([cipher.update(secret,"utf8"),cipher.final()]);return [iv,cipher.getAuthTag(),b].map(x=>x.toString("base64url")).join(".");}
export function decryptTotp(encoded:string,key:Buffer){const [iv,tag,b,...rest]=encoded.split(".");if(rest.length||!iv||!tag||!b||key.length!==32)throw Error("invalid encrypted secret");const d=createDecipheriv("aes-256-gcm",key,Buffer.from(iv,"base64url"));d.setAAD(Buffer.from("pinu-identity-totp-v1"));d.setAuthTag(Buffer.from(tag,"base64url"));return Buffer.concat([d.update(Buffer.from(b,"base64url")),d.final()]).toString("utf8");}
export function totp(secret:string){return new OTPAuth.TOTP({issuer:"Pinuyumayan",label:"isolated-validation",algorithm:"SHA1",digits:6,period:30,secret:OTPAuth.Secret.fromBase32(secret)});}
export function verifyTotpStep(secret:string,code:string,last:number,now=Date.now()):number|null{const delta=totp(secret).validate({token:code,window:1,timestamp:now});if(delta===null)return null;const step=Math.floor(now/30000)+delta;return step>last?step:null;}
export const newTotpSecret=()=>new OTPAuth.Secret({size:20}).base32;
