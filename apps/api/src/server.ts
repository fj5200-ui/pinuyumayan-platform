import {registerKnowledgePublic} from "./knowledge.ts";
import Fastify from "fastify";
import pg from "pg";
import {readFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {GENERATION,CONTRACT_VERSION,statusSchema,snapshotFromRows,type ServiceState,type Detail} from "../../../packages/platform-contract/status.ts";
import {CONFIG_VERSION,isPublicConfig,configETag,publishedConfigSchema} from "../../../packages/platform-contract/config.ts";
import {HOME_VERSION,isHomeConfig,isPublicHeroAsset,homeSnapshotSchema} from "../../../packages/platform-contract/home.ts";
import {installIdentity} from "./identity.ts";
import {registerMediaValidation} from "./media-validation.ts";
import {registerLanguage} from "./language.ts";
import {registerContentPublic} from "./content-public.ts";
import {apiErrorSchema} from "../../../packages/platform-contract/errors.ts";
import {registerHeritage} from "./heritage.ts";
import {registerSearch} from "./search.ts";
import {registerPublicProfiles} from "./member.ts";
const app=Fastify({logger:false,genReqId:()=>randomUUID(),requestIdHeader:false,bodyLimit:65536});
const password=(await readFile(process.env.DB_PASSWORD_FILE??"/run/secrets/status-db-password","utf8")).trim();
const pool=new pg.Pool({host:process.env.DB_HOST??"status-db",port:5432,database:"pinu_status",user:"status_reader_writer",password,max:4,connectionTimeoutMillis:2500,statement_timeout:2500});
const webProbe=process.env.WEB_READINESS_URL;
if(!webProbe)throw Error("WEB_READINESS_URL is required for validation");
const parsedProbe=new URL(webProbe);
if(parsedProbe.protocol!=="http:"||parsedProbe.pathname!=="/api/healthz"||parsedProbe.username||parsedProbe.password||parsedProbe.search||parsedProbe.hash)throw Error("invalid readiness endpoint");
let probing=false;
async function sample(){
 if(probing)return;probing=true;
 let state:ServiceState="unknown",detail:Detail="invalid_evidence";
 try{
  const r=await fetch(webProbe!,{redirect:"error",signal:AbortSignal.timeout(2500),headers:{accept:"application/json"}});
  if(r.ok){
   const text=await r.text();if(text.length>2048)throw Error("invalid evidence");
   const j=JSON.parse(text);
   if(j.generation===GENERATION&&j.service==="web"&&j.ready===true){state="operational";detail="readiness_passed";}
  }else if(r.status===503){state="outage";detail="readiness_failed";}
 }catch{state="unknown";detail="invalid_evidence";}
 try{await pool.query("INSERT INTO monitoring.service_observations(service_id,state,detail) VALUES($1,$2,$3)",["web",state,detail]);}
 catch{console.error("monitor sample could not be persisted");}
 finally{probing=false;}
}
app.addHook("onRequest",async(req,reply)=>{reply.header("x-request-id",req.id).header("cache-control","no-store").header("x-content-type-options","nosniff");});
app.setErrorHandler((_err,req,reply)=>reply.code(503).send({code:"STATUS_UNAVAILABLE",requestId:req.id}));
app.setNotFoundHandler((req,reply)=>reply.code(404).send({code:"NOT_FOUND",requestId:req.id}));
app.get("/healthz",async(_req,reply)=>{
 try{await pool.query("SELECT 1");return {ready:true,generation:GENERATION,service:"status-api",contractVersion:CONTRACT_VERSION};}
 catch{return reply.code(503).send({ready:false,generation:GENERATION,service:"status-api",contractVersion:CONTRACT_VERSION});}
});
app.get("/api/v1/service-status",{schema:{response:{200:statusSchema,503:apiErrorSchema}}},async()=>{
 const r=await pool.query('SELECT DISTINCT ON (service_id) service_id AS id,state,checked_at AS "checkedAt",detail FROM monitoring.service_observations ORDER BY service_id,checked_at DESC,observation_id DESC');
 return snapshotFromRows(r.rows);
});
app.get("/api/v1/config/public",{schema:{response:{200:publishedConfigSchema,304:{type:"null"},503:apiErrorSchema}}},async(req,reply)=>{
 try{
  const r=await pool.query("SELECT revision,config,published_at FROM platform_config.public_active");
  if(r.rowCount!==1)throw Error("no active configuration");
  const row=r.rows[0],revision=Number(row.revision);
  if(!Number.isSafeInteger(revision)||revision<1||!isPublicConfig(row.config))throw Error("invalid published configuration");
  const etag=configETag(revision);
  reply.header("etag",etag).header("cache-control","public, max-age=0, must-revalidate");
  if(req.headers["if-none-match"]?.split(",").map(x=>x.trim()).includes(etag))return reply.code(304).send();
  return {schemaVersion:CONFIG_VERSION,generation:GENERATION,revision,publishedAt:row.published_at.toISOString(),config:row.config};
 }catch{return reply.header("cache-control","no-store").code(503).send({code:"CONFIG_UNAVAILABLE",requestId:req.id});}
});
app.get("/api/v1/home/public",{schema:{response:{200:homeSnapshotSchema,503:apiErrorSchema}}},async(req,reply)=>{
 try{
  const r=await pool.query("SELECT revision,config,published_at FROM platform_home.public_active");
  if(r.rowCount!==1)throw Error("no active home configuration");
  const row=r.rows[0],revision=Number(row.revision);
  if(!Number.isSafeInteger(revision)||revision<1||!isHomeConfig(row.config))throw Error("invalid home configuration");
  const a=await pool.query("SELECT id,title,alt,credit,sha256,mime FROM platform_home.public_hero_assets ORDER BY position,id LIMIT 12");
  if(!a.rows.every(isPublicHeroAsset))throw Error("invalid public asset metadata");
  return {schemaVersion:HOME_VERSION,generation:GENERATION,revision,publishedAt:row.published_at.toISOString(),config:row.config,assets:a.rows};
 }catch{return reply.code(503).send({code:"HOME_UNAVAILABLE",requestId:req.id});}
});
registerMediaValidation(app);
registerLanguage(app,pool);
registerContentPublic(app,pool);
registerKnowledgePublic(app,pool);
registerHeritage(app,pool);
registerSearch(app,pool);
registerPublicProfiles(app,pool);
await installIdentity(app,pool);
await pool.query("SELECT 1");
await app.listen({host:"0.0.0.0",port:4281});
void sample();
const timer=setInterval(()=>void sample(),30000);timer.unref();
async function close(){clearInterval(timer);await app.close();await pool.end();process.exit(0);}
process.once("SIGTERM",()=>void close());process.once("SIGINT",()=>void close());
