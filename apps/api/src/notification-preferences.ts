import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {isAttentionSnapshot,isAttentionUpdate} from "../../../packages/platform-contract/notification-preferences.ts";
import {communicationContext} from "./communication.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerNotificationPreferences(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const error=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"FORBIDDEN"):c==="40001"?fail(q,r,409,"PREFERENCE_CONFLICT"):c==="22023"||c==="23514"?fail(q,r,400,"INVALID_PREFERENCES"):fail(q,r,503,"PREFERENCES_UNAVAILABLE");};
 app.get("/member/notification-preferences",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(Object.keys((q.query??{}) as object).length)return fail(q,r,400,"INVALID_QUERY");
  try{const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const data=(await pool.query("SELECT platform_notifications.get_preferences($1,$2) AS result",[x.identity.id,x.sessionId])).rows[0].result;const v={...data,context:communicationContext(x.sessionId)};if(!isAttentionSnapshot(v))throw Error("preference contract mismatch");return v;}catch(e){return error(e,q,r);}
 });
 app.post("/member/notification-preferences",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isAttentionUpdate(q.body))return fail(q,r,400,"INVALID_PREFERENCES");
  try{
   // Reject another tab's stale draft before touching the current session or preference SQL.
   const before=await actor(q,false);if(!before)return fail(q,r,401,"AUTH_REQUIRED");const b=q.body;
   if(b.context!==communicationContext(before.sessionId))return fail(q,r,409,"SESSION_CHANGED");
   const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   if(x.identity.id!==before.identity.id||b.context!==communicationContext(x.sessionId))return fail(q,r,409,"SESSION_CHANGED");
   const data=(await pool.query("SELECT platform_notifications.save_preferences($1,$2,$3,$4::jsonb) AS result",[x.identity.id,x.sessionId,b.expectedVersion,JSON.stringify(b.preferences)])).rows[0].result;
   const v={...data,context:communicationContext(x.sessionId)};
   if(!isAttentionSnapshot(v)||v.version!==b.expectedVersion+1)throw Error("preference receipt mismatch");return v;
  }catch(e){return error(e,q,r);}
 });
}
