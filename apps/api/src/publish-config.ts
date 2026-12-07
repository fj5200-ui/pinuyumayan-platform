// Authorized isolated database operator only. No HTTP mutation endpoint or bypass of future CMS RBAC.
import pg from "pg";
import {readFile} from "node:fs/promises";
import {isPublicConfig} from "../../../packages/platform-contract/config.ts";
const [file,expected,reason]=process.argv.slice(2);
if(!file||!/^\d+$/.test(expected??"")||!reason||reason.length>200)throw Error("usage: publish-config FILE EXPECTED_REVISION REASON");
const n=Number(expected);if(!Number.isSafeInteger(n))throw Error("invalid revision");
const config:unknown=JSON.parse(await readFile(file,"utf8"));
if(!isPublicConfig(config))throw Error("configuration schema rejected");
if(process.env.CONFIG_PUBLISH_ENV!=="isolated-rebuild-20261206-1820"||process.env.DB_HOST!=="status-db")throw Error("isolated target required");
const password=(await readFile("/run/secrets/owner-password","utf8")).trim();
const client=new pg.Client({host:"status-db",port:5432,database:"pinu_status",user:"pinu_owner",password,connectionTimeoutMillis:2500,statement_timeout:4000});
await client.connect();
try{
 await client.query("BEGIN");
 await client.query("SELECT pg_advisory_xact_lock(2006120702)");
 const cur=await client.query("SELECT revision FROM platform_config.active_revision WHERE singleton FOR UPDATE");
 const current=Number(cur.rows[0]?.revision??0);
 if(current!==n)throw Error("active revision conflict");
 const inserted=await client.query("INSERT INTO platform_config.versions(config,reason,previous_revision) VALUES($1::jsonb,$2,$3) RETURNING revision",[JSON.stringify(config),reason,current||null]);
 const revision=inserted.rows[0].revision;
 await client.query("INSERT INTO platform_config.active_revision(singleton,revision) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET revision=EXCLUDED.revision",[revision]);
 await client.query("COMMIT");
 console.log(JSON.stringify({revision:Number(revision),previousRevision:current,environment:"validation"}));
}catch(e){await client.query("ROLLBACK");throw e;}
finally{await client.end();}
