import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {isHomeMutation,isWorkflowSnapshot,isMutationReceipt,isHomeRevisionPage,isHomeRestoreInput,parseHomeRevisionQuery} from "../../../packages/platform-contract/home-workflow.ts";
import {isHomeConfig} from "../../../packages/platform-contract/home.ts";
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
 async function boundActor(q:FastifyRequest,r:FastifyReply,context:string){
  const bound=await actor(q,false);
  if(!bound){fail(q,r,401,"AUTH_REQUIRED");return null;}
  if(context!==communicationContext(bound.sessionId)){fail(q,r,409,"SESSION_CHANGED");return null;}
  const current=await actor(q);
  if(!current){fail(q,r,401,"AUTH_REQUIRED");return null;}
  if(current.identity.id!==bound.identity.id||current.sessionId!==bound.sessionId){fail(q,r,409,"SESSION_CHANGED");return null;}
  return current;
 }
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
   const x=await boundActor(q,r,b.context);if(!x)return;
   const v=(await pool.query("SELECT home_workflow.apply_home($1,$2,$3,$4,$5,$6::jsonb,$7,$8) AS result",[x.identity.id,x.sessionId,b.id,b.expectedVersion,b.action,b.edit?JSON.stringify(b.edit):null,b.note,q.id])).rows[0].result;
   if(!isMutationReceipt(v))throw Error("workflow result mismatch");return v;
  }catch(e){return handled(e,q,r);}
 });
 a.get("/home-workflow/revisions",async(q,r)=>{
  const input=parseHomeRevisionQuery(q.query);
  if(!input)return fail(q,r,400,"INVALID_WORKFLOW_INPUT");
  try{
   const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const row=(await pool.query("SELECT home_workflow.list_home_revisions($1,$2,$3) AS result",
    [x.identity.id,x.sessionId,input.before])).rows[0].result;
   const result={...row,context:communicationContext(x.sessionId)};
   const before=input.before;
   if(!isHomeRevisionPage(result)||(before!==null&&result.items.some(item=>item.revision>=before)))throw Error("revision page mismatch");
   return result;
  }catch(e){return handled(e,q,r);}
 });
 a.post("/home-workflow/revisions",async(q,r)=>{
  if(!isHomeRestoreInput(q.body))return fail(q,r,400,"INVALID_WORKFLOW_INPUT");
  const input=q.body;
  try{
   const x=await boundActor(q,r,input.context);if(!x)return;
   const actorArgs=[x.identity.id,x.sessionId];
   const source=(await pool.query("SELECT home_workflow.read_restore_source($1,$2,$3) AS result",
    [...actorArgs,input.sourceRevision])).rows[0].result;
   if(source===null)return fail(q,r,404,"DRAFT_UNAVAILABLE");
   if(!isHomeConfig(source))return fail(q,r,409,"VERSION_OR_STATE_CONFLICT");
   const result=(await pool.query("SELECT home_workflow.create_restore_draft($1,$2,$3,$4,$5,$6,$7,$8::jsonb) AS result",
    [...actorArgs,input.id,input.activeRevision,input.sourceRevision,input.note,q.id,JSON.stringify(source)])).rows[0].result;
   if(!isMutationReceipt(result)||result.id!==input.id||result.state!=="draft"||result.version!==1||result.publishedRevision!==null)throw Error("restore receipt mismatch");
   return result;
  }catch(e){return handled(e,q,r);}
 });
}
