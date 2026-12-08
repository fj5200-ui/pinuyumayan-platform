// 正式會員註冊與 Email OTP 端點（eng-14-02）。公開路徑（BFF 鍵後），反帳號列舉：所有失敗面回應一致。
// 網路投遞一律在交易外執行，避免長時間持有鎖；投遞結果於獨立短交易記錄。
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {randomBytes,createHmac} from "node:crypto";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isRegisterInput,isOtpResendInput,isOtpVerifyInput,isRegisterStarted,isRegisterVerified} from "../../../packages/platform-contract/identity.ts";
import {digest,passwordHash,sameSecret} from "./identity-crypto.ts";
import {deliverMail} from "./mail-delivery.ts";
type DB=Pick<pg.Pool,"query">;
type Bucket=(key:string,width:number,limit:number)=>Promise<boolean>;
type Audit=(db:DB,event:string,req:FastifyRequest,account:string|null,session:string|null)=>Promise<void>;
const fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>r.code(status).send({code,requestId:q.id});
const OTP_TTL=600,RESEND_COOLDOWN=60,MAX_RESENDS=5,MAX_ATTEMPTS=5;
const started=()=>{const v={schemaVersion:"1.0.0" as const,generation:GENERATION,resendAfter:RESEND_COOLDOWN};if(!isRegisterStarted(v))throw Error("register contract mismatch");return v;};
const verified=()=>{const v={schemaVersion:"1.0.0" as const,generation:GENERATION,verified:true as const};if(!isRegisterVerified(v))throw Error("register verified contract mismatch");return v;};
const otpCode=()=>{let v=0;do{v=randomBytes(4).readUInt32BE(0);}while(v>=4294000000);return String(v%1000000).padStart(6,"0");};
// Separate the OTP verifier key from the existing identity encryption context.
export function deriveRegistrationOtpKey(root:Buffer){if(root.length!==32)throw Error("invalid OTP key");return createHmac("sha256",root).update("pinu-registration-otp-key-v1").digest();}
export function registrationOtpHash(key:Buffer,identifier:string,code:string){if(key.length!==32)throw Error("invalid OTP key");return createHmac("sha256",key).update("pinu-register-otp-v1\0").update(identifier).update("\0").update(code).digest("hex");}
async function sendOtp(pool:pg.Pool,identifier:string,code:string,requestId:string):Promise<boolean>{
 const result=await deliverMail(pool,{purpose:"register-otp",recipient:identifier,requestId,subject:"Pinuyumayan 平台會員註冊驗證碼",text:`您的會員註冊驗證碼為 ${code}，10 分鐘內有效。若非您本人操作請忽略本信。`});
 return result.status==="accepted";
}
export function registerIdentityRegistration(app:FastifyInstance,pool:pg.Pool,bucket:Bucket,audit:Audit,otpKey:Buffer){
 const otpHash=(code:string,identifier:string)=>registrationOtpHash(otpKey,identifier,code);
 app.post("/register",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isRegisterInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  const b=q.body;
  if(!(await bucket("register-ip:"+digest(q.ip),3600,10))||!(await bucket("register-id:"+digest(b.identifier),3600,5)))return r.header("retry-after","600").code(429).send({code:"TRY_LATER",requestId:q.id});
  const password=await passwordHash(b.password);
  const code=otpCode(),hash=otpHash(code,b.identifier),expires=new Date(Date.now()+OTP_TTL*1000);
  const c=await pool.connect();
  let pendingId:string|null=null,blocked=false;
  try{
   await c.query("BEGIN");
   const existing=await c.query("SELECT id FROM identity.accounts WHERE identifier=$1",[b.identifier]);
   if(existing.rowCount===1){
    await audit(c,"register_conflict",q,existing.rows[0].id,null);
    blocked=true;
   }else{
    const conflicting=await c.query("SELECT id FROM identity.pending_registrations WHERE identifier=$1 AND completed_at IS NOT NULL AND revoked_at IS NULL",[b.identifier]);
    if(conflicting.rowCount===1){await audit(c,"register_conflict",q,null,null);blocked=true;}
   }
   if(!blocked){
    const upserted=await c.query(`INSERT INTO identity.pending_registrations(identifier,display_name,password_hash,otp_hash,otp_expires_at,request_id)
     VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(identifier) DO UPDATE SET display_name=EXCLUDED.display_name,password_hash=EXCLUDED.password_hash,otp_hash=EXCLUDED.otp_hash,otp_expires_at=EXCLUDED.otp_expires_at,request_id=EXCLUDED.request_id,otp_attempts=0,resend_count=0,last_resend_at=clock_timestamp(),revoked_at=NULL,completed_at=NULL,completed_account=NULL
     WHERE identity.pending_registrations.completed_at IS NULL OR identity.pending_registrations.revoked_at IS NOT NULL
     RETURNING id`,[b.identifier,b.displayName,password,hash,expires,q.id]);
    if(upserted.rowCount!==1){await audit(c,"register_conflict",q,null,null);blocked=true;}
    else{pendingId=upserted.rows[0].id;await audit(c,"register_started",q,null,null);}
   }
   await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK");c.release();return fail(q,r,503,"REGISTER_UNAVAILABLE");}
  c.release();
  if(blocked)return started();
  const delivered=await sendOtp(pool,b.identifier,code,q.id);
  const c2=await pool.connect();
  try{
   await c2.query("BEGIN");
   await audit(c2,delivered?"otp_issued":"mail_delivery_failed",q,null,null);
   await c2.query("COMMIT");
  }catch(e){await c2.query("ROLLBACK");}finally{c2.release();}
  return started();
 });
 app.post("/register/resend",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isOtpResendInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  const identifier=q.body.identifier;
  if(!(await bucket("register-id:"+digest(identifier),600,10)))return r.header("retry-after","600").code(429).send({code:"TRY_LATER",requestId:q.id});
  const c=await pool.connect();
  let pendingId:string|null=null,locked=false,generic=false;let resendCode:string|null=null;
  try{
   await c.query("BEGIN");
   const p=(await c.query("SELECT id,resend_count,last_resend_at,otp_attempts FROM identity.pending_registrations WHERE identifier=$1 AND completed_at IS NULL AND revoked_at IS NULL FOR UPDATE",[identifier])).rows[0];
   if(!p){await audit(c,"register_conflict",q,null,null);generic=true;}
   else if(p.otp_attempts>=MAX_ATTEMPTS||p.resend_count>=MAX_RESENDS){await audit(c,"otp_locked",q,null,null);locked=true;}
   else{
    const since=Date.now()-new Date(p.last_resend_at).getTime();
    if(since<RESEND_COOLDOWN*1000){await c.query("COMMIT");c.release();return r.header("retry-after",String(Math.ceil((RESEND_COOLDOWN*1000-since)/1000))).code(429).send({code:"TRY_LATER",requestId:q.id});}
    const code=otpCode(),expires=new Date(Date.now()+OTP_TTL*1000);
    await c.query("UPDATE identity.pending_registrations SET otp_hash=$1,otp_expires_at=$2,resend_count=resend_count+1,last_resend_at=clock_timestamp(),request_id=$3 WHERE id=$4",[otpHash(code,identifier),expires,q.id,p.id]);
    pendingId=p.id;resendCode=code;
   }
   await c.query("COMMIT");
  }catch(e){await c.query("ROLLBACK");c.release();return fail(q,r,503,"REGISTER_UNAVAILABLE");}
  c.release();
  if(locked)return fail(q,r,429,"OTP_LOCKED");
  if(generic)return started();
  const delivered=await sendOtp(pool,identifier,resendCode as string,q.id);
  const c2=await pool.connect();
  try{
   await c2.query("BEGIN");
   await audit(c2,delivered?"otp_issued":"mail_delivery_failed",q,null,null);
   await c2.query("COMMIT");
  }catch(e){await c2.query("ROLLBACK");}finally{c2.release();}
  return started();
 });
 app.post("/register/verify",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isOtpVerifyInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  const {identifier,code}=q.body;
  if(!(await bucket("register-verify:"+digest(identifier),600,20)))return r.header("retry-after","600").code(429).send({code:"TRY_LATER",requestId:q.id});
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const p=(await c.query("SELECT id,password_hash,display_name,otp_hash,otp_expires_at,otp_attempts FROM identity.pending_registrations WHERE identifier=$1 AND completed_at IS NULL AND revoked_at IS NULL FOR UPDATE",[identifier])).rows[0];
   const deny=async()=>{await audit(c,"register_denied",q,null,null);await c.query("COMMIT");c.release();return fail(q,r,400,"INVALID_OTP");};
   if(!p)return deny();
   if(p.otp_attempts>=MAX_ATTEMPTS){await audit(c,"otp_locked",q,null,null);await c.query("COMMIT");c.release();return fail(q,r,429,"OTP_LOCKED");}
   if(new Date(p.otp_expires_at).getTime()<Date.now()){await c.query("DELETE FROM identity.pending_registrations WHERE id=$1",[p.id]);return deny();}
   if(!sameSecret(otpHash(code,identifier),p.otp_hash)){
    await c.query("UPDATE identity.pending_registrations SET otp_attempts=otp_attempts+1 WHERE id=$1",[p.id]);
    return deny();
   }
   const acc=(await c.query("SELECT identity.complete_registration($1,$2) AS id",[p.id,otpHash(code,identifier)])).rows[0];
   await audit(c,"otp_verified",q,acc.id,null);
   await audit(c,"register_verified",q,acc.id,null);
   await c.query("COMMIT");
   c.release();
   return verified();
  }catch(e){
   await c.query("ROLLBACK");c.release();
   if((e as {code?:string}).code==="23505")return fail(q,r,409,"REGISTER_CONFLICT");
   return fail(q,r,503,"REGISTER_UNAVAILABLE");
  }
 });
}
