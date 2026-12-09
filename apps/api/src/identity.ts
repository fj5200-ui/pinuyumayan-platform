import {registerNativeIdentity} from "./identity-native.ts";
import {nativeSession} from "../../../packages/platform-contract/native-identity.ts";
import {readCmsOverview} from "./cms-overview.ts";
import {registerKnowledgePrivate} from "./knowledge.ts";
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {allows,isToken,isLoginInput,isRevokeInput,isGrant,type Identity,type Grant,type Level} from "../../../packages/platform-contract/identity.ts";
import {digest,newToken,sameSecret,passwordHash,verifyPassword,decryptTotp,verifyTotpStep} from "./identity-crypto.ts";
import {registerHomeWorkflow} from "./home-workflow.ts";
import {registerContentWorkflow} from "./content-workflow.ts";
import {registerMember} from "./member.ts";
import {registerNotifications} from "./notifications.ts";
import {registerNotificationsRealtime} from "./notifications-realtime.ts";
import {registerNotificationPreferences} from "./notification-preferences.ts";
import {registerCommunication,registerNativeCommunication} from "./communication.ts";
import {registerSocial} from "./social.ts";
import {registerModeration} from "./moderation.ts";
import {registerSearchGovernance} from "./search-governance.ts";
import {registerSupport} from "./support.ts";
import {registerIdentityRegistration,deriveRegistrationOtpKey} from "./identity-register.ts";
import {registerIdentityRecovery,consumeRecoveryCode,deriveRecoveryKey} from "./identity-recovery.ts";
import {registerIdentityPasskey} from "./identity-passkey.ts";
import {registerIdentityAdmin} from "./identity-admin.ts";
import {registerHeritageBadgeAdmin} from "./heritage-index.ts";
const readSecret=async(path:string|undefined)=>{if(!path)throw Error("secret file required");return (await readFile(path,"utf8")).trim();};
type DB=Pick<pg.Pool,"query">;
type Actor={identity:Identity;sessionId:string};
export async function installIdentity(app:FastifyInstance,publicPool:pg.Pool){
 if(process.env.IDENTITY_VALIDATION_GENERATION!==GENERATION)throw Error("identity runtime not approved for this generation");
 const [password,bffKey,totpKeyHex]=await Promise.all([readSecret(process.env.IDENTITY_DB_PASSWORD_FILE),readSecret(process.env.IDENTITY_BFF_KEY_FILE),readSecret(process.env.IDENTITY_TOTP_KEY_FILE)]);
 if(!/^[a-f0-9]{64}$/.test(bffKey)||!/^[a-f0-9]{64}$/.test(totpKeyHex))throw Error("invalid identity key");
 const totpKey=Buffer.from(totpKeyHex,"hex");
 const recoveryKey=deriveRecoveryKey(totpKey);
 const pool=new pg.Pool({host:process.env.DB_HOST??"status-db",port:5432,database:"pinu_status",user:"pinu_identity_runtime",password,max:5,connectionTimeoutMillis:2500,statement_timeout:3500});
 pool.on("error",()=>console.error("idle identity database connection closed"));
 const dummy=await passwordHash(newToken()+newToken());
 await pool.query("SELECT 1");app.addHook("onClose",async()=>{await pool.end();});
 async function grants(db:DB,id:string):Promise<Grant[]>{const r=await db.query("SELECT role,scope FROM identity.grants WHERE account_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) ORDER BY role,scope",[id]);return r.rows.filter(isGrant);}
 async function actor(req:FastifyRequest,touch=true):Promise<Actor|null>{
  const h=req.headers.authorization;if(typeof h!=="string"||!h.startsWith("Bearer "))return null;
  const t=h.slice(7);if(!isToken(t))return null;
  const r=await pool.query("SELECT s.id AS session_id,s.account_id,s.level,s.expires_at,a.display_name FROM identity.sessions s JOIN identity.accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_seen_at>clock_timestamp()-interval '30 minutes' AND a.active AND a.validation_only",[digest(t)]);
  const x=r.rows[0];if(!x)return null;
  const g=await grants(pool,x.account_id);
  if(!allows(g,x.level,"member.read","self"))return null;
  if(touch)await pool.query("UPDATE identity.sessions SET last_seen_at=clock_timestamp() WHERE id=$1 AND revoked_at IS NULL AND last_seen_at<clock_timestamp()-interval '60 seconds'",[x.session_id]);
  return {sessionId:x.session_id,identity:{id:x.account_id,displayName:x.display_name,level:x.level,grants:g,expiresAt:x.expires_at.toISOString(),validationOnly:true}};
 }
 const fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>r.code(status).send({code,requestId:q.id});
 async function audit(db:DB,event:string,req:FastifyRequest,account:string|null,session:string|null){await db.query("INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES($1,$2,$3,$4)",[event,account,session,req.id]);}
 async function bucket(key:string,width:number,limit:number){
  const now=Math.floor(Date.now()/1000/width);
  const r=await pool.query("INSERT INTO identity.attempt_buckets(bucket_key,bucket,count) VALUES($1,$2,1) ON CONFLICT(bucket_key,bucket) DO UPDATE SET count=LEAST(identity.attempt_buckets.count+1,$3::integer+1) RETURNING count",[key,now,limit]);
  return Number(r.rows[0].count)<=limit;
 }
 let inFlight=0;
 async function login(q:FastifyRequest,r:FastifyReply,native=false){
   if(!isLoginInput(q.body))return fail(q,r,400,"INVALID_INPUT");
   const b=q.body,identifier=b.identifier.toLowerCase();
   if("recoveryCode" in b){
    if(native)return fail(q,r,400,"INVALID_INPUT");
    if(inFlight>=3)return r.header("retry-after","10").code(429).send({code:"TRY_LATER",requestId:q.id});
    inFlight++;
    try{
     if(!(await bucket("global",60,45))||!(await bucket("account:"+digest(identifier),600,8)))return r.header("retry-after","600").code(429).send({code:"TRY_LATER",requestId:q.id});
     const c=await pool.connect();
     try{
      await c.query("BEGIN");
      const x=(await c.query("SELECT id,display_name,active,validation_only FROM identity.accounts WHERE identifier=$1 FOR UPDATE",[identifier])).rows[0];
      const g=x?.active&&x.validation_only?await grants(c,x.id):[];
      if(!x||!x.active||!x.validation_only||g.some(y=>y.role!=="member")||!(await consumeRecoveryCode(c,x.id,b.recoveryCode,recoveryKey))){
       await audit(c,"recovery_denied",q,x?.id??null,null);
       await c.query("COMMIT");
       return fail(q,r,401,"INVALID_CREDENTIALS");
      }
      const token=newToken();
      const s=(await c.query("INSERT INTO identity.sessions(account_id,token_hash,level) VALUES($1,$2,'password') RETURNING id,expires_at",[x.id,digest(token)])).rows[0];
      await audit(c,"recovery_used",q,x.id,s.id);
      await c.query("COMMIT");
      const identity:Identity={id:x.id,displayName:x.display_name,level:"password",grants:g,expiresAt:s.expires_at.toISOString(),validationOnly:true};
      return native?{...nativeSession(identity,s.id),token}:{identity,token};
     }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
    }finally{inFlight--;}
   }
   if(inFlight>=3)return r.header("retry-after","10").code(429).send({code:"TRY_LATER",requestId:q.id});
   inFlight++;
   try{
    if(!(await bucket("global",60,45))||!(await bucket("account:"+digest(identifier),600,8)))return r.header("retry-after","600").code(429).send({code:"TRY_LATER",requestId:q.id});
    const c=await pool.connect();
    try{
     await c.query("BEGIN");
     const x=(await c.query("SELECT id,display_name,password_hash,totp_cipher,last_totp_step,active,validation_only FROM identity.accounts WHERE identifier=$1 FOR UPDATE",[identifier])).rows[0];
     const valid=await verifyPassword(b.password,x?.password_hash??dummy);
     const g=x?.active&&x.validation_only?await grants(c,x.id):[];
     let level:Level="password",ok=!!x&&valid&&x.active&&x.validation_only&&allows(g,"password","member.read","self");
     if(ok&&x.totp_cipher){
      const step=b.otp?verifyTotpStep(decryptTotp(x.totp_cipher,totpKey),b.otp,Number(x.last_totp_step)):null;
      if(step===null)ok=false;else{level="totp";await c.query("UPDATE identity.accounts SET last_totp_step=$1 WHERE id=$2",[step,x.id]);}
     }
     if(ok&&g.some(y=>y.role!=="member")&&level!=="totp")ok=false;
     if(!ok){await audit(c,"login_denied",q,x?.id??null,null);await c.query("COMMIT");return fail(q,r,401,"INVALID_CREDENTIALS");}
     const token=newToken();
     const s=(await c.query("INSERT INTO identity.sessions(account_id,token_hash,level) VALUES($1,$2,$3) RETURNING id,expires_at",[x.id,digest(token),level])).rows[0];
     await audit(c,"login_success",q,x.id,s.id);await c.query("COMMIT");
     const identity:Identity={id:x.id,displayName:x.display_name,level,grants:g,expiresAt:s.expires_at.toISOString(),validationOnly:true};
     return native?{...nativeSession(identity,s.id),token}:{identity,token};
    }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
   }finally{inFlight--;}
 }
 async function logout(q:FastifyRequest,r:FastifyReply){
   const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const c=await pool.connect();try{await c.query("BEGIN");await c.query("UPDATE identity.sessions SET revoked_at=clock_timestamp() WHERE id=$1 AND account_id=$2 AND revoked_at IS NULL",[x.sessionId,x.identity.id]);await audit(c,"logout",q,x.identity.id,x.sessionId);await c.query("COMMIT");return {ok:true};}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 }
 await app.register(async a=>{
  a.addHook("onRequest",async(q,r)=>{r.header("cache-control","private, no-store");const key=q.headers["x-pinu-bff-key"];if(typeof key!=="string"||!sameSecret(key,bffKey))return fail(q,r,403,"FORBIDDEN");});
  registerHomeWorkflow(a,pool,actor,fail);
  registerContentWorkflow(a,pool,actor,fail);
  registerKnowledgePrivate(a,pool,actor,fail);
  registerMember(a,pool,actor,fail);
  registerNotifications(a,pool,actor,fail);
  registerNotificationsRealtime(a,pool,actor,fail);
  registerNotificationPreferences(a,pool,actor,fail);
  registerCommunication(a,pool,actor,fail);
  registerSocial(a,pool,actor,fail);
  registerModeration(a,pool,actor,fail);
  registerSupport(a,pool,actor,fail);
  registerSearchGovernance(a,pool,actor,fail);
  a.post("/login",(q,r)=>login(q,r));
  a.get("/me",async(q,r)=>{const x=await actor(q);return x?x.identity:fail(q,r,401,"AUTH_REQUIRED");});
  a.get("/sessions",async(q,r)=>{
   const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const list=await pool.query("SELECT id,created_at,last_seen_at,expires_at,level,device_label AS \"deviceLabel\" FROM identity.sessions WHERE account_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes' ORDER BY (id=$2) DESC,created_at DESC LIMIT 20",[x.identity.id,x.sessionId]);
   return list.rows.map(v=>({id:v.id,current:v.id===x.sessionId,createdAt:v.created_at.toISOString(),lastSeenAt:v.last_seen_at.toISOString(),expiresAt:v.expires_at.toISOString(),level:v.level,deviceLabel:v.deviceLabel??null}));
  });
  a.post("/logout",logout);
  a.post("/sessions/revoke",async(q,r)=>{
   if(!isRevokeInput(q.body))return fail(q,r,400,"INVALID_INPUT");
   const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   if(q.body.sessionId===x.sessionId)return fail(q,r,409,"USE_LOGOUT");
   const c=await pool.connect();try{await c.query("BEGIN");const result=await c.query("UPDATE identity.sessions SET revoked_at=clock_timestamp() WHERE id=$1 AND account_id=$2 AND revoked_at IS NULL RETURNING id",[q.body.sessionId,x.identity.id]);if(result.rowCount!==1){await c.query("ROLLBACK");return fail(q,r,404,"NOT_FOUND");}await audit(c,"session_revoked",q,x.identity.id,q.body.sessionId);await c.query("COMMIT");return {ok:true};}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
  });
  registerIdentityRegistration(a,pool,bucket,audit,deriveRegistrationOtpKey(totpKey));
  registerIdentityRecovery(a,pool,actor,bucket,audit,recoveryKey);
  registerIdentityPasskey(a,pool,actor,audit);
  registerIdentityAdmin(a,pool,actor,fail,audit);
  registerHeritageBadgeAdmin(a,pool,actor,audit);
  a.get("/cms/:space",async(q,r)=>{
   const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const {space}=q.params as {space:string};
   if(space!=="collaboration"&&space!=="system")return fail(q,r,404,"NOT_FOUND");
   const permitted=space==="collaboration"?["home","news","events","knowledge","social","support"].some(scope=>allows(x.identity.grants,x.identity.level,"cms.collaboration.read",scope)):allows(x.identity.grants,x.identity.level,"cms.system.read","system");
   if(!permitted)return fail(q,r,403,"FORBIDDEN");
   return readCmsOverview(publicPool,space,x.identity);
  });
 },{prefix:"/api/v1/identity"});
 await app.register(async native=>{registerNativeCommunication(native,pool,actor,fail);},{prefix:"/api/v1/native"});
 if(process.env.IDENTITY_NATIVE_LOGIN_GENERATION===GENERATION){
  await app.register(async native=>{registerNativeIdentity(native,{actor,login,logout,fail});},{prefix:"/api/v1/native/identity"});
 }
}
