import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isToken,type Identity} from "../../../packages/platform-contract/identity.ts";
import {isNativePasswordLogin,nativeSession} from "../../../packages/platform-contract/native-identity.ts";

type Actor={identity:Identity;sessionId:string};
type Handlers={
 actor:(request:FastifyRequest)=>Promise<Actor|null>;
 login:(request:FastifyRequest,reply:FastifyReply,native:boolean)=>Promise<unknown>;
 logout:(request:FastifyRequest,reply:FastifyReply)=>Promise<unknown>;
 fail:(request:FastifyRequest,reply:FastifyReply,status:number,code:string)=>unknown;
};
const emptyObject=(x:unknown)=>typeof x==="object"&&x!==null&&!Array.isArray(x)&&Object.keys(x).length===0;

// This sibling plugin exposes only password/TOTP login, session validation and
// revocation. It never registers the Web BFF's CMS, registration, recovery or
// Passkey routes. The generation header proves compatibility, not client identity.
export function registerNativeIdentity(app:FastifyInstance,h:Handlers){
 app.addHook("onRequest",async(q,r)=>{
  r.header("cache-control","private, no-store").header("pragma","no-cache");
  if(["cookie","origin","sec-fetch-site","sec-fetch-dest","sec-fetch-user","x-pinu-bff-key"].some(name=>q.headers[name]!==undefined))return h.fail(q,r,403,"FORBIDDEN");
  if(q.raw.url?.includes("?"))return h.fail(q,r,400,"INVALID_QUERY");
  if(q.headers["x-pinu-generation"]!==GENERATION)return h.fail(q,r,409,"GENERATION_MISMATCH");
 });
 app.post("/login",{bodyLimit:8192},async(q,r)=>{
  if(q.headers.authorization!==undefined)return h.fail(q,r,400,"INVALID_INPUT");
  if(!isNativePasswordLogin(q.body))return h.fail(q,r,400,"INVALID_INPUT");
  return h.login(q,r,true);
 });
 const bearer=(q:FastifyRequest,r:FastifyReply)=>{
  const header=q.headers.authorization;
  return typeof header==="string"&&header.startsWith("Bearer ")&&isToken(header.slice(7))?true:h.fail(q,r,401,"AUTH_REQUIRED");
 };
 app.get("/me",async(q,r)=>{
  if(bearer(q,r)!==true)return r;
  const actor=await h.actor(q);
  return actor?nativeSession(actor.identity,actor.sessionId):h.fail(q,r,401,"AUTH_REQUIRED");
 });
 app.post("/logout",{bodyLimit:8192},async(q,r)=>{
  if(bearer(q,r)!==true)return r;
  if(!emptyObject(q.body))return h.fail(q,r,400,"INVALID_INPUT");
  return h.logout(q,r);
 });
}
