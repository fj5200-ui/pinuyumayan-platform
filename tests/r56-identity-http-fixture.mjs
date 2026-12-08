import {readFileSync} from "node:fs";
import {createHmac,randomBytes} from "node:crypto";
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
 console.log("HTTP_GROUPS_PASSED="+count);
}catch(e){console.log("FAIL "+String(e.message).replace(/[A-Za-z0-9_-]{43,}/g,"[redacted]"));process.exitCode=1;}finally{await db.end();}
