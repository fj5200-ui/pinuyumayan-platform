// 復原碼、敏感重新驗證、裝置標記端點（eng-14-03）。復原碼僅回明文一次；重驗權杖一次性消費（回明文、存雜湊）。
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {randomBytes} from "node:crypto";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isToken,isStepUpInput,isStepUpReceipt,isRecoveryStatus,isRecoveryCodesReceipt,isSessionLabelInput,isRecoveryCodeFormat,normalizeRecoveryCode,type Identity} from "../../../packages/platform-contract/identity.ts";
import {digest,verifyPassword,newToken} from "./identity-crypto.ts";
type DB=Pick<pg.Pool,"query">;
type Bucket=(key:string,width:number,limit:number)=>Promise<boolean>;
type Audit=(db:DB,event:string,req:FastifyRequest,account:string|null,session:string|null)=>Promise<void>;
type Actor={identity:Identity;sessionId:string};
const fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>r.code(status).send({code,requestId:q.id});
const STEP_UP_TTL=300,RECOVERY_COUNT=10;
const codeAlphabet="23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function newRecoveryCode(){const b=randomBytes(8);let s="";for(let i=0;i<8;i++)s+=codeAlphabet[b[i]%codeAlphabet.length];return s.slice(0,4)+"-"+s.slice(4);}
const recoveryHash=(code:string,account:string)=>digest("recovery-v1|"+account+"|"+normalizeRecoveryCode(code));
export function registerIdentityRecovery(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,bucket:Bucket,audit:Audit){
 app.post("/auth/step-up",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isStepUpInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
  if(!(await bucket("step-up:"+digest(x.identity.id),600,8)))return r.header("retry-after","600").code(429).send({code:"TRY_LATER",requestId:q.id});
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const a=(await c.query("SELECT password_hash FROM identity.accounts WHERE id=$1 AND active FOR UPDATE",[x.identity.id])).rows[0];
   if(!a||!(await verifyPassword(q.body.password,a.password_hash))){
    await audit(c,"step_up_failed",q,x.identity.id,x.sessionId);
    await c.query("COMMIT");
    return fail(q,r,401,"INVALID_CREDENTIALS");
   }
   const plain=newToken(),hash=digest(plain),expires=new Date(Date.now()+STEP_UP_TTL*1000);
   await c.query("INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at) VALUES($1,$2,$3,$4,$5)",[hash,x.sessionId,x.identity.id,q.body.purpose,expires]);
   await audit(c,"step_up_issued",q,x.identity.id,x.sessionId);
   await c.query("COMMIT");
   const v={schemaVersion:"1.0.0" as const,generation:GENERATION,token:plain,expiresIn:STEP_UP_TTL};
   if(!isStepUpReceipt(v)||!isToken(v.token))throw Error("step up contract mismatch");
   return v;
  }catch(e){await c.query("ROLLBACK");return fail(q,r,503,"STEP_UP_UNAVAILABLE");}finally{c.release();}
 });
 app.get("/account/recovery/status",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
  const row=(await pool.query("SELECT count(*)::int AS remaining,max(created_at) AS generated_at FROM identity.recovery_codes WHERE account_id=$1 AND used_at IS NULL",[x.identity.id])).rows[0];
  const v={schemaVersion:"1.0.0" as const,generation:GENERATION,remaining:row.remaining,generatedAt:row.generated_at?new Date(row.generated_at).toISOString():null};
  if(!isRecoveryStatus(v))throw Error("recovery status contract mismatch");
  return v;
 });
 app.post("/account/recovery/generate",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
  const b=q.body as {stepUpToken?:unknown};
  if(typeof b?.stepUpToken!=="string"||!isToken(b.stepUpToken))return fail(q,r,400,"STEP_UP_REQUIRED");
  const consumed=await pool.query("UPDATE identity.step_ups SET consumed_at=clock_timestamp() WHERE token_hash=$1 AND account_id=$2 AND session_id=$3 AND purpose='recovery-view' AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING id",[digest(b.stepUpToken),x.identity.id,x.sessionId]);
  if(consumed.rowCount!==1)return fail(q,r,403,"STEP_UP_INVALID");
  const c=await pool.connect();
  try{
   await c.query("BEGIN");
   const previous=await c.query("SELECT count(*)::int AS n FROM identity.recovery_codes WHERE account_id=$1 AND used_at IS NULL",[x.identity.id]);
   const codes=Array.from({length:RECOVERY_COUNT},newRecoveryCode);
   await c.query("UPDATE identity.recovery_codes SET used_at=clock_timestamp() WHERE account_id=$1 AND used_at IS NULL",[x.identity.id]);
   for(const code of codes)await c.query("INSERT INTO identity.recovery_codes(account_id,code_hash) VALUES($1,$2)",[x.identity.id,recoveryHash(code,x.identity.id)]);
   await audit(c,previous.rows[0].n>0?"recovery_replaced":"recovery_generated",q,x.identity.id,x.sessionId);
   await c.query("COMMIT");
   const v={schemaVersion:"1.0.0" as const,generation:GENERATION,codes};
   if(!isRecoveryCodesReceipt(v))throw Error("recovery codes contract mismatch");
   return v;
  }catch(e){await c.query("ROLLBACK");return fail(q,r,503,"RECOVERY_UNAVAILABLE");}finally{c.release();}
 });
 app.post("/sessions/label",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isSessionLabelInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
  const res=await pool.query("UPDATE identity.sessions SET device_label=$1 WHERE id=$2 AND account_id=$3 AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING id",[q.body.label,q.body.sessionId,x.identity.id]);
  if(res.rowCount!==1)return fail(q,r,404,"NOT_FOUND");
  await audit(pool,"device_labeled",q,x.identity.id,q.body.sessionId);
  return {ok:true,sessionId:q.body.sessionId,label:q.body.label};
 });
}
export async function consumeRecoveryCode(db:pg.Pool|pg.PoolClient,account:string,rawCode:string):Promise<boolean>{
 const hash=recoveryHash(rawCode,account);
 const res=await db.query("UPDATE identity.recovery_codes SET used_at=clock_timestamp() WHERE account_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",[account,hash]);
 return res.rowCount===1;
}
export {isRecoveryCodeFormat};
