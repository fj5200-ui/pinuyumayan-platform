// 管理端角色、資源範圍與會員管理端點（eng-14-04）。
// 全部位於 BFF 鍵保護的 /api/v1/identity 前綴下，並額外要求 system-operator(system) 授權
// 與 totp/passkey 登入等級（沿用 allows() 的 cms.system.read 判定）。
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {allows,isUuid,isAdminMemberActiveInput,isAdminRoleAssignInput,isAdminMemberList,isAdminMemberDetail,isAdminAuditList} from "../../../packages/platform-contract/identity.ts";
import type {Grant} from "../../../packages/platform-contract/identity.ts";
type Actor={identity:{id:string;level:"password"|"totp"|"passkey";grants:Grant[]};sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>void;
type Audit=(db:Pick<pg.Pool,"query">,event:string,req:FastifyRequest,account:string|null,session:string|null)=>Promise<void>;
const fail:Fail=(q,r,status,code)=>r.code(status).send({code,requestId:q.id});
const norm=(v:string|null|undefined)=>v===null||v===undefined?null:new Date(v).toISOString();
const cursorEncode=(at:string,id:string)=>Buffer.from(JSON.stringify({at,id}),"utf8").toString("base64url");
const cursorIdEncode=(id:number)=>Buffer.from(JSON.stringify({id}),"utf8").toString("base64url");
function cursorDecode(v:string):{at?:string;id?:string;num?:number}{
 if(v.length>128||!/^[A-Za-z0-9_-]+$/.test(v))throw Error("cursor");
 const raw=JSON.parse(Buffer.from(v,"base64url").toString("utf8")) as Record<string,unknown>;
 if(typeof raw!=="object"||raw===null)throw Error("cursor");
 if(typeof raw.at==="string"&&typeof raw.id==="string"){if(!Number.isFinite(Date.parse(raw.at)))throw Error("cursor");return {at:raw.at,id:raw.id};}
 if(typeof raw.id==="number"&&Number.isSafeInteger(raw.id)){return {num:raw.id};}
 throw Error("cursor");
}
async function admin(pool:pg.Pool,q:FastifyRequest,r:FastifyReply,actor:(req:FastifyRequest)=>Promise<Actor|null>,fail:Fail):Promise<Actor|null>{
 const x=await actor(q);
 if(!x)return fail(q,r,401,"AUTH_REQUIRED") as unknown as null;
 if(!allows(x.identity.grants,x.identity.level,"cms.system.read","system"))return fail(q,r,403,"FORBIDDEN") as unknown as null;
 return x;
}
function dbError(q:FastifyRequest,r:FastifyReply,e:unknown){
 const msg=e instanceof Error?e.message:"";
 if(msg==="admin required"||msg==="member required"||msg==="grant required")return fail(q,r,403,"FORBIDDEN");
 if(msg==="self modification denied"||msg==="base membership immutable"||msg==="duplicate grant")return fail(q,r,409,"CONFLICT");
 if(msg==="limit out of range"||msg==="role scope mismatch"||msg==="expires out of range"||msg==="reason out of range")return fail(q,r,400,"INVALID_INPUT");
 throw e;
}
export function registerIdentityAdmin(app:FastifyInstance,pool:pg.Pool,actor:(req:FastifyRequest)=>Promise<Actor|null>,fail:Fail,audit:Audit):void{
 app.get("/admin/members",async(q,r)=>{
  const x=await admin(pool,q,r,actor,fail);if(!x)return;
  const f=q.query as Record<string,string|undefined>;
  const limit=Number(f.limit??"20");
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)return fail(q,r,400,"INVALID_INPUT");
  const role=f.role??null;
  if(role!==null&&!["member","content-editor","content-reviewer","content-publisher","system-operator","support-agent"].includes(role))return fail(q,r,400,"INVALID_INPUT");
  const active=f.active===undefined?null:f.active==="true"?true:f.active==="false"?false:null;
  if(f.active!==undefined&&active===null)return fail(q,r,400,"INVALID_INPUT");
  const term=f.q===undefined?null:f.q.slice(0,60);
  if(term!==null&&(term.length<1||/[%_\\]/.test(term)))return fail(q,r,400,"INVALID_INPUT");
  let afterAt:string|null=null,afterId:string|null=null;
  if(f.cursor!==undefined){try{const c=cursorDecode(f.cursor);afterAt=c.at??null;afterId=c.id??null;}catch{return fail(q,r,400,"INVALID_CURSOR");}}
  try{
   const v=(await pool.query("SELECT platform_identity_admin.list_members($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::uuid,$9) AS result",[x.identity.id,x.sessionId,term,role,active,limit,afterAt,afterId,q.id])).rows[0].result;
   const nextCursor=v.nextAt&&v.nextId?cursorEncode(v.nextAt,v.nextId):null;
   const receipt={schemaVersion:"1.0.0" as const,generation:GENERATION,members:v.members,nextCursor};
   if(!isAdminMemberList(receipt))throw Error("admin member list contract mismatch");
   return receipt;
  }catch(e){return dbError(q,r,e);}
 });
 app.get("/admin/members/:id",async(q,r)=>{
  const x=await admin(pool,q,r,actor,fail);if(!x)return;
  const {id}=q.params as {id:string};
  if(!isUuid(id))return fail(q,r,404,"NOT_FOUND");
  try{
   const v=(await pool.query("SELECT platform_identity_admin.get_member_detail($1,$2,$3::uuid,$4) AS result",[x.identity.id,x.sessionId,id,q.id])).rows[0].result;
   const receipt={schemaVersion:"1.0.0" as const,generation:GENERATION,
    member:{...v.member,createdAt:norm(v.member.createdAt) as string},
    recentAudit:v.recentAudit.map((a:{event:string;at:string})=>({event:a.event,at:norm(a.at) as string}))};
   if(!isAdminMemberDetail(receipt))throw Error("admin member detail contract mismatch");
   return receipt;
  }catch(e){return dbError(q,r,e);}
 });
 app.post("/admin/members/:id/active",async(q,r)=>{
  const x=await admin(pool,q,r,actor,fail);if(!x)return;
  const {id}=q.params as {id:string};
  if(!isUuid(id))return fail(q,r,404,"NOT_FOUND");
  if(!isAdminMemberActiveInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  try{
   const v=(await pool.query("SELECT platform_identity_admin.set_member_active($1,$2,$3::uuid,$4,$5,$6) AS result",[x.identity.id,x.sessionId,id,q.body.active,q.body.reason,q.id])).rows[0].result;
   await audit(pool,q.body.active?"member_restored":"member_suspended",q,id,x.sessionId);
   return {...v,schemaVersion:"1.0.0" as const,generation:GENERATION};
  }catch(e){return dbError(q,r,e);}
 });
 app.post("/admin/members/:id/roles",async(q,r)=>{
  const x=await admin(pool,q,r,actor,fail);if(!x)return;
  const {id}=q.params as {id:string};
  if(!isUuid(id))return fail(q,r,404,"NOT_FOUND");
  if(!isAdminRoleAssignInput(q.body))return fail(q,r,400,"INVALID_INPUT");
  const b=q.body as {role:string;scope:string;expiresInDays?:number};
  try{
   const v=(await pool.query("SELECT platform_identity_admin.assign_role($1,$2,$3::uuid,$4,$5,$6,$7) AS result",[x.identity.id,x.sessionId,id,b.role,b.scope,b.expiresInDays??null,q.id])).rows[0].result;
   await audit(pool,"role_assigned",q,id,x.sessionId);
   return {...v,schemaVersion:"1.0.0" as const,generation:GENERATION};
  }catch(e){return dbError(q,r,e);}
 });
 app.delete("/admin/members/:id/roles/:grantId",async(q,r)=>{
  const x=await admin(pool,q,r,actor,fail);if(!x)return;
  const {id,grantId}=q.params as {id:string;grantId:string};
  if(!isUuid(id)||!/^\d{1,18}$/.test(grantId))return fail(q,r,404,"NOT_FOUND");
  try{
   const v=(await pool.query("SELECT platform_identity_admin.revoke_role($1,$2,$3::uuid,$4::bigint,$5) AS result",[x.identity.id,x.sessionId,id,grantId,q.id])).rows[0].result;
   await audit(pool,"role_revoked",q,id,x.sessionId);
   return {...v,schemaVersion:"1.0.0" as const,generation:GENERATION};
  }catch(e){return dbError(q,r,e);}
 });
 app.get("/admin/audit",async(q,r)=>{
  const x=await admin(pool,q,r,actor,fail);if(!x)return;
  const f=q.query as Record<string,string|undefined>;
  const limit=Number(f.limit??"50");
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)return fail(q,r,400,"INVALID_INPUT");
  const event=f.event===undefined?null:f.event.slice(0,60);
  const member=f.member===undefined?null:f.member;
  if(member!==null&&!isUuid(member))return fail(q,r,400,"INVALID_INPUT");
  let after:number|null=null;
  if(f.cursor!==undefined){try{const c=cursorDecode(f.cursor);after=c.num??null;}catch{return fail(q,r,400,"INVALID_CURSOR");}}
  try{
   const v=(await pool.query("SELECT platform_identity_admin.admin_audit($1,$2,$3,$4::uuid,$5,$6,$7) AS result",[x.identity.id,x.sessionId,event,member,limit,after,q.id])).rows[0].result;
   const nextCursor=v.nextId?cursorIdEncode(v.nextId):null;
   const entries=v.entries.map((e:{id:number;event:string;accountId:string|null;sessionId:string|null;requestId:string;at:string})=>({...e,at:norm(e.at) as string}));
   const receipt={schemaVersion:"1.0.0" as const,generation:GENERATION,entries,nextCursor};
   if(!isAdminAuditList(receipt))throw Error("admin audit list contract mismatch");
   return receipt;
  }catch(e){return dbError(q,r,e);}
 });
}
