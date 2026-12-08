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
export type PasskeyLoginCompletion={ok:true;sessionId:string;expiresAt:string}|{ok:false;reason:"counter-not-advancing"|"challenge-missing-or-expired"|"counter-race"|"account-inactive"};
// The caller must verify the assertion first. Database-side locking and the single statement
// keep challenge consumption, counter and session atomic, including a failed session insert.
export async function completePasskeyLogin(pool:pg.Pool,p:{accountId:string;credentialRowId:string;prevCounter:number;newCounter:number;challenge:string;token:string}):Promise<PasskeyLoginCompletion>{
 if(!Number.isSafeInteger(p.prevCounter)||!Number.isSafeInteger(p.newCounter)||
    p.prevCounter<0||p.newCounter<0||p.prevCounter>4294967295||p.newCounter>4294967295||
    (!(p.prevCounter===0&&p.newCounter===0)&&p.newCounter<=p.prevCounter))return {ok:false,reason:"counter-not-advancing"};
 const out=await pool.query("SELECT identity.complete_passkey_login($1,$2,$3,$4,$5,$6) AS result",
  [p.accountId,p.credentialRowId,p.prevCounter,p.newCounter,p.challenge,digest(p.token)]);
 const result=out.rows[0]?.result as PasskeyLoginCompletion|undefined;
 if(result?.ok===true&&typeof result.sessionId==="string"&&typeof result.expiresAt==="string"&&Number.isFinite(Date.parse(result.expiresAt)))return result;
 if(result?.ok===false&&["counter-not-advancing","challenge-missing-or-expired","counter-race","account-inactive"].includes(result.reason))return result;
 throw Error("invalid passkey completion receipt");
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
  // Verify first; commit credential, challenge consumption and audit atomically.
  try{
   const v=await verifyRegistrationResponse({response:c,expectedChallenge:clientData.challenge,expectedOrigin:ORIGIN,expectedRPID:RP_ID,requireUserVerification:true});
   if(!v.verified||!v.registrationInfo){await audit(pool,"passkey_login_denied",q,x.identity.id,x.sessionId);return fail(q,r,400,"verification-failed");}
   const info=v.registrationInfo,cred=info.credential;
   const receipt={schemaVersion:"1.0.0",generation:GENERATION,status:"registered" as const,credentialId:cred.id,deviceLabel:body.deviceLabel??null};
   if(!isPasskeyRegisteredReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
   const stored=await pool.query("SELECT identity.complete_passkey_registration($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS ok",
    [x.identity.id,x.sessionId,clientData.challenge,cred.id,b64(cred.publicKey),cred.transports??[],cred.counter,body.deviceLabel??null,
     info.credentialDeviceType==="multiDevice",info.credentialBackedUp,q.id]);
   if(stored.rows[0]?.ok!==true){await audit(pool,"passkey_login_denied",q,x.identity.id,x.sessionId);return fail(q,r,400,"challenge-or-credential-unavailable");}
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
   const prev=Number(row.sign_count);
   const newCounter=v.authenticationInfo?.newCounter;
   if(typeof newCounter!=="number")return fail(q,r,401,"passkey-login-denied");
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
  const result=(await pool.query("SELECT identity.member_device_inventory($1,$2) AS result",[x.identity.id,x.sessionId])).rows[0]?.result;
  if(result?.ok===false&&result.reason==="actor-denied")return fail(q,r,403,"device-actor-denied");
  const receipt={schemaVersion:"1.0.0",generation:GENERATION,devices:result?.devices};
  if(result?.ok!==true||!isDeviceListReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
  return r.send(receipt);
 });
 app.post("/member/devices",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
  if(!isDeviceLabelInput(q.body))return fail(q,r,400,"invalid-label");
  const ua=String(q.headers["user-agent"]??"unknown");
  const hash=digest("device-v1|"+x.identity.id+"|"+ua);
  const result=(await pool.query("SELECT identity.request_member_device($1,$2,$3,$4,$5) AS result",[x.identity.id,x.sessionId,hash,q.body.label,q.id])).rows[0]?.result;
  if(result?.ok===false&&result.reason==="actor-denied")return fail(q,r,403,"device-actor-denied");
  if(result?.ok!==true||typeof result.deviceId!=="string")return fail(q,r,500,"receipt-contract-violation");
  return r.send({schemaVersion:"1.0.0",generation:GENERATION,deviceId:result.deviceId,status:"pending"});
 });
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 for(const action of ["approved","revoked"] as const){
  app.post<{Params:{id:string}}>("/member/devices/:id/"+(action==="approved"?"approve":"revoke"),async(q,r)=>{
   const x=await actor(q);if(!x)return fail(q,r,401,"unauthenticated");
   const id=q.params.id;
   if(!isDeviceActionInput(q.body)||!/^[A-Za-z0-9_-]{43,256}$/.test(q.body.stepUpToken)||
      (action==="approved"?!uuid.test(id):!/^[A-Za-z0-9_-]{32,1024}$/.test(id)))return fail(q,r,400,"invalid-input");
   const result=(await pool.query("SELECT identity.decide_member_device($1,$2,$3,$4,$5,$6) AS result",
    [x.identity.id,x.sessionId,id,digest(q.body.stepUpToken),action,q.id])).rows[0]?.result;
   if(result?.ok===false){
    if(result.reason==="step-up-required")return fail(q,r,403,"step-up-required");
    if(result.reason==="actor-denied")return fail(q,r,403,"device-actor-denied");
    if(result.reason==="device-not-found")return fail(q,r,404,action==="approved"?"device-not-pending":"device-not-found");
   }
   const receipt={schemaVersion:"1.0.0",generation:GENERATION,deviceId:result?.deviceId,status:result?.status};
   if(result?.ok!==true||result.status!==action||!isDeviceDecisionReceipt(receipt))return fail(q,r,500,"receipt-contract-violation");
   return r.send(receipt);
  });
 }
}
