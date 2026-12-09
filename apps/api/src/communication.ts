import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {createHash} from "node:crypto";
import {isToken,type Identity} from "../../../packages/platform-contract/identity.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {parseCommunicationQuery,isCommunicationEnvelope,isCommunicationMutation,isCommunicationReceipt,type CommunicationMutation} from "../../../packages/platform-contract/communication.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export const communicationContext=(id:string)=>createHash("sha256").update("pinu-communication-session-v1:"+id).digest("hex");
// Audit only state changes; retries with the same clientId keep one mutation record.
// Event names identify the operation, never its message text, recipient or handle.
export function communicationAuditEvent(m:CommunicationMutation):string{
 switch(m.action){
  case "preferences":return "communication_preferences_updated";
  case "relationship":return {follow:"communication_followed",unfollow:"communication_unfollowed",block:"communication_blocked",unblock:"communication_unblocked"}[m.operation];
  case "start":return "communication_invitation_started";
  case "decide":return m.accept?"communication_invitation_accepted":"communication_invitation_declined";
  case "send":return "communication_message_saved";
  case "read":return "communication_read_updated";
 }
}
export function registerCommunication(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const error=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"FORBIDDEN"):c==="P0002"?fail(q,r,404,"COMMUNICATION_UNAVAILABLE"):c==="40001"||c==="40P01"?fail(q,r,409,"COMMUNICATION_CONFLICT"):c==="54000"?fail(q,r,429,"TRY_LATER"):["22023","22P02","22003","22007","23514"].includes(c??"")?fail(q,r,400,"INVALID_INPUT"):fail(q,r,503,"COMMUNICATION_UNAVAILABLE");};
 app.get("/member/communication",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const f=parseCommunicationQuery(q.query);if(!f)return fail(q,r,400,"INVALID_QUERY");
  try{const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const data=(await pool.query("SELECT platform_communication.read($1,$2,$3::jsonb) AS result",[x.identity.id,x.sessionId,JSON.stringify(f)])).rows[0].result;
   const value={schemaVersion:"1.0.0",generation:GENERATION,scope:"self",context:communicationContext(x.sessionId),view:f.view,data};if(!isCommunicationEnvelope(value,f))throw Error("communication contract");return value;
  }catch(e){return error(e,q,r);}
 });
 app.post("/member/communication",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isCommunicationMutation(q.body))return fail(q,r,400,"INVALID_INPUT");
  try{const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const m=q.body;if(m.context!==communicationContext(x.sessionId))return fail(q,r,409,"SESSION_CHANGED");
   const {context,...b}=m;
   const client=await pool.connect();
   try{
    await client.query("BEGIN");
    const data=(await client.query("SELECT platform_communication.mutate($1,$2,$3::jsonb) AS result",[x.identity.id,x.sessionId,JSON.stringify(b)])).rows[0].result;
    const value={schemaVersion:"1.0.0",generation:GENERATION,scope:"self",context,action:m.action,...data};
    if(!isCommunicationReceipt(value,m))throw Error("communication receipt");
    if(value.changed)await client.query("INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES($1,$2,$3,$4)",[communicationAuditEvent(m),x.identity.id,x.sessionId,q.id]);
    await client.query("COMMIT");
    return value;
   }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
  }catch(e){return error(e,q,r);}
 });
}

// Native resource scope accepts the same revocable identity session bearer. It does
// not accept browser ambient credentials and does not expose login or CMS routes.
// The generation header is a compatibility check, never an authentication proof.
export function registerNativeCommunication(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 app.addHook("onRequest",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(q.headers.cookie!==undefined||q.headers.origin!==undefined||["sec-fetch-site","sec-fetch-dest","sec-fetch-user"].some(h=>q.headers[h]!==undefined))return fail(q,r,403,"FORBIDDEN");
  const authorization=q.headers.authorization;
  if(typeof authorization!=="string"||!authorization.startsWith("Bearer ")||!isToken(authorization.slice(7)))return fail(q,r,401,"AUTH_REQUIRED");
  if(q.headers["x-pinu-generation"]!==GENERATION)return fail(q,r,409,"GENERATION_MISMATCH");
 });
 registerCommunication(app,pool,actor,fail);
}
