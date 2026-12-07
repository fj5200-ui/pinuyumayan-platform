import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {parseSocialQuery,isSocialEnvelope,isSocialMutation,isSocialReceipt} from "../../../packages/platform-contract/social.ts";
import {communicationContext} from "./communication.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerSocial(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const error=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"FORBIDDEN"):c==="P0002"?fail(q,r,404,"SOCIAL_UNAVAILABLE"):["40001","40P01","23505"].includes(c??"")?fail(q,r,409,"SOCIAL_CONFLICT"):c==="54000"?fail(q,r,429,"TRY_LATER"):["22023","22P02","22003","22007","23514"].includes(c??"")?fail(q,r,400,"INVALID_INPUT"):fail(q,r,503,"SOCIAL_UNAVAILABLE");};
 app.get("/member/social",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const f=parseSocialQuery(q.query);if(!f)return fail(q,r,400,"INVALID_QUERY");
  try{const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const data=(await pool.query("SELECT platform_social.read($1,$2,$3::jsonb) AS result",[x.identity.id,x.sessionId,JSON.stringify(f)])).rows[0].result;
   const v={schemaVersion:"1.0.0",generation:GENERATION,scope:"self",context:communicationContext(x.sessionId),view:f.view,data};if(!isSocialEnvelope(v,f))throw Error("social contract mismatch");return v;
  }catch(e){return error(e,q,r);}
 });
 app.post("/member/social",async(q,r)=>{
  r.header("cache-control","private, no-store");if(!isSocialMutation(q.body))return fail(q,r,400,"INVALID_INPUT");
  try{const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const m=q.body;if(m.context!==communicationContext(x.sessionId))return fail(q,r,409,"SESSION_CHANGED");
   const {context,...b}=m;const data=(await pool.query("SELECT platform_social.mutate($1,$2,$3::jsonb) AS result",[x.identity.id,x.sessionId,JSON.stringify(b)])).rows[0].result;
   const v={schemaVersion:"1.0.0",generation:GENERATION,scope:"self",context,action:m.action,...data};if(!isSocialReceipt(v,m))throw Error("social receipt mismatch");return v;
  }catch(e){return error(e,q,r);}
 });
}
