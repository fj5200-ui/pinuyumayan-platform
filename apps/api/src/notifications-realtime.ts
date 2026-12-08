// 站內通知即時輪詢、未讀計數與推播權杖端點（eng-17-01）。
// 輪詢採游標增量（升冪），前端以短間隔輪詢達成即時效果；推播權杖伺服器端 SHA-256，原始 token 不儲存。
import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {NOTIFICATION_VERSION,parseNotificationCursor,notificationCursor,isNotificationPoll,isUnreadCount,isPushTokenInput,isPushDeviceList,isPushReceipt,isPushRevokeReceipt,type NotificationPoll,type UnreadCount,type PushDeviceList,type PushReceipt,type PushRevokeReceipt} from "../../../packages/platform-contract/notifications.ts";
import {digest} from "./identity-crypto.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
const fail:Fail=(q,r,status,code)=>r.code(status).send({code,requestId:q.id});
const error=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"NOTIFICATION_FORBIDDEN"):c==="40001"?fail(q,r,409,"NOTIFICATION_CONFLICT"):c==="22023"||c==="22007"||c==="22008"?fail(q,r,400,"INVALID_NOTIFICATION"):fail(q,r,503,"NOTIFICATION_UNAVAILABLE");};
export function registerNotificationsRealtime(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail):void{
 app.get("/member/notifications/unread",async(q,r)=>{
  r.header("cache-control","private, no-store");
  try{
   const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const v=(await pool.query("SELECT platform_notifications.poll($1,$2,NULL::timestamptz,NULL::text,1) AS result",[x.identity.id,x.sessionId])).rows[0].result;
   const receipt:UnreadCount={schemaVersion:NOTIFICATION_VERSION,generation:GENERATION,scope:"self",unread:v.unread};
   if(!isUnreadCount(receipt))throw Error("unread count contract mismatch");
   return receipt;
  }catch(e){return error(e,q,r);}
 });
 app.get("/member/notifications/poll",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const f=q.query as Record<string,unknown>;
  if(!f||typeof f!=="object"||Array.isArray(f)||Object.keys(f).some(k=>k!=="limit"&&k!=="after"))return fail(q,r,400,"INVALID_QUERY");
  const rawLimit=f.limit??"20";
  if(typeof rawLimit!=="string"||!/^[1-9][0-9]?$/.test(rawLimit)||Number(rawLimit)>50)return fail(q,r,400,"INVALID_QUERY");
  const limit=Number(rawLimit);
  let cur:{at:string;id:string}|null=null;
  if(f.after!==undefined){cur=parseNotificationCursor(f.after);if(!cur)return fail(q,r,400,"INVALID_CURSOR");}
  try{
   const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const v=(await pool.query("SELECT platform_notifications.poll($1,$2,$3::timestamptz,$4,$5) AS result",[x.identity.id,x.sessionId,cur?.at??null,cur?.id??null,limit])).rows[0].result;
   const receipt:NotificationPoll={schemaVersion:NOTIFICATION_VERSION,generation:GENERATION,scope:"self",unread:v.unread,latest:v.latest,events:v.events,nextCursor:v.nextCursor};
   if(!isNotificationPoll(receipt)||receipt.events.length>limit||receipt.events.some(i=>cur!==null&&notificationCursor(i)<=cur.at+"~"+cur.id))throw Error("notification poll contract mismatch");
   return receipt;
  }catch(e){return error(e,q,r);}
 });
 app.get("/member/notifications/push",async(q,r)=>{
  r.header("cache-control","private, no-store");
  try{
   const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const v=(await pool.query("SELECT platform_notifications.push_list($1,$2) AS result",[x.identity.id,x.sessionId])).rows[0].result;
   const receipt:PushDeviceList={schemaVersion:NOTIFICATION_VERSION,generation:GENERATION,devices:v.devices};
   if(!isPushDeviceList(receipt))throw Error("push device list contract mismatch");
   return receipt;
  }catch(e){return error(e,q,r);}
 });
 app.post("/member/notifications/push",async(q,r)=>{
  r.header("cache-control","private, no-store");
  try{
   const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   if(!isPushTokenInput(q.body))return fail(q,r,400,"INVALID_INPUT");
   const b=q.body as {token:string;platform:"android"|"ios"|"web";label?:string};
   const v=(await pool.query("SELECT platform_notifications.push_register($1,$2,$3,$4,$5) AS result",[x.identity.id,x.sessionId,digest(b.token),b.platform,b.label??null])).rows[0].result;
   const receipt:PushReceipt={schemaVersion:NOTIFICATION_VERSION,generation:GENERATION,registered:v.registered};
   if(!isPushReceipt(receipt))throw Error("push receipt contract mismatch");
   return receipt;
  }catch(e){return error(e,q,r);}
 });
 app.delete("/member/notifications/push",async(q,r)=>{
  r.header("cache-control","private, no-store");
  try{
   const x=await actor(q,false);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
   const b=q.body as {token?:unknown};
   if(typeof b?.token!=="string"||b.token.length<100||b.token.length>4096)return fail(q,r,400,"INVALID_INPUT");
   const v=(await pool.query("SELECT platform_notifications.push_revoke($1,$2,$3) AS result",[x.identity.id,x.sessionId,digest(b.token)])).rows[0].result;
   const receipt:PushRevokeReceipt={schemaVersion:NOTIFICATION_VERSION,generation:GENERATION,revoked:v.revoked};
   if(!isPushRevokeReceipt(receipt))throw Error("push revoke receipt contract mismatch");
   return receipt;
  }catch(e){return error(e,q,r);}
 });
}
