// Real HTTP and PostgreSQL in a disposable private network; no real identity/mail.
import {readFileSync,writeFileSync} from "node:fs";
import {randomBytes,createHash} from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import {GENERATION} from "../packages/platform-contract/status.ts";
import {isNativeSession,isNativeLogin} from "../packages/platform-contract/native-identity.ts";
import {passwordHash,newTotpSecret,encryptTotp,totp} from "../apps/api/src/identity-crypto.ts";
const secret=n=>readFileSync("/run/secrets/"+n,"utf8").trim();
const db=new pg.Pool({host:"status-db",database:"pinu_status",user:"pinu_owner",password:secret("owner"),max:2});
const api="http://r55-api:4281",base=api+"/api/v1/native/identity",bff=secret("bff");
const password=randomBytes(24).toString("hex");
const rows=[];
let passed=0;
const pass=name=>{passed++;console.log("PASS "+name);rows.push({name,passed:true});};
async function request(path,{method="GET",body,token,headers={},web=false,raw=false}={}){
 const url=(raw?api:web?api+"/api/v1/identity":base)+path;
 const h={...(web?{"x-pinu-bff-key":bff}:{"x-pinu-generation":GENERATION}),...(body!==undefined?{"content-type":"application/json"}:{}),...(token?{authorization:"Bearer "+token}:{}),...headers};
 for(const key of Object.keys(h))if(h[key]===undefined)delete h[key];
 const r=await fetch(url,{method,headers:h,...(body!==undefined?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(10000)});
 const value=await r.json();assert.match(r.headers.get("cache-control")??"",/no-store/);assert.equal(r.headers.get("set-cookie"),null);assert.equal(r.headers.get("access-control-allow-origin"),null);
 return {status:r.status,value,retry:r.headers.get("retry-after")};
}
function expect(r,status,code){assert.equal(r.status,status,"HTTP "+r.status+" code "+String(r.value?.code));if(code)assert.equal(r.value.code,code);return r.value;}
const login=async(account,extra={},web=false)=>request("/login",{method:"POST",body:{identifier:account.identifier,password,...extra},web});
async function account(tag,strong=false){
 const identifier="native-auth-"+tag+"@validation.invalid",key=strong?newTotpSecret():null;
 const x=(await db.query("INSERT INTO identity.accounts(identifier,display_name,password_hash,totp_cipher) VALUES($1,$2,$3,$4) RETURNING id",[identifier,"Native "+tag,await passwordHash(password),key?encryptTotp(key,Buffer.from(secret("totp"),"hex")):null])).rows[0];
 await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self')",[x.id]);
 if(strong)await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'system-operator','system')",[x.id]);
 return {...x,identifier,key};
}
async function faultAudit(event,work){
 await db.query("CREATE FUNCTION identity.native_fixture_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.event='"+event+"' THEN RAISE EXCEPTION 'fixture audit unavailable'; END IF; RETURN NEW; END$$");
 await db.query("CREATE TRIGGER native_fixture_audit_failure BEFORE INSERT ON identity.audit FOR EACH ROW EXECUTE FUNCTION identity.native_fixture_audit_failure()");
 try{await work();}finally{await db.query("DROP TRIGGER native_fixture_audit_failure ON identity.audit");await db.query("DROP FUNCTION identity.native_fixture_audit_failure()");}
}
try{
 const member=await account("member"),admin=await account("admin",true),rate=await account("rate"),device=await account("device");
 const a=expect(await login(member),200);assert.ok(isNativeLogin(a));pass("native password login returns exact versioned session receipt");
 const persisted=(await db.query("SELECT token_hash FROM identity.sessions WHERE id=$1",[a.sessionId])).rows[0];
 assert.equal(persisted.token_hash,createHash("sha256").update(a.token).digest("hex"));assert.notEqual(persisted.token_hash,a.token);pass("opaque session is persisted only as SHA256");
 const me=expect(await request("/me",{token:a.token}),200);assert.ok(isNativeSession(me));assert.deepEqual(me,{schemaVersion:a.schemaVersion,generation:a.generation,identity:a.identity,sessionId:a.sessionId});pass("native session validation returns same identity without token");
 const webme=expect(await request("/me",{token:a.token,web:true}),200);assert.deepEqual(webme,a.identity);pass("native issuance interoperates with trusted Web BFF identity");
 const comm=expect(await request("/api/v1/native/member/communication?view=settings",{raw:true,token:a.token}),200);
 const webcomm=expect(await request("/member/communication?view=settings",{web:true,token:a.token}),200);assert.deepEqual(comm,webcomm);pass("native login bearer authorizes the existing shared communication service");
 expect(await request("/api/v1/identity/me",{raw:true,token:a.token}),403,"FORBIDDEN");pass("native bearer does not bypass Web BFF key");
 for(const h of [{cookie:"pinu_session="+a.token},{origin:"https://beta.pinuyumayan.tw"},{"sec-fetch-site":"same-origin"},{"sec-fetch-dest":"empty"},{"sec-fetch-user":"?1"},{"x-pinu-bff-key":bff}]){
  expect(await request("/me",{token:a.token,headers:h}),403,"FORBIDDEN");
  expect(await request("/login",{method:"POST",body:{identifier:member.identifier,password},headers:h}),403,"FORBIDDEN");
 }pass("browser ambient credentials and misplaced BFF keys rejected before authentication");
 for(const h of [{"x-pinu-generation":undefined},{"x-pinu-generation":"wrong"}])expect(await request("/me",{token:a.token,headers:h}),409,"GENERATION_MISMATCH");pass("generation compatibility required");
 expect(await request("/me?token="+a.token,{token:a.token}),400,"INVALID_QUERY");pass("query-string credentials never adopted");
 expect(await request("/login",{method:"POST",body:{identifier:member.identifier,recoveryCode:"2345-6789"}}),400,"INVALID_INPUT");
 expect(await request("/login",{method:"POST",body:{identifier:member.identifier,password,actorId:member.id}}),400,"INVALID_INPUT");
 expect(await request("/login",{method:"POST",body:{identifier:member.identifier,password},token:a.token}),400,"INVALID_INPUT");pass("native login excludes recovery and actor injection");
 expect(await request("/login",{method:"POST",body:{identifier:"missing@validation.invalid",password}}),401,"INVALID_CREDENTIALS");
 expect(await request("/login",{method:"POST",body:{identifier:member.identifier,password:"wrong-password-native-fixture"}}),401,"INVALID_CREDENTIALS");pass("unknown account and wrong password share generic failure");
 await db.query("UPDATE identity.accounts SET active=false WHERE id=$1",[member.id]);expect(await request("/me",{token:a.token}),401,"AUTH_REQUIRED");
 await db.query("UPDATE identity.accounts SET active=true WHERE id=$1",[member.id]);pass("account deactivation revokes effective native access");
 await db.query("UPDATE identity.grants SET revoked_at=clock_timestamp() WHERE account_id=$1",[member.id]);expect(await request("/me",{token:a.token}),401,"AUTH_REQUIRED");
 await db.query("UPDATE identity.grants SET revoked_at=NULL WHERE account_id=$1",[member.id]);pass("member grant revocation is enforced");
 await db.query("UPDATE identity.sessions SET last_seen_at=clock_timestamp()-interval '31 minutes' WHERE id=$1",[a.sessionId]);
 expect(await request("/me",{token:a.token}),401,"AUTH_REQUIRED");
 await db.query("UPDATE identity.sessions SET last_seen_at=clock_timestamp() WHERE id=$1",[a.sessionId]);pass("idle timeout rejected without client timer");
 await db.query("UPDATE identity.sessions SET created_at=clock_timestamp()-interval '9 hours',expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[a.sessionId]);
 expect(await request("/me",{token:a.token}),401,"AUTH_REQUIRED");pass("absolute expiry rejected");
 expect(await login(admin),401,"INVALID_CREDENTIALS");
 const otp=totp(admin.key).generate(),strong=expect(await login(admin,{otp}),200);assert.equal(strong.identity.level,"totp");
 expect(await login(admin,{otp}),401,"INVALID_CREDENTIALS");pass("administrator TOTP required and used step cannot replay");
 const before=Number((await db.query("SELECT count(*) FROM identity.sessions WHERE account_id=$1",[member.id])).rows[0].count);
 await faultAudit("login_success",async()=>{expect(await login(member),503,"STATUS_UNAVAILABLE");});
 assert.equal(Number((await db.query("SELECT count(*) FROM identity.sessions WHERE account_id=$1",[member.id])).rows[0].count),before);pass("native login rolls back session when audit fails");
 const b=expect(await login(member),200);assert.ok(isNativeLogin(b));
 await faultAudit("logout",async()=>{expect(await request("/logout",{method:"POST",body:{},token:b.token}),503,"STATUS_UNAVAILABLE");});
 expect(await request("/me",{token:b.token}),200);pass("logout audit failure rolls back revocation instead of false success");
 expect(await request("/logout",{method:"POST",body:{sessionId:strong.sessionId},token:b.token}),400,"INVALID_INPUT");
 expect(await request("/logout",{method:"POST",body:{},token:b.token}),200);
 expect(await request("/me",{token:b.token}),401,"AUTH_REQUIRED");
 expect(await request("/member/communication?view=settings",{web:true,token:b.token}),401,"AUTH_REQUIRED");
 const audit=Number((await db.query("SELECT count(*) FROM identity.audit WHERE session_id=$1 AND event='logout'",[b.sessionId])).rows[0].count);
 assert.equal(audit,1);pass("native logout atomically revokes native and Web communication access with one audit");
 const fromWeb=expect(await login(member,{},true),200);
 expect(await request("/me",{token:fromWeb.token}),200);
 expect(await request("/logout",{web:true,method:"POST",body:{},token:fromWeb.token}),200);
 expect(await request("/me",{token:fromWeb.token}),401,"AUTH_REQUIRED");pass("Web logout also revokes the native session view");
 for(let i=0;i<7;i++)expect(await request("/login",{method:"POST",body:{identifier:rate.identifier,password:"wrong-password-native-fixture"}}),401,"INVALID_CREDENTIALS");
 expect(await request("/login",{web:true,method:"POST",body:{identifier:rate.identifier,password:"wrong-password-native-fixture"}}),401,"INVALID_CREDENTIALS");
 const limited=await login(rate);expect(limited,429,"TRY_LATER");assert.equal(limited.retry,"600");pass("native and Web share account rate-limit budget");
 for(const path of ["/register","/cms/system","/account/recovery/generate","/passkey/login/options"]){
  expect(await request(path,{method:"POST",body:{},token:strong.token}),404,"NOT_FOUND");
 }pass("native scope does not expose registration recovery Passkey or CMS");
 if(process.env.PINU_NATIVE_IDENTITY_INTEROP==="1"){
  writeFileSync("/handoff/native-fixture.json",JSON.stringify({schemaVersion:"1.0.0",generation:GENERATION,identifier:device.identifier,password,validationOnly:true,accountId:device.id}),{mode:0o600,flag:"wx"});
  pass("separate private device account handoff created without publishing credentials");
 }
 console.log("NATIVE_IDENTITY_HTTP_PASSED="+passed);
}catch(e){console.error("FAIL "+String(e.message).replace(/[A-Za-z0-9_-]{43,}/g,"[redacted]"));process.exitCode=1;}finally{await db.end();}
