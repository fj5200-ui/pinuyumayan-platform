import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {createHash} from "node:crypto";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {parseCommunicationQuery,isCommunicationEnvelope,isCommunicationMutation,isCommunicationReceipt} from "../../../packages/platform-contract/communication.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export const communicationContext=(id:string)=>createHash("sha256").update("pinu-communication-session-v1:"+id).digest("hex");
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
   const {context,...b}=m;const data=(await pool.query("SELECT platform_communication.mutate($1,$2,$3::jsonb) AS result",[x.identity.id,x.sessionId,JSON.stringify(b)])).rows[0].result;
   const value={schemaVersion:"1.0.0",generation:GENERATION,scope:"self",context,action:m.action,...data};if(!isCommunicationReceipt(value,m))throw Error("communication receipt");return value;
  }catch(e){return error(e,q,r);}
 });
}
