// Passkey（WebAuthn）註冊/登入與裝置核准端點（eng-14-03 收尾）。
// 挑戰一次性消費；憑證計數器回放防護；登入完成採單一交易原子路徑（挑戰消費＋計數器樂觀鎖＋Session 建立同存同亡）；
// 裝置決策須用途為 device-approve 的有效重驗權杖。
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from "@simplewebauthn/server";
import type {RegistrationResponseJSON,AuthenticationResponseJSON,AuthenticatorTransportFuture} from "@simplewebauthn/server";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isPasskeyLoginInput,isPasskeyOptionsReceipt,isPasskeyRegisteredReceipt,isPasskeyLoginReceipt,isDeviceListReceipt,isDeviceDecisionReceipt,isDeviceLabelInput,isDeviceActionInput,type Identity} from "../../../packages/platform-contract/identity.ts";
import {digest,newToken} from "./identity-crypto.ts";
type DB=Pick<pg.Pool,"query">;
type Audit=(db:DB,event:string,req:FastifyRequest,account:string|null,session:string|null)=>Promise<void>;
type Actor={identity:Identity;sessionId:string};
const fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>r.code(status).send({code,requestId:q.id});
const RP_ID=process.env.PASSKEY_RP_ID??"pinuyumayan.tw";
const ORIGIN=process.env.PASSKEY_ORIGIN??"https://pinuyumayan.tw";
const OPTIONS_WINDOW_LIMIT=20;
const b64=(b:Uint8Array)=>Buffer.from(b).toString("base64");
const unb64=(s:string)=>new Uint8Array(Buffer.from(s,"base64"));
function parseClientData(encoded:string):{challenge:string}|null{
 if(typeof encoded!=="string"||encoded.length>32768||!/^[A-Za-z0-9_-]+$/.test(encoded))return null;
 try{
  const value:unknown=JSON.parse(Buffer.from(encoded,"base64url").toString("utf8"));
  if(!value||typeof value!=="object"||!("challenge" in value)||typeof value.challenge!=="string"||!/^[A-Za-z0-9_-]{32,256}$/.test(value.challenge))return null;
  return {challenge:value.challenge};
 }catch{return null;}
}


async function optionsWindow(db:DB,account:string):Promise<boolean>{
 const r=await db.query("SELECT count(*)::int AS n FROM identity.passkey_challenges WHERE account_id=$1 AND created_at>clock_timestamp()-interval '10 minutes'",[account]);
 return r.rows[0].n<OPTIONS_WINDOW_LIMIT;
}
async function issueChallenge(db:DB,account:string,kind:"register"|"login",challenge:string):Promise<string>{
 if(!/^[A-Za-z0-9_-]{32,256}$/.test(challenge))throw Error("invalid generated challenge");
 await db.query("INSERT INTO identity.passkey_challenges(challenge,account_id,kind) VALUES($1,$2,$3)",[challenge,account,kind]);
 return challenge;
}
async function takeChallenge(db:DB,challenge:string,account:string|null,kind:"register"|"login"):Promise<string|null>{
 const q=account===null
  ?"DELETE FROM identity.passkey_challenges WHERE challenge=$1 AND kind=$2 AND expires_at>clock_timestamp() RETURNING account_id"
  :"DELETE FROM identity.passkey_challenges WHERE challenge=$1 AND kind=$2 AND account_id=$3 AND expires_at>clock_timestamp() RETURNING account_id";
 const args=account===null?[challenge,kind]:[challenge,kind,account];
 const r=await db.query(q,args);
 return r.rowCount===1?(r.rows[0].account_id as string):null;
}

export type PasskeyLoginCompletion={ok:true;sessionId:string;expiresAt:string}|{ok:false;reason:"counter-not-advancing"|"challenge-missing-or-expired"|"counter-race"};
// 登入完成唯一原子路徑：單一交易內同時完成挑戰消費、計數器樂觀鎖更新與 Session 建立；
// 任一步失敗即整體回滾——單一斷言至多產生一個 Session，併發重放與複製憑證皆被拒絕。
// 計數器單調性（新值大於舊值；雙零為允許的例外）在交易前先行檢查。
export async function completePasskeyLogin(pool:pg.Pool,p:{accountId:string;credentialRowId:string;prevCounter:number;newCounter:number;challenge:string;token:string}):Promise<PasskeyLoginCompletion>{
 if(!(p.prevCounter===0&&p.newCounter===0)&&p.newCounter<=p.prevCounter)return {ok:false,reason:"counter-not-advancing"};
 const c=await pool.connect();
 try{
  await c.query("BEGIN");
  const took=await c.query("DELETE FROM identity.passkey_challenges WHERE challenge=$1 AND kind='login' AND account_id=$2 AND expires_at>clock_timestamp() RETURNING account_id",[p.challenge,p.accountId]);
  if(took.rowCount!==1){await c.query("ROLLBACK");return {ok:false,reason:"challenge-missing-or-expired"};}
  const upd=await c.query("UPDATE identity.passkey_credentials SET sign_count=$2,last_used_at=clock_timestamp() WHERE id=$1 AND account_id=$3 AND sign_count=$4 RETURNING id",[p.credentialRowId,p.newCounter,p.accountId,p.prevCounter]);
  if(upd.rowCount!==1){await c.query("ROLLBACK");return {ok:false,reason:"counter-race"};}
  const s=await c.query("INSERT INTO identity.sessions(account_id,token_hash,level) VALUES($1,$2,'passkey') RETURNING id,expires_at::text",[p.accountId,digest(p.token)]);
  await c.query("COMMIT");
  return {ok:true,sessionId:s.rows[0].id as string,expiresAt:s.rows[0].expiresAt as string};
 }catch(e){try{await c.query("ROLLBACK");}catch{}throw e;}finally{c.release();}
}

export async function registerIdentityPasskey(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,audit:Audit){
 app.post("/register/passkey/options",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  if(!(await optionsWindow(pool,x.identity.id)))return fail(q,r,429,"challenge-window-exceeded");
  const creds=(await pool.query("SELECT credential_id,transports FROM identity.passkey_credentials WHERE account_id=$1",[x.identity.id])).rows;
  const options=await generateRegistrationOptions({
   rpName:"pinuyumayan",rpID:RP_ID,userName:x.identity.id,userID:unb64(Buffer.from(x.identity.id).toString("base64")),
   attestationType:"none",
   excludeCredentials:creds.map(c=>({id:c.credential_id as string,transports:(c.transports as unknown as AuthenticatorTransportFuture[]|null)??undefined})),
   authenticatorSelection:{residentKey:"preferred",userVerification:"required"}});
  await issueChallenge(pool,x.identity.id,"register",options.challenge);
  const receipt={schemaVersion:"1.0.0",generation:GENERATION,purpose:"register" as const,challenge:options.challenge,rpId:RP_ID,timeout:options.timeout??60000};
  if(!isPasskeyOptionsReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
  return r.send(receipt);
 });
 app.post("/register/passkey",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  const body=q.body as {credential?:RegistrationResponseJSON;deviceLabel?:string|null};
  const c=body?.credential;
  if(!c||typeof c!=="object"||typeof c.id!=="string"||!c.response||typeof c.response.clientDataJSON!=="string"||typeof c.response.attestationObject!=="string")return fail(q,r,400,"invalid-credential");
  if(body.deviceLabel!=null&&(typeof body.deviceLabel!=="string"||body.deviceLabel.length<1||body.deviceLabel.length>120))return fail(q,r,400,"invalid-device-label");
  const clientData=parseClientData(c.response.clientDataJSON);
  if(!clientData)return fail(q,r,400,"invalid-client-data");
  if(typeof clientData.challenge!=="string")return fail(q,r,400,"invalid-client-data");
  const account=await takeChallenge(pool,clientData.challenge,x.identity.id,"register");
  if(account!==x.identity.id){await audit(pool,"passkey_login_denied",q,x.identity.id,x.sessionId);return fail(q,r,400,"challenge-consumed-or-missing");}
  try{
   const v=await verifyRegistrationResponse({response:c,expectedChallenge:clientData.challenge,expectedOrigin:ORIGIN,expectedRPID:RP_ID,requireUserVerification:true});
   if(!v.verified||!v.registrationInfo){await audit(pool,"passkey_login_denied",q,x.identity.id,x.sessionId);return fail(q,r,400,"verification-failed");}
   const cred=v.registrationInfo.credential;
   const stored=await pool.query(
    "INSERT INTO identity.passkey_credentials(account_id,credential_id,public_key,transports,sign_count,device_label,backup_eligible,backup_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    [x.identity.id,cred.id,b64(cred.publicKey),(cred.transports as string[]|undefined)??[],cred.counter,body.deviceLabel??null,
     (v.registrationInfo as {credential:{id:string;publicKey:Uint8Array;counter:number;transports?:string[];backupEligible?:boolean;backupState?:boolean}}).credential.backupEligible===true,
     (v.registrationInfo as {credential:{id:string;publicKey:Uint8Array;counter:number;transports?:string[];backupEligible?:boolean;backupState?:boolean}}).credential.backupState===true]);
   if(stored.rowCount!==1)return fail(q,r,500,"credential-store-failed");
   await audit(pool,"passkey_registered",q,x.identity.id,x.sessionId);
   const receipt={schemaVersion:"1.0.0",generation:GENERATION,status:"registered" as const,credentialId:cred.id,deviceLabel:body.deviceLabel??null};
   if(!isPasskeyRegisteredReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
   return r.send(receipt);
  }catch{await audit(pool,"passkey_login_denied",q,x.identity.id,x.sessionId);return fail(q,r,400,"verification-failed");}
 });
 app.post("/login/passkey/options",async(q,r)=>{
  const body=q.body as {identifier?:string};
  if(!body?.identifier||typeof body.identifier!=="string")return fail(q,r,400,"invalid-identifier");
  const acc=(await pool.query("SELECT id FROM identity.accounts WHERE identifier=$1 AND active",[body.identifier.toLowerCase()])).rows[0];
  if(!acc)return fail(q,r,401,"passkey-login-denied");
  if(!(await optionsWindow(pool,acc.id)))return fail(q,r,429,"challenge-window-exceeded");
  const creds=(await pool.query("SELECT credential_id,transports FROM identity.passkey_credentials WHERE account_id=$1",[acc.id])).rows;
  if(creds.length===0)return fail(q,r,401,"passkey-login-denied");
  const options=await generateAuthenticationOptions({rpID:RP_ID,userVerification:"required",timeout:60000,
   allowCredentials:creds.map(c=>({id:c.credential_id as string,transports:(c.transports as unknown as AuthenticatorTransportFuture[]|null)??undefined}))});
  await issueChallenge(pool,acc.id,"login",options.challenge);
  const receipt={schemaVersion:"1.0.0",generation:GENERATION,purpose:"login" as const,challenge:options.challenge,rpId:RP_ID,timeout:options.timeout??60000};
  if(!isPasskeyOptionsReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
  return r.send(receipt);
 });
 app.post("/login/passkey",async(q,r)=>{
  if(!isPasskeyLoginInput(q.body))return fail(q,r,400,"invalid-input");
  const body=q.body as unknown as {identifier:string;credential:AuthenticationResponseJSON};
  const acc=(await pool.query("SELECT id FROM identity.accounts WHERE identifier=$1 AND active",[body.identifier.toLowerCase()])).rows[0];
  if(!acc)return fail(q,r,401,"passkey-login-denied");
  const clientData=parseClientData(body.credential.response.clientDataJSON);
  if(!clientData)return fail(q,r,400,"invalid-client-data");
  if(typeof clientData.challenge!=="string")return fail(q,r,400,"invalid-client-data");
  const row=(await pool.query("SELECT id,credential_id,public_key,sign_count,transports FROM identity.passkey_credentials WHERE credential_id=$1 AND account_id=$2",[body.credential.id,acc.id])).rows[0];
  if(!row)return fail(q,r,401,"passkey-login-denied");
  try{
   const v=await verifyAuthenticationResponse({response:body.credential,expectedChallenge:clientData.challenge,expectedOrigin:ORIGIN,expectedRPID:RP_ID,
    credential:{id:row.credential_id as string,publicKey:unb64(row.public_key as string),counter:Number(row.sign_count),transports:(row.transports as unknown as AuthenticatorTransportFuture[]|null)??undefined},
    requireUserVerification:true});
   if(!v.verified)return fail(q,r,401,"passkey-login-denied");
   const prev=Number(row.sign_count)||0;
   const newCounter=Number(v.authenticationInfo?.newCounter)||0;
   const token=newToken();
   const done=await completePasskeyLogin(pool,{accountId:acc.id as string,credentialRowId:row.id as string,prevCounter:prev,newCounter,challenge:clientData.challenge,token});
   if(!done.ok){await audit(pool,"passkey_login_denied",q,acc.id,null);return fail(q,r,401,"passkey-login-denied");}
   await audit(pool,"passkey_login_success",q,acc.id,done.sessionId);
   const receipt={schemaVersion:"1.0.0",generation:GENERATION,level:"passkey" as const,token,expiresIn:28800};
   if(!isPasskeyLoginReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
   return r.send(receipt);
  }catch{await audit(pool,"passkey_login_denied",q,acc.id,null);return fail(q,r,401,"passkey-login-denied");}
 });
 app.get("/member/devices",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  const reqs=(await pool.query("SELECT id,label,status,requested_at::text,decided_at::text FROM identity.device_requests WHERE account_id=$1 ORDER BY requested_at DESC LIMIT 50",[x.identity.id])).rows;
  const pks=(await pool.query("SELECT id,credential_id,device_label,created_at::text,last_used_at::text FROM identity.passkey_credentials WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50",[x.identity.id])).rows;
  const devices:{id:string;kind:"request"|"passkey";label:string;status:string;requestedAt:string;lastUsedAt:string|null}[]=[];
 for(const d of reqs)devices.push({id:d.id as string,kind:"request",label:d.label as string,status:d.status as string,requestedAt:d.requested_at as string,lastUsedAt:null});
  for(const k of pks)devices.push({id:k.credential_id as string,kind:"passkey" as const,label:(k.device_label as string|null)??"passkey",status:"active",requestedAt:k.created_at as string,lastUsedAt:(k.last_used_at as string|null)??null});
  const receipt={schemaVersion:"1.0.0",generation:GENERATION,devices};
  if(!isDeviceListReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
  return r.send(receipt);
 });
 app.post("/member/devices",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  if(!isDeviceLabelInput(q.body))return fail(q,r,400,"invalid-label");
  const body=q.body as {label:string};
  const ua=String(q.headers["user-agent"]??"unknown");
  const hash=digest("device-v1|"+x.identity.id+"|"+ua);
  const existing=(await pool.query("SELECT id FROM identity.device_requests WHERE account_id=$1 AND device_hash=$2 AND status='pending'",[x.identity.id,hash])).rows[0];
  if(existing)return r.send({schemaVersion:"1.0.0",generation:GENERATION,deviceId:existing.id as string,status:"pending"});
  const ins=await pool.query("INSERT INTO identity.device_requests(account_id,device_hash,label) VALUES($1,$2,$3) RETURNING id",[x.identity.id,hash,body.label]);
  await audit(pool,"device_requested",q,x.identity.id,x.sessionId);
  return r.send({schemaVersion:"1.0.0",generation:GENERATION,deviceId:ins.rows[0].id as string,status:"pending"});
 });
 app.post<{Params:{id:string}}>("/member/devices/:id/approve",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  if(!isDeviceActionInput(q.body))return fail(q,r,400,"invalid-input");
  const body=q.body as {stepUpToken:string};
  const c=await pool.connect();
  try{await c.query("BEGIN");
   const step=await c.query("UPDATE identity.step_ups SET consumed_at=clock_timestamp() WHERE token_hash=$1 AND account_id=$2 AND session_id=$3 AND purpose='device-approve' AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING token_hash",[digest(body.stepUpToken),x.identity.id,x.sessionId]);
   if(step.rowCount!==1){await c.query("COMMIT");return fail(q,r,403,"step-up-required");}
   const dec=await c.query("UPDATE identity.device_requests SET status='approved',decided_at=clock_timestamp(),decided_by=$3 WHERE id=$1 AND account_id=$2 AND status='pending' RETURNING id",[q.params.id,x.identity.id,x.identity.id]);
   if(dec.rowCount!==1){await c.query("COMMIT");return fail(q,r,404,"device-not-pending");}
   await c.query("COMMIT");
   await audit(pool,"device_approved",q,x.identity.id,x.sessionId);
   const receipt={schemaVersion:"1.0.0",generation:GENERATION,deviceId:dec.rows[0].id as string,status:"approved" as const};
   if(!isDeviceDecisionReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
   return r.send(receipt);
  }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 });
 app.post<{Params:{id:string}}>("/member/devices/:id/revoke",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  if(!isDeviceActionInput(q.body))return fail(q,r,400,"invalid-input");
  const body=q.body as {stepUpToken:string};
  const c=await pool.connect();
  try{await c.query("BEGIN");
   const step=await c.query("UPDATE identity.step_ups SET consumed_at=clock_timestamp() WHERE token_hash=$1 AND account_id=$2 AND session_id=$3 AND purpose='device-approve' AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING token_hash",[digest(body.stepUpToken),x.identity.id,x.sessionId]);
   if(step.rowCount!==1){await c.query("COMMIT");return fail(q,r,403,"step-up-required");}
   const dec=await c.query("UPDATE identity.device_requests SET status='revoked',decided_at=clock_timestamp(),decided_by=$3 WHERE id=$1 AND account_id=$2 AND status IN ('pending','approved') RETURNING id",[q.params.id,x.identity.id,x.identity.id]);
   let receipt:{schemaVersion:string;generation:string;deviceId:string;status:"approved"|"denied"|"revoked"};
   if(dec.rowCount===1){receipt={schemaVersion:"1.0.0",generation:GENERATION,deviceId:dec.rows[0].id as string,status:"revoked"};}
   else{
    const pk=await c.query("DELETE FROM identity.passkey_credentials WHERE credential_id=$1 AND account_id=$2 RETURNING credential_id",[q.params.id,x.identity.id]);
    if(pk.rowCount!==1){await c.query("COMMIT");return fail(q,r,404,"device-not-found");}
    receipt={schemaVersion:"1.0.0",generation:GENERATION,deviceId:pk.rows[0].credential_id as string,status:"revoked"};
    await audit(pool,"passkey_removed",q,x.identity.id,x.sessionId);
   }
   await c.query("COMMIT");
   await audit(pool,"device_revoked",q,x.identity.id,x.sessionId);
   if(!isDeviceDecisionReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
   return r.send(receipt);
  }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 });
}
