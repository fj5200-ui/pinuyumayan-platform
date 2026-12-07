import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {isHandle,isOwnProfile,isVisitorProfile,isVisitorPreview,isProfileUpdate,isBookmarkTarget,isBookmarkMutation,isBookmarkResult,isBookmarkStatus,isBookmarkReceipt,parseBookmarkQuery,parseCursor} from "../../../packages/platform-contract/member.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerPublicProfiles(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/members/public/:handle",async(q,r)=>{
  r.header("cache-control","no-store");
  const {handle}=q.params as {handle:string};if(!isHandle(handle))return r.code(404).send({code:"NOT_FOUND",requestId:q.id});
  try{const x=await pool.query("SELECT profile FROM platform_member.public_profiles WHERE handle=$1",[handle]);if(!x.rowCount)return r.code(404).send({code:"NOT_FOUND",requestId:q.id});if(!isVisitorProfile(x.rows[0].profile))throw Error();return x.rows[0].profile;}catch{return r.code(503).send({code:"PROFILE_UNAVAILABLE",requestId:q.id});}
 });
}
export function registerMember(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest)=>Promise<Actor|null>,fail:Fail){
 const handle=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"MEMBER_FORBIDDEN"):c==="40001"||c==="23505"?fail(q,r,409,"VERSION_OR_HANDLE_CONFLICT"):c==="P0002"?fail(q,r,404,"CONTENT_UNAVAILABLE"):c==="22023"||c==="23514"?fail(q,r,400,"INVALID_INPUT"):fail(q,r,503,"MEMBER_UNAVAILABLE");};
 app.get("/member/profile",async(q,r)=>{const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");try{const v=(await pool.query("SELECT platform_member.get_profile($1,$2) AS result",[x.identity.id,x.sessionId])).rows[0].result;if(!isOwnProfile(v))throw Error();return v;}catch(e){return handle(e,q,r);}});
 app.post("/member/profile",async(q,r)=>{const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");if(!isProfileUpdate(q.body))return fail(q,r,400,"INVALID_INPUT");try{const v=(await pool.query("SELECT platform_member.save_profile($1,$2,$3,$4::jsonb,$5) AS result",[x.identity.id,x.sessionId,q.body.expectedVersion,JSON.stringify(q.body.profile),q.id])).rows[0].result;if(!isOwnProfile(v))throw Error();return v;}catch(e){return handle(e,q,r);}});
 app.get("/member/preview",async(q,r)=>{const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");try{const v=(await pool.query("SELECT platform_member.preview_profile($1,$2) AS result",[x.identity.id,x.sessionId])).rows[0].result;if(!isVisitorPreview(v))throw Error();return v;}catch(e){return handle(e,q,r);}});
 app.get("/member/bookmark",async(q,r)=>{const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");if(!isBookmarkTarget(q.query))return fail(q,r,400,"INVALID_INPUT");try{const v=(await pool.query("SELECT platform_member.bookmark_status($1,$2,$3,$4) AS result",[x.identity.id,x.sessionId,q.query.kind,q.query.id])).rows[0].result;if(!isBookmarkStatus(v))throw Error();return v;}catch(e){return handle(e,q,r);}});
 app.get("/member/bookmarks",async(q,r)=>{const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");const f=parseBookmarkQuery(q.query);if(!f)return fail(q,r,400,"INVALID_QUERY");const cursor=parseCursor(f.cursor);try{const v=(await pool.query("SELECT platform_member.list_bookmarks($1,$2,$3,$4,$5,$6,$7,$8) AS result",[x.identity.id,x.sessionId,f.q,f.kind,f.sort,f.limit,cursor?.at??null,cursor?.key??null])).rows[0].result;const result={...v,query:f};if(!isBookmarkResult(result))throw Error();return result;}catch(e){return handle(e,q,r);}});
 app.post("/member/bookmarks",async(q,r)=>{const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");if(!isBookmarkMutation(q.body))return fail(q,r,400,"INVALID_INPUT");try{const v=(await pool.query("SELECT platform_member.mutate_bookmarks($1,$2,$3::jsonb,$4) AS result",[x.identity.id,x.sessionId,JSON.stringify(q.body),q.id])).rows[0].result;if(!isBookmarkReceipt(v))throw Error();return v;}catch(e){return handle(e,q,r);}});
}
