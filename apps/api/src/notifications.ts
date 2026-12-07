import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {NOTIFICATION_VERSION,isNotificationInbox,isNotificationMutation,isNotificationReceipt,parseNotificationCursor,parseNotificationQuery} from "../../../packages/platform-contract/notifications.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerNotifications(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const error=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"NOTIFICATION_FORBIDDEN"):c==="40001"?fail(q,r,409,"NOTIFICATION_CONFLICT"):c==="22023"||c==="22007"||c==="22008"?fail(q,r,400,"INVALID_NOTIFICATION"):fail(q,r,503,"NOTIFICATION_UNAVAILABLE");};
 app.get("/member/notifications",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const f=parseNotificationQuery(q.query);if(!f)return fail(q,r,400,"INVALID_QUERY");
  try{const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const cur=parseNotificationCursor(f.cursor);
   const v=(await pool.query("SELECT platform_notifications.inbox($1,$2,$3,$4,$5,$6) AS result",[x.identity.id,x.sessionId,f.filter,f.limit,cur?.at??null,cur?.id??null])).rows[0].result;
   const result={schemaVersion:NOTIFICATION_VERSION,generation:GENERATION,scope:"self",...v,query:f};if(!isNotificationInbox(result,f))throw Error("notification contract mismatch");return result;
  }catch(e){return error(e,q,r);}
 });
 app.post("/member/notifications",async(q,r)=>{
  r.header("cache-control","private, no-store");
  if(!isNotificationMutation(q.body))return fail(q,r,400,"INVALID_NOTIFICATION");
  try{const x=await actor(q,true);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const v=(await pool.query("SELECT platform_notifications.mutate($1,$2,$3::jsonb) AS result",[x.identity.id,x.sessionId,JSON.stringify(q.body)])).rows[0].result;if(!isNotificationReceipt(v)||q.body.action!=="readAll"&&v.changed>q.body.ids.length)throw Error("notification receipt mismatch");return v;}catch(e){return error(e,q,r);}
 });
}
