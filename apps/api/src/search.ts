import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isSearchKind,isSearchId,parseSearchQuery,isSearchResult,isRelatedResult} from "../../../packages/platform-contract/search.ts";
export function registerSearch(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/search/public",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const q=parseSearchQuery(req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const r=await pool.query("SELECT platform_search.lookup($1::text[],$2,$3,$4,$5,$6) AS result",[q.terms,q.kind,q.dialect,q.sort,q.page,q.limit]);
   const data=r.rows[0]?.result;
   if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).sort().join(",")!=="facets,items,limit,page,total")throw Error("search projection mismatch");
   const value={...data,schemaVersion:"1.0.0",generation:GENERATION,scope:"public"};
   if(!isSearchResult(value)||value.page!==q.page||value.limit!==q.limit||value.items.some(h=>(q.kind!=="all"&&h.kind!==q.kind)||(q.dialect!=="all"&&h.dialect!==q.dialect)))throw Error("search contract mismatch");
   const expected=value.facets.filter(f=>q.kind==="all"||f.kind===q.kind).reduce((n,f)=>n+f.count,0);
   if(value.total!==expected||value.items.length!==Math.max(0,Math.min(q.limit,value.total-(q.page-1)*q.limit))||q.dialect!=="all"&&value.facets.some(f=>f.kind!=="language"&&f.count>0))throw Error("search count mismatch");
   return value;
  }catch{return reply.code(503).send({code:"SEARCH_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/search/related/:kind/:id",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind,id}=req.params as {kind:string;id:string};
  if(!isSearchKind(kind)||!isSearchId(kind,id))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{
   const r=await pool.query("SELECT platform_search.related($1,$2) AS result",[kind,id]);
   if(r.rows[0].result===null)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
   const data=r.rows[0]?.result;
   if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).join(",")!=="items")throw Error("related projection mismatch");
   const value={...data,schemaVersion:"1.0.0",generation:GENERATION,scope:"public",sourceKind:kind,sourceId:id};
   if(!isRelatedResult(value))throw Error("related contract mismatch");return value;
  }catch{return reply.code(503).send({code:"SEARCH_UNAVAILABLE",requestId:req.id});}
 });
}
