// Isolated software WebAuthn fixture: disposable DB and generated key only.
import {readFileSync} from "node:fs";
import {createHmac,randomBytes,createHash,generateKeyPairSync,sign} from "node:crypto";
import {encodeCBOR} from "/work/node_modules/@levischuck/tiny-cbor/esm/index.js";
import assert from "node:assert/strict";
import pg from "/work/node_modules/pg/lib/index.js";
const secret=n=>readFileSync("/run/secrets/"+n,"utf8").trim();
const db=new pg.Pool({host:"status-db",database:"pinu_status",user:"pinu_owner",password:secret("owner"),max:1});
const base="http://r55-api:4281/api/v1/identity";
const bff=secret("bff");
const password=randomBytes(24).toString("hex");
const identifier="member-r55@validation.invalid", code="274615";
async function req(path,method="GET",body,token,bffHeader=true){
 const headers={...(bffHeader?{"x-pinu-bff-key":bff}:{}),...(token?{authorization:"Bearer "+token}:{}),...(body?{"content-type":"application/json"}:{})};
 const r=await fetch(base+path,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
 let value;try{value=await r.json()}catch{value=null;}
 return {status:r.status,cache:r.headers.get("cache-control"),value};
}
let count=0;
const check=(x,status,label)=>{if(x.status!==status)throw Error(label+" HTTP "+x.status+" expected "+status+" code "+String(x.value?.code??"none"));assert.match(x.cache??"",/no-store/);console.log("PASS "+label+" "+status);count++;return x.value;};
try{
 check(await req("/register","POST",{identifier,password,displayName:"R55 isolated fixture",acceptTerms:true},undefined,false),403,"BFF boundary");
 check(await req("/register","POST",{identifier,password,displayName:"R55 isolated fixture",acceptTerms:true}),200,"register accepted without delivery claim");
 const mail=await db.query("SELECT status,count(*)::int AS n FROM identity.mail_deliveries GROUP BY status");
 assert.ok(mail.rows.some(x=>x.status==="skipped")&&!mail.rows.some(x=>x.status==="accepted"));console.log("PASS no-provider delivery not accepted");count++;
 const pending=await db.query("SELECT id FROM identity.pending_registrations WHERE identifier=$1",[identifier]);assert.equal(pending.rowCount,1);
 // Fixture-only OTP injection substitutes unavailable external mail; no production account/data.
 const key=createHmac("sha256",Buffer.from(secret("totp"),"hex")).update("pinu-registration-otp-key-v1").digest();
 const hash=createHmac("sha256",key).update("pinu-register-otp-v1\0").update(identifier).update("\0").update(code).digest("hex");
 await db.query("UPDATE identity.pending_registrations SET otp_hash=$1 WHERE id=$2",[hash,pending.rows[0].id]);
 check(await req("/register/verify","POST",{identifier,code:"999999"}),400,"wrong OTP");
 check(await req("/register/verify","POST",{identifier,code}),200,"correct fixture OTP");
 check(await req("/register/verify","POST",{identifier,code}),400,"OTP replay rejected");
 const login=check(await req("/login","POST",{identifier,password}),200,"registered member password login");
 assert.ok(typeof login.token==="string"&&login.identity.validationOnly===true);
 const token=login.token;
 // R67: genuine authenticated HTTP polling through the normal BFF and runtime DB.
 // Support events themselves are created and paged in support-notifications-database.sql.
 const pollPath="/member/notifications/poll";
 check(await req(pollPath),401,"poll requires member session");
 check(await req(pollPath+"?limit=01","GET",undefined,token),400,"poll noncanonical limit");
 check(await req(pollPath+"?limit=1&limit=2","GET",undefined,token),400,"poll duplicate limit");
 check(await req(pollPath+"?unexpected=1","GET",undefined,token),400,"poll unknown query");
 const firstPoll=check(await req(pollPath+"?limit=1","GET",undefined,token),200,"poll first authenticated event");
 assert.equal(firstPoll.events.length,1);assert.ok(firstPoll.nextCursor);
 // A keyset cursor need not name an extant event. Test the support ID syntax at
 // the real SQL boundary with an earlier cursor, without fabricating a support case.
 const supportCursor="2000-01-01T00:00:00.000Z~h:7c9e6679-7425-40de-944b-e07fc1f90ae7:4";
 const resumedPoll=check(await req(pollPath+"?limit=1&after="+encodeURIComponent(supportCursor),"GET",undefined,token),200,"poll accepts support cursor through real runtime");
 assert.equal(resumedPoll.events[0].id,firstPoll.events[0].id);
 check(await req(pollPath+"?after="+encodeURIComponent(supportCursor.replace(/:4$/,":2147483648")),"GET",undefined,token),400,"poll rejects out of range support cursor");
 const incrementalPoll=check(await req(pollPath+"?limit=1&after="+encodeURIComponent(firstPoll.nextCursor),"GET",undefined,token),200,"poll incremental after returned cursor");
 assert.ok(incrementalPoll.events.every(i=>i.id!==firstPoll.events[0].id));
 const opt=check(await req("/register/passkey/options","POST",{},token),200,"passkey registration options");
 const clientDataJSON=Buffer.from(JSON.stringify({type:"webauthn.create",challenge:opt.challenge,origin:"https://pinuyumayan.tw"})).toString("base64url");
 const invalid={credential:{id:"A".repeat(43),rawId:"A".repeat(43),type:"public-key",response:{clientDataJSON,attestationObject:"AA"}}};
 check(await req("/register/passkey","POST",invalid,token),400,"malformed attestation rejected");
 const preserved=await db.query("SELECT count(*)::int AS n FROM identity.passkey_challenges WHERE challenge=$1",[opt.challenge]);
 assert.equal(preserved.rows[0].n,1);console.log("PASS invalid attestation preserves challenge");count++;
 // A disposable software WebAuthn credential. No physical authenticator or live user.
 const {publicKey,privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
 const jwk=publicKey.export({format:"jwk"}), credId=randomBytes(32), id=credId.toString("base64url");
 const sha=x=>createHash("sha256").update(x).digest();
 const cbor=x=>Buffer.from(encodeCBOR(x));
 const header=(flags,counter)=>{const b=Buffer.alloc(37);sha("pinuyumayan.tw").copy(b);b[32]=flags;b.writeUInt32BE(counter,33);return b;};
 const length=Buffer.alloc(2);length.writeUInt16BE(credId.length);
 const cose=cbor(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,"base64url")],[-3,Buffer.from(jwk.y,"base64url")]]));
 const registration=(challenge,flags=0x45)=>{
   const data=Buffer.concat([header(flags,0),Buffer.alloc(16),length,credId,cose]);
   const clientDataJSON=Buffer.from(JSON.stringify({type:"webauthn.create",challenge,origin:"https://pinuyumayan.tw"})).toString("base64url");
   return {credential:{id,rawId:id,type:"public-key",response:{clientDataJSON,attestationObject:cbor(new Map([["fmt","none"],["attStmt",new Map()],["authData",data]])).toString("base64url")}},deviceLabel:"R61 software fixture"};
 };
 check(await req("/register/passkey","POST",registration(opt.challenge,0x41),token),400,"registration without user verification denied");
 check(await req("/register/passkey","POST",registration(opt.challenge),token),200,"valid software WebAuthn registration");
 check(await req("/register/passkey","POST",registration(opt.challenge),token),400,"registration challenge replay denied");
 const stored=await db.query("SELECT count(*)::int AS n FROM identity.passkey_credentials WHERE credential_id=$1",[id]);
 assert.equal(stored.rows[0].n,1);console.log("PASS exactly one stored credential");count++;
 const audit=await db.query("SELECT count(*)::int AS n FROM identity.audit WHERE event='passkey_registered'");
 assert.equal(audit.rows[0].n,1);console.log("PASS exactly one successful registration audit");count++;
 const authOpt=check(await req("/login/passkey/options","POST",{identifier}),200,"passkey login options");
 function assertion(challenge,counter,flags=0x05,goodSignature=true){
  const c=Buffer.from(JSON.stringify({type:"webauthn.get",challenge,origin:"https://pinuyumayan.tw"}));
  const a=header(flags,counter);
  const signature=goodSignature?sign("sha256",Buffer.concat([a,sha(c)]),privateKey):randomBytes(64);
  return {identifier,credential:{id,rawId:id,type:"public-key",response:{clientDataJSON:c.toString("base64url"),authenticatorData:a.toString("base64url"),signature:signature.toString("base64url"),userHandle:null}}};
 }
 check(await req("/login/passkey","POST",assertion(authOpt.challenge,1,0x05,false)),401,"invalid signature rejected");
 check(await req("/login/passkey","POST",assertion(authOpt.challenge,1,0x01)),401,"login without user verification denied");
 const passkeyLogin=check(await req("/login/passkey","POST",assertion(authOpt.challenge,1)),200,"valid software signed assertion");
 const passkeyMe=check(await req("/me","GET",undefined,passkeyLogin.token),200,"passkey session accepted");
 check(await req("/login/passkey","POST",assertion(authOpt.challenge,2)),401,"login challenge replay denied");
 const counter=await db.query("SELECT sign_count FROM identity.passkey_credentials WHERE credential_id=$1",[id]);
 assert.equal(Number(counter.rows[0].sign_count),1);console.log("PASS counter advanced exactly once");count++;
 check(await req("/logout","POST",{},passkeyLogin.token),200,"passkey session logout");
 check(await req("/me","GET",undefined,passkeyLogin.token),401,"passkey session revoked");


 const inventory=check(await req("/member/devices","GET",undefined,token),200,"device inventory");
 assert.ok(inventory.devices.some(d=>d.id===id&&d.kind==="passkey"));
 const requested=check(await req("/member/devices","POST",{label:"R62 isolated request"},token),200,"request device");
 const same=check(await req("/member/devices","POST",{label:"R62 repeat request"},token),200,"request device idempotent");
 assert.equal(same.deviceId,requested.deviceId);
 check(await req("/member/devices/bad!/approve","POST",{stepUpToken:"A".repeat(43)},token),400,"invalid device ID rejected");
 check(await req("/member/devices/"+requested.deviceId+"/approve","POST",{stepUpToken:"A".repeat(43)},token),403,"invalid step-up rejected");
 const deviceStep=check(await req("/auth/step-up","POST",{password,purpose:"device-approve"},token),200,"device approval step-up");
 const actorRow=(await db.query("SELECT id,account_id FROM identity.sessions WHERE token_hash=$1",[sha(token).toString("hex")])).rows[0];
 assert.ok(actorRow);
 const runtime=new pg.Pool({host:"status-db",database:"pinu_status",user:"pinu_identity_runtime",password:secret("identity"),max:1});
 try{
  const fake=await runtime.query("SELECT identity.decide_member_device($1,$2,$3,$4,$5,$6) AS result",
   [actorRow.account_id,"00000000-0000-0000-0000-000000000001",requested.deviceId,sha(deviceStep.token).toString("hex"),"approved","r62-cross-session"]);
  assert.equal(fake.rows[0].result.reason,"actor-denied");console.log("PASS database invalid session rejected");count++;
  const priv=await runtime.query("SELECT has_table_privilege(current_user,'identity.device_requests','UPDATE') AS u,has_table_privilege(current_user,'identity.passkey_credentials','DELETE') AS d");
  assert.equal(priv.rows[0].u,false);assert.equal(priv.rows[0].d,false);console.log("PASS database direct device mutation denied");count++;
  const other=(await db.query("INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('r62-other@validation.invalid','R62 other fixture','fixture-only') RETURNING id")).rows[0].id;
  const otherRequest=(await db.query("INSERT INTO identity.device_requests(account_id,device_hash,label) VALUES($1,$2,'Other fixture') RETURNING id",[other,sha("r62-other-device").toString("hex")])).rows[0].id;
  const foreign=await runtime.query("SELECT identity.decide_member_device($1,$2,$3,$4,$5,$6) AS result",
   [actorRow.account_id,actorRow.id,otherRequest,sha(deviceStep.token).toString("hex"),"revoked","r62-other-account"]);
  assert.equal(foreign.rows[0].result.reason,"device-not-found");
  assert.equal((await db.query("SELECT status FROM identity.device_requests WHERE id=$1",[otherRequest])).rows[0].status,"pending");
  console.log("PASS cross-account target rejected without mutation");count++;
  const expiredHash=sha("r62-expired-step").toString("hex");
  await db.query("INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at,created_at) VALUES($1,$2,$3,'device-approve',clock_timestamp()-interval '1 minute',clock_timestamp()-interval '2 minutes')",[expiredHash,actorRow.id,actorRow.account_id]);
  const expired=await runtime.query("SELECT identity.decide_member_device($1,$2,$3,$4,$5,$6) AS result",
   [actorRow.account_id,actorRow.id,requested.deviceId,expiredHash,"approved","r62-expired"]);
  assert.equal(expired.rows[0].result.reason,"step-up-required");console.log("PASS expired step-up denied");count++;
  const wrong=await runtime.query("SELECT identity.decide_member_device($1,$2,$3,$4,$5,$6) AS result",
   [actorRow.account_id,actorRow.id,"0".repeat(43),sha(deviceStep.token).toString("hex"),"revoked","r62-missing-target"]);
  assert.equal(wrong.rows[0].result.reason,"device-not-found");console.log("PASS unknown credential rejected without consuming step-up");count++;
 }finally{await runtime.end();}
 check(await req("/member/devices/"+requested.deviceId+"/approve","POST",{stepUpToken:deviceStep.token},token),200,"device approved");
 check(await req("/member/devices/"+requested.deviceId+"/approve","POST",{stepUpToken:deviceStep.token},token),403,"device approval step-up replay denied");
 const revokeStep=check(await req("/auth/step-up","POST",{password,purpose:"device-approve"},token),200,"request revoke step-up");
 check(await req("/member/devices/"+requested.deviceId+"/revoke","POST",{stepUpToken:revokeStep.token},token),200,"device request revoked");
 const activeOpt=check(await req("/login/passkey/options","POST",{identifier}),200,"second passkey options");
 const activePasskey=check(await req("/login/passkey","POST",assertion(activeOpt.challenge,2)),200,"second passkey session issued");
 check(await req("/me","GET",undefined,activePasskey.token),200,"second passkey session active before credential revoke");
 const keyStep=check(await req("/auth/step-up","POST",{password,purpose:"device-approve"},token),200,"credential revoke step-up");
 check(await req("/member/devices/"+id+"/revoke","POST",{stepUpToken:keyStep.token},token),200,"passkey credential revoked");
 check(await req("/me","GET",undefined,activePasskey.token),401,"active passkey session revoked with credential");
 check(await req("/member/devices/"+id+"/revoke","POST",{stepUpToken:keyStep.token},token),403,"credential revoke replay denied");
 check(await req("/login/passkey/options","POST",{identifier}),401,"revoked credential cannot issue login options");
 const inventoryAfter=check(await req("/member/devices","GET",undefined,token),200,"inventory after revoke");
 assert.ok(!inventoryAfter.devices.some(d=>d.id===id));
 assert.ok(inventoryAfter.devices.some(d=>d.id===requested.deviceId&&d.status==="revoked"));
 const auditDevice=await db.query("SELECT event,count(*)::int AS n FROM identity.audit WHERE account_id=$1 AND event IN ('device_requested','device_approved','device_revoked','passkey_removed') GROUP BY event",[actorRow.account_id]);
 assert.equal(auditDevice.rows.length,4);assert.ok(auditDevice.rows.every(x=>x.n===1));console.log("PASS exactly one transactional audit per successful device action");count++;

 check(await req("/me","GET",undefined,token),200,"member session");
 check(await req("/cms/system","GET",undefined,token),403,"member cannot access system CMS");
 check(await req("/member/profile","GET",undefined,token),200,"member profile");
 check(await req("/member/notifications","GET",undefined,token),200,"member notifications");
 check(await req("/member/social?view=feed","GET",undefined,token),200,"member social feed");
 check(await req("/member/support?view=mine","GET",undefined,token),200,"member support");
 const step=check(await req("/auth/step-up","POST",{password,purpose:"recovery-view"},token),200,"recovery step-up");
 check(await req("/account/recovery/generate","POST",{stepUpToken:step.token,unexpected:true},token),400,"extra recovery property rejected");
 const recovery=check(await req("/account/recovery/generate","POST",{stepUpToken:step.token},token),200,"generate recovery codes");
 assert.equal(recovery.codes.length,10);
 check(await req("/account/recovery/generate","POST",{stepUpToken:step.token},token),403,"step-up replay rejected");
 const state=check(await req("/account/recovery/status","GET",undefined,token),200,"recovery status");assert.equal(state.remaining,10);
 check(await req("/login","POST",{identifier,recoveryCode:recovery.codes[0]}),200,"recovery login");
 check(await req("/login","POST",{identifier,recoveryCode:recovery.codes[0]}),401,"recovery replay rejected");
 check(await req("/logout","POST",{},token),200,"logout");
 check(await req("/me","GET",undefined,token),401,"revoked session denied");
 check(await req("/member/notifications/poll","GET",undefined,token),401,"poll rejects revoked member session");
 const afterLogout=new pg.Pool({host:"status-db",database:"pinu_status",user:"pinu_identity_runtime",password:secret("identity"),max:1});
 try{
  const denied=await afterLogout.query("SELECT identity.decide_member_device($1,$2,$3,$4,$5,$6) AS result",
    [actorRow.account_id,actorRow.id,requested.deviceId,sha("r62-revoked-session").toString("hex"),"revoked","r62-after-logout"]);
  assert.equal(denied.rows[0].result.reason,"actor-denied");console.log("PASS database revoked session denied");count++;
 }finally{await afterLogout.end();}

 console.log("HTTP_GROUPS_PASSED="+count);
}catch(e){console.log("FAIL "+String(e.message).replace(/[A-Za-z0-9_-]{43,}/g,"[redacted]"));process.exitCode=1;}finally{await db.end();}
