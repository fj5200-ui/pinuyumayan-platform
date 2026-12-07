import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import pg from "pg";
import {passwordHash,newToken,newTotpSecret,encryptTotp} from "../apps/api/src/identity-crypto.ts";
import {SAFE_HOME} from "../packages/platform-contract/home.ts";
import {SAFE_CONFIG} from "../packages/platform-contract/config.ts";
const secret=async name=>(await readFile("/fixture-secrets/"+name,"utf8")).trim();
const key=Buffer.from(await secret("totp"),"hex");
const db=new pg.Client({host:"status-db",database:"pinu_status",user:"pinu_owner",password:await secret("owner")});
try{
 await db.connect();await db.query("BEGIN");
 const prior=(await db.query("SELECT (SELECT count(*) FROM identity.accounts) AS accounts,(SELECT count(*) FROM platform_home.revisions) AS revisions,(SELECT count(*) FROM platform_config.versions) AS configs")).rows[0];
 assert.deepEqual(prior,{accounts:"0",revisions:"0",configs:"0"});
 for(let i=0;i<2;i++)await db.query("INSERT INTO platform_config.versions(config,reason) VALUES($1::jsonb,'Isolated CMS fixture baseline')",[JSON.stringify(SAFE_CONFIG)]);
 await db.query("INSERT INTO platform_config.active_revision(revision) VALUES(2)");
 await db.query("INSERT INTO platform_home.revisions(config,reason) VALUES($1::jsonb,'Isolated CMS fixture baseline')",[JSON.stringify(SAFE_HOME)]);
 await db.query("INSERT INTO platform_home.active_revision(revision) VALUES(1)");
 await db.query("INSERT INTO monitoring.service_observations(service_id,state,detail,checked_at) VALUES('web','operational','readiness_passed',clock_timestamp()),('identity','unknown','invalid_evidence',clock_timestamp()),('media','outage','readiness_failed',clock_timestamp()),('gis','unknown','invalid_evidence',clock_timestamp()-interval '15 minutes')");
 const roles={member:null,editor:"content-editor",operator:"system-operator",apiOperator:"system-operator"};
 const accounts={};
 for(const [name,role] of Object.entries(roles)){
  const identifier="r33-"+name.toLowerCase()+"@validation.invalid",password=newToken(),seed=role?newTotpSecret():null;
  const {rows}=await db.query("INSERT INTO identity.accounts(identifier,display_name,password_hash,totp_cipher) VALUES($1,$2,$3,$4) RETURNING id",[identifier,"隔離營運驗證 "+name,await passwordHash(password),seed?encryptTotp(seed,key):null]);
  const id=rows[0].id;
  await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,'member','self')",[id]);
  if(role)await db.query("INSERT INTO identity.grants(account_id,role,scope) VALUES($1,$2,$3)",[id,role,role==="system-operator"?"system":"home"]);
  accounts[name]={identifier,password,...(seed?{seed}:{})};
 }
 await db.query("COMMIT");
 await writeFile("/fixture-secrets/browser-accounts.json",JSON.stringify(accounts),{mode:0o600,flag:"wx"});
 console.log("PASS disposable configuration, monitoring and four separate test accounts provisioned");
}catch{await db.query("ROLLBACK").catch(()=>{});console.error("FAIL disposable fixture provisioning");process.exitCode=1;}finally{await db.end().catch(()=>{});}
