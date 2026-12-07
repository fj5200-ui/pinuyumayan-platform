// One-time isolated fixture setup; credentials are written to a protected file, never stdout.
import pg from "pg";
import {readFile,writeFile} from "node:fs/promises";
import {newToken,passwordHash,newTotpSecret,encryptTotp} from "./identity-crypto.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
if(process.env.IDENTITY_VALIDATION_GENERATION!==GENERATION||process.env.DB_HOST!=="status-db")throw Error("isolated fixture setup only");
const output=process.argv[2];if(!output||!output.startsWith("/fixture/"))throw Error("fixture output path required");
const owner=(await readFile("/run/secrets/owner-password","utf8")).trim(),key=Buffer.from((await readFile("/run/secrets/identity-totp-key","utf8")).trim(),"hex");
const c=new pg.Client({host:"status-db",database:"pinu_status",user:"pinu_owner",password:owner,connectionTimeoutMillis:2500,statement_timeout:4000});
const definitions=[["reader","隔離驗證會員","member","self"],["editor","隔離驗證編輯者","content-editor","home"],["reviewer","隔離驗證審核者","content-reviewer","home"],["operator","隔離驗證系統管理者","system-operator","system"],["dual","隔離驗證雙工作區","content-editor","home"]];
await c.connect();
const fixtures=[];
try{
 await c.query("BEGIN");
 if(Number((await c.query("SELECT count(*) FROM identity.accounts")).rows[0].count)!==0)throw Error("identity fixtures already exist");
 for(const [keyName,name,role,scope] of definitions){
  const identifier=keyName+"@validation.invalid",password=newToken(),secret=role==="member"?null:newTotpSecret();
  const r=await c.query("INSERT INTO identity.accounts(identifier,display_name,password_hash,totp_cipher) VALUES($1,$2,$3,$4) RETURNING id",[identifier,name,await passwordHash(password),secret?encryptTotp(secret,key):null]);
  const id=r.rows[0].id;
  await c.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self')",[id]);
  if(role!=="member")await c.query("INSERT INTO identity.grants(account_id,role,scope,expires_at) VALUES($1,$2,$3,clock_timestamp()+interval '4 hours')",[id,role,scope]);
  if(keyName==="dual")await c.query("INSERT INTO identity.grants(account_id,role,scope,expires_at) VALUES($1,'system-operator','system',clock_timestamp()+interval '4 hours')",[id]);
  fixtures.push({keyName,id,identifier,password,totpSecret:secret});
 }
 await writeFile(output,JSON.stringify(fixtures),{mode:0o600,flag:"wx"});
 await c.query("COMMIT");console.log("PASS five isolated fixture identities; no real email verification or real member records");
}catch(e){await c.query("ROLLBACK");throw e;}finally{await c.end();}
