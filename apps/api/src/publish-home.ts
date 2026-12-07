import pg from "pg";
import {readFile} from "node:fs/promises";
import {isHomeConfig} from "../../../packages/platform-contract/home.ts";
const [file,expected,reason]=process.argv.slice(2);
if(!file||!/^\d+$/.test(expected??"")||!reason||reason.length>200)throw Error("usage: publish-home FILE EXPECTED_REVISION REASON");
const n=Number(expected);if(!Number.isSafeInteger(n))throw Error("invalid revision");
const config:unknown=JSON.parse(await readFile(file,"utf8"));
if(!isHomeConfig(config))throw Error("homepage configuration schema rejected");
if(process.env.CONFIG_PUBLISH_ENV!=="isolated-rebuild-20261206-1820"||process.env.DB_HOST!=="status-db")throw Error("isolated target required");
const password=(await readFile("/run/secrets/owner-password","utf8")).trim();
const c=new pg.Client({host:"status-db",port:5432,database:"pinu_status",user:"pinu_owner",password,connectionTimeoutMillis:2500,statement_timeout:4000});
await c.connect();
try{await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(2006120703)");
 const x=await c.query("SELECT revision FROM platform_home.active_revision WHERE singleton FOR UPDATE");
 const prior=Number(x.rows[0]?.revision??0);if(prior!==n)throw Error("active homepage revision conflict");
 const r=await c.query("INSERT INTO platform_home.revisions(config,reason,previous_revision) VALUES($1::jsonb,$2,$3) RETURNING revision",[JSON.stringify(config),reason,prior||null]);
 const revision=r.rows[0].revision;await c.query("INSERT INTO platform_home.active_revision(singleton,revision) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET revision=EXCLUDED.revision",[revision]);
 await c.query("COMMIT");console.log(JSON.stringify({revision:Number(revision),previousRevision:prior,environment:"validation"}));
}catch(e){await c.query("ROLLBACK");throw e;}finally{await c.end();}
