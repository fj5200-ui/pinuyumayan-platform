import pg from "pg";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {verifyPassword,decryptTotp,totp,verifyTotpStep} from "../apps/api/src/identity-crypto.ts";

// Supply the existing owner-only validation fixture JSON through stdin.
// No credential, account identifier, password hash or bearer is logged.
let raw="";
for await(const chunk of process.stdin)raw+=chunk;
const fixtures=JSON.parse(raw);
const db=new pg.Pool({
 host:process.env.DB_HOST??"status-db",database:"pinu_status",
 user:"pinu_identity_runtime",
 password:readFileSync(process.env.IDENTITY_DB_PASSWORD_FILE??"/run/secrets/identity","utf8").trim(),
});
const bff=readFileSync(process.env.IDENTITY_BFF_KEY_FILE??"/run/secrets/bff","utf8").trim();
const checks=[];
try {
 assert.equal(fixtures.length,5);
 for(const fixture of fixtures){
  const row=(await db.query("SELECT active,validation_only,password_hash,totp_cipher,last_totp_step FROM identity.accounts WHERE id=$1 AND identifier=$2",[fixture.id,fixture.identifier])).rows[0];
  assert(row&&row.validation_only&&!row.active);
  assert(await verifyPassword(fixture.password,row.password_hash));
  let otp;
  if(row.totp_cipher){
   const key=Buffer.from(readFileSync(process.env.IDENTITY_TOTP_KEY_FILE??"/run/secrets/totp","utf8").trim(),"hex");
   assert.equal(decryptTotp(row.totp_cipher,key),fixture.totpSecret);
   const now=Date.now();otp=totp(fixture.totpSecret).generate({timestamp:now});
   assert.notEqual(verifyTotpStep(fixture.totpSecret,otp,Number(row.last_totp_step),now),null);
  } else assert.equal(fixture.totpSecret,null);
  const response=await fetch("http://127.0.0.1:4281/api/v1/identity/login",{
   method:"POST",headers:{"content-type":"application/json","x-pinu-bff-key":bff},
   body:JSON.stringify({identifier:fixture.identifier,password:fixture.password,...(otp?{otp}:{})}),
  });
  const body=await response.json();
  assert.equal(response.status,401);
  assert.equal(body.code,"INVALID_CREDENTIALS");
  assert.equal(body.token,undefined);
  checks.push({accountSlot:checks.length+1,passwordMatchesStoredHash:true,totpRequired:!!row.totp_cipher,validCurrentTotpIncluded:!!otp,active:false,validBffKeyUsed:true,httpStatus:response.status,tokenIssued:false});
 }
 console.log(JSON.stringify({passed:checks.length,total:5,checks},null,2));
} finally {await db.end();}
