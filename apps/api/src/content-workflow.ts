import {communicationContext} from "./communication.ts";
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isKind,isMutation,isWorkflowResult,parseWorkflowQuery,STATES} from "../../../packages/platform-contract/content.ts";
import {isUuid,type Identity} from "../../../packages/platform-contract/identity.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerContentWorkflow(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const handle=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const code=(e as {code?:string})?.code;return code==="42501"?fail(q,r,403,"CONTENT_FORBIDDEN"):code==="40001"||code==="23505"?fail(q,r,409,"CONTENT_CONFLICT"):code==="P0002"?fail(q,r,404,"NOT_FOUND"):code==="22023"||code==="23514"||code==="23502"?fail(q,r,400,"INVALID_CONTENT"):fail(q,r,503,"CONTENT_UNAVAILABLE");};
 app.get("/content/:kind",async(req,reply)=>{
  const x=await actor(req);if(!x)return fail(req,reply,401,"AUTH_REQUIRED");const {kind}=req.params as {kind:string};if(!isKind(kind))return fail(req,reply,404,"NOT_FOUND");
  const q=parseWorkflowQuery(req.query);if(!q)return fail(req,reply,400,"INVALID_QUERY");
  try{const v=(await pool.query("SELECT platform_content.list_documents($1,$2,$3,$4,$5,$6::uuid) AS result",[x.identity.id,x.sessionId,kind,q.page,q.limit,q.id])).rows[0].result;const r={...v,identity:x.identity,kind,...(kind==="knowledge"?{context:communicationContext(x.sessionId)}:{}),schemaVersion:"1.0.0",generation:GENERATION};if(!isWorkflowResult(r))throw Error("invalid content workflow result");return r;}catch(e){return handle(e,req,reply);}
 });
 app.post("/content/:kind",async(req,reply)=>{
  const {kind}=req.params as {kind:string};
  const x=await actor(req,kind!=="knowledge");if(!x)return fail(req,reply,401,"AUTH_REQUIRED");
  if(!isKind(kind)||!isMutation(req.body)||req.body.kind!==kind)return fail(req,reply,400,"INVALID_CONTENT");
  const b=req.body;
  if(kind==="knowledge"){
   if(b.context!==communicationContext(x.sessionId))return fail(req,reply,409,"SESSION_CHANGED");
   const current=await actor(req,true);if(!current)return fail(req,reply,401,"AUTH_REQUIRED");
   if(current.identity.id!==x.identity.id||current.sessionId!==x.sessionId)return fail(req,reply,409,"SESSION_CHANGED");
  }

  try{const v=(await pool.query("SELECT platform_content.apply_document($1,$2,$3,$4,$5,$6,$7::jsonb,$8) AS result",[x.identity.id,x.sessionId,kind,b.id,b.expectedVersion,b.action,JSON.stringify(b),req.id])).rows[0].result;if(!v||!isUuid(v.id)||!Number.isSafeInteger(v.version)||!Number.isSafeInteger(v.revision)||!STATES.includes(v.state))throw Error("invalid mutation receipt");return v;}catch(e){return handle(e,req,reply);}
 });
}
