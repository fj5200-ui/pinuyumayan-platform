import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {allows,type Identity} from "../../../packages/platform-contract/identity.ts";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isSearchGovernance} from "../../../packages/platform-contract/search-governance.ts";
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerSearchGovernance(app:FastifyInstance,pool:Pick<pg.Pool,"query">,actor:(q:FastifyRequest)=>Promise<Actor|null>,fail:Fail){
 app.get("/search-governance",async(q,r)=>{
  r.header("cache-control","private, no-store");
  const x=await actor(q);if(!x)return fail(q,r,401,"AUTH_REQUIRED");
  if(!allows(x.identity.grants,x.identity.level,"cms.system.read","system"))return fail(q,r,403,"FORBIDDEN");
  if(Object.keys((q.query??{}) as object).length)return fail(q,r,400,"INVALID_QUERY");
  try{
   const db=await pool.query("SELECT platform_search.governance_summary($1,$2) AS result",[x.identity.id,x.sessionId]);
   const v=db.rows[0]?.result;
   if(db.rows.length!==1||!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).join(",")!=="kinds")throw Error("invalid governance projection");
   const result={...v,generation:GENERATION,scope:"system"};
   if(!isSearchGovernance(result))throw Error("invalid governance envelope");
   return result;
  }catch(e){return (e as {code?:string})?.code==="42501"?fail(q,r,403,"FORBIDDEN"):fail(q,r,503,"SEARCH_UNAVAILABLE");}
 });
}
