import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {isHomeMutation,isWorkflowSnapshot,isMutationReceipt} from "../../../packages/platform-contract/home-workflow.ts";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {communicationContext} from "./communication.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerHomeWorkflow(a:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const handled=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{
  const code=(e as {code?:string})?.code;
  if(code==="42501")return fail(q,r,403,"WORKFLOW_FORBIDDEN");
  if(code==="40001"||code==="23505")return fail(q,r,409,"VERSION_OR_STATE_CONFLICT");
  if(code==="P0002")return fail(q,r,404,"DRAFT_UNAVAILABLE");
  if(code==="22023"||code==="23514")return fail(q,r,400,"INVALID_WORKFLOW_INPUT");
  return fail(q,r,503,"WORKFLOW_UNAVAILABLE");
 };
 a.get("/home-workflow",async(q,r)=>{
  const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
  try{
   const v=(await pool.query("SELECT home_workflow.list_home($1,$2) AS result",[x.identity.id,x.sessionId])).rows[0].result;
   const response={...v,identity:x.identity,context:communicationContext(x.sessionId)};if(!isWorkflowSnapshot(response))throw Error("workflow contract mismatch");return response;
  }catch(e){return handled(e,q,r);}
 });
 a.post("/home-workflow",async(q,r)=>{
  if(!isHomeMutation(q.body))return fail(q,r,400,"INVALID_WORKFLOW_INPUT");
  const b=q.body;
  try{
   const bound=await actor(q,false);if(!bound)return fail(q,r,401,"AUTH_REQUIRED");
   if(b.context!==communicationContext(bound.sessionId))return fail(q,r,409,"SESSION_CHANGED");
   const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   if(x.identity.id!==bound.identity.id||x.sessionId!==bound.sessionId)return fail(q,r,409,"SESSION_CHANGED");
   const v=(await pool.query("SELECT home_workflow.apply_home($1,$2,$3,$4,$5,$6::jsonb,$7,$8) AS result",[x.identity.id,x.sessionId,b.id,b.expectedVersion,b.action,b.edit?JSON.stringify(b.edit):null,b.note,q.id])).rows[0].result;
   if(!isMutationReceipt(v))throw Error("workflow result mismatch");return v;
  }catch(e){return handled(e,q,r);}
 });
}
