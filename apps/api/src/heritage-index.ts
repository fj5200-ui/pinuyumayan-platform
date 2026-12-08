import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {HERITAGE_INDEX_VERSION,parseHeritageIndexQuery,isHeritageIndexResult,isHeritagePublicationBadges,isBadgeCode,isHeritageId,isBadgeAdminList,isBadgeGrantResult} from "../../../packages/platform-contract/heritage-index.ts";
import {allows} from "../../../packages/platform-contract/identity.ts";
import type {Grant} from "../../../packages/platform-contract/identity.ts";

// eng-30-03 官方標章與跨來源資料索引服務。
// 公開面：/heritage/index、/heritage/publications/:id/badges — 讀取一律落在 SQL 端
// platform_heritage.public_index／public_badges（security definer，基於 public_items 既有
// 核准/可視 fail-closed 閘門）；本層僅轉發白名單查詢並做契約驗證，驗證失敗即 503。
// 管理面：/heritage/admin/badges* — 需要 system-operator(system) 授權與 totp/passkey 等級，
// SQL 端再以 transaction-local require_admin 二次驗證（吸收 r58-safety 032 修正）。
type Actor={identity:{id:string;level:"password"|"totp"|"passkey";grants:Grant[]};sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>void;
type Audit=(db:Pick<pg.Pool,"query">,event:string,req:FastifyRequest,account:string|null,session:string|null)=>Promise<void>;
const fail:Fail=(q,r,status,code)=>r.code(status).send({code,requestId:q.id});

const INDEX_SQL="SELECT platform_heritage.public_index($1) AS result";
const BADGES_SQL="SELECT platform_heritage.public_badges($1) AS result";

function toPayload(raw:unknown):unknown{
 if(typeof raw!=="object"||raw===null)return raw;
 const r=raw as Record<string,unknown>;
 return r.result!==undefined?r.result:raw;
}
export function registerHeritageIndex(app:FastifyInstance,pool:pg.Pool){
 app.get("/heritage/index",async(req,reply)=>{
  reply.header("cache-control","public, max-age=60, must-revalidate");
  const raw=typeof req.query==="object"&&req.query!==null?req.query as Record<string,unknown>:{};
  const query=parseHeritageIndexQuery({...raw,cursor:raw.cursor});
  if(!query)return fail(req,reply,400,"INVALID_QUERY");
  const payload={kind:query.kind,category:query.category,limit:query.limit,
   ...(query.afterAt&&query.afterId?{afterAt:query.afterAt.toISOString(),afterId:query.afterId}:{})};
  try{
   const res=await pool.query(INDEX_SQL,[JSON.stringify(payload)]);
   const result=toPayload(res.rows[0]?.result) as unknown;
   if(typeof result!=="object"||result===null)throw Error("invalid heritage index result");
   const withMeta={...(result as Record<string,unknown>),schemaVersion:HERITAGE_INDEX_VERSION,generation:GENERATION};
   if(!isHeritageIndexResult(withMeta))throw Error("invalid heritage index result");
   return withMeta;
  }catch{
   return reply.header("cache-control","no-store").code(503).send({code:"HERITAGE_INDEX_UNAVAILABLE",requestId:req.id});
  }
 });
 app.get("/heritage/publications/:id/badges",async(req,reply)=>{
  reply.header("cache-control","public, max-age=60, must-revalidate");
  const {id}=req.params as {id:string};
  if(!isHeritageId(id))return fail(req,reply,400,"INVALID_INPUT");
  try{
   const res=await pool.query(BADGES_SQL,[id]);
   const result=toPayload(res.rows[0]?.result) as unknown;
   const withMeta={...(typeof result==="object"&&result!==null?(result as Record<string,unknown>):{badges:[]}),schemaVersion:HERITAGE_INDEX_VERSION,generation:GENERATION,publicationId:id};
   if(!isHeritagePublicationBadges(withMeta))throw Error("invalid badges result");
   return withMeta;
  }catch{
   return reply.header("cache-control","no-store").code(503).send({code:"HERITAGE_INDEX_UNAVAILABLE",requestId:req.id});
  }
 });
}

function dbError(q:FastifyRequest,r:FastifyReply,e:unknown){
 const msg=e instanceof Error?e.message:"";
 if(msg==="admin required")return fail(q,r,403,"FORBIDDEN");
 if(msg==="badge grant required")return fail(q,r,404,"NOT_FOUND");
 if(msg==="duplicate badge code"||msg==="duplicate badge grant")return fail(q,r,409,"CONFLICT");
 if(msg==="invalid badge code"||msg==="invalid badge label"||msg==="invalid badge description"||msg==="invalid badge grant input"||msg==="invalid note"||msg==="limit out of range"||msg==="invalid reason")return fail(q,r,400,"INVALID_INPUT");
 if(msg==="badge required"||msg==="badge inactive"||msg==="badge grant requires approved publication")return fail(q,r,409,"CONFLICT");
 throw e;
}

export function registerHeritageBadgeAdmin(app:FastifyInstance,pool:pg.Pool,actor:(req:FastifyRequest)=>Promise<Actor|null>,audit:Audit):void{
 const gate=async(q:FastifyRequest,r:FastifyReply):Promise<Actor|null>=>{
  const x=await actor(q);
  if(!x)return fail(q,r,401,"AUTH_REQUIRED") as unknown as null;
  if(!allows(x.identity.grants,x.identity.level,"cms.system.read","system"))return fail(q,r,403,"FORBIDDEN") as unknown as null;
  return x;
 };
 app.post("/heritage/admin/badges",async(q,r)=>{
  const x=await gate(q,r);if(!x)return;
  const b=typeof q.body==="object"&&q.body!==null?q.body as Record<string,unknown>:{};
  if(!isBadgeCode(b.code)||typeof b.label!=="string"||b.label.length<1||b.label.length>120||typeof b.description!=="string"||b.description.length>500)return fail(q,r,400,"INVALID_INPUT");
  try{
   const res=await pool.query("SELECT platform_heritage.create_badge($1,$2,$3,$4,$5,$6) AS result",[x.identity.id,x.sessionId,b.code,b.label,b.description,q.id]);
   const created=toPayload(res.rows[0]?.result) as Record<string,unknown>;
   if(created?.ok!==true||typeof created.id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(created.id))throw Error("invalid create result");
   await audit(pool,"badge_created",q,x.identity.id,x.sessionId);
   return created;
  }catch(e){return dbError(q,r,e);}
 });
 app.get("/heritage/admin/badges",async(q,r)=>{
  const x=await gate(q,r);if(!x)return;
  const f=q.query as Record<string,string|undefined>;
  const limit=Number(f.limit??"20");
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)return fail(q,r,400,"INVALID_INPUT");
  const active=f.active===undefined?null:f.active==="true"?true:f.active==="false"?false:null;
  if(f.active!==undefined&&active===null)return fail(q,r,400,"INVALID_INPUT");
  let afterAt:string|null=null,afterId:string|null=null;
  if(f.cursor!==undefined){
   try{
    const raw=JSON.parse(Buffer.from(f.cursor,"base64url").toString("utf8")) as Record<string,unknown>;
    if(typeof raw.at!=="string"||typeof raw.id!=="string")throw Error("cursor");
    if(!Number.isFinite(Date.parse(raw.at))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(raw.id))throw Error("cursor");
    afterAt=raw.at;afterId=raw.id;
   }catch{return fail(q,r,400,"INVALID_CURSOR");}
  }
  try{
   const res=await pool.query("SELECT platform_heritage.list_badges($1,$2,$3,$4,$5::timestamptz,$6::uuid,$7) AS result",[x.identity.id,x.sessionId,active,limit,afterAt,afterId,q.id]);
   const list=toPayload(res.rows[0]?.result) as unknown;
   if(!isBadgeAdminList(list))throw Error("invalid badge list");
   return list;
  }catch(e){return dbError(q,r,e);}
 });
 app.post("/heritage/admin/badges/:badgeId/grants",async(q,r)=>{
  const x=await gate(q,r);if(!x)return;
  const {badgeId}=q.params as {badgeId:string};
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(badgeId))return fail(q,r,400,"INVALID_INPUT");
  const b=typeof q.body==="object"&&q.body!==null?q.body as Record<string,unknown>:{};
  if(!isHeritageId(String(b.publicationId??"")))return fail(q,r,400,"INVALID_INPUT");
  const note=typeof b.note==="string"?b.note:null;
  if(note!==null&&(note.length<1||note.length>300))return fail(q,r,400,"INVALID_INPUT");
  try{
   const res=await pool.query("SELECT platform_heritage.grant_badge($1,$2,$3::uuid,$4,$5,$6) AS result",[x.identity.id,x.sessionId,badgeId,b.publicationId,note,q.id]);
   const granted=toPayload(res.rows[0]?.result) as unknown;
   if(!isBadgeGrantResult(granted))throw Error("invalid grant result");
   await audit(pool,"badge_granted",q,x.identity.id,x.sessionId);
   return granted;
  }catch(e){return dbError(q,r,e);}
 });
 app.post("/heritage/admin/badge-grants/:grantId/revoke",async(q,r)=>{
  const x=await gate(q,r);if(!x)return;
  const {grantId}=q.params as {grantId:string};
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(grantId))return fail(q,r,400,"INVALID_INPUT");
  const b=typeof q.body==="object"&&q.body!==null?q.body as Record<string,unknown>:{};
  if(typeof b.reason!=="string"||b.reason.length<1||b.reason.length>300)return fail(q,r,400,"INVALID_INPUT");
  try{
   const res=await pool.query("SELECT platform_heritage.revoke_badge($1,$2,$3::uuid,$4,$5) AS result",[x.identity.id,x.sessionId,grantId,b.reason,q.id]);
   const revoked=toPayload(res.rows[0]?.result) as Record<string,unknown>;
   if(revoked?.ok!==true)throw Error("invalid revoke result");
   await audit(pool,"badge_revoked",q,x.identity.id,x.sessionId);
   return revoked;
  }catch(e){return dbError(q,r,e);}
 });
}
