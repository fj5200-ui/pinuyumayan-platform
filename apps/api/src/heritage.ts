import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isKind,isId,isHeritageItem,isHeritageResult,parseHeritageQuery} from "../../../packages/platform-contract/heritage.ts";
const fields='id,kind,title,"indigenousTitle",category,summary,body,tribes,area,visibility,point,rights,"publishedAt"';
const where="kind=$1 AND ($2='' OR strpos(lower(concat_ws(' ',title,\"indigenousTitle\",summary,body::text,tribes::text,area)),lower($2))>0) AND ($3='all' OR category=$3)";
export function registerHeritage(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/heritage/:kind",async(req,reply)=>{
  const {kind}=req.params as {kind:string};if(!isKind(kind))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  const q=parseHeritageQuery(kind,req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const args=[kind,q.q,q.category];
   const count=await pool.query("SELECT count(*)::integer AS total FROM platform_heritage.public_items WHERE "+where,args);
   const rows=await pool.query("SELECT "+fields+" FROM platform_heritage.public_items WHERE "+where+' ORDER BY "publishedAt" DESC,id LIMIT $4 OFFSET $5',[...args,q.limit,(q.page-1)*q.limit]);
   const result={schemaVersion:"1.0.0",generation:GENERATION,kind,total:count.rows[0].total,page:q.page,limit:q.limit,items:rows.rows};
   if(!isHeritageResult(result))throw Error("invalid public heritage result");return result;
  }catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/heritage/:kind/:id",async(req,reply)=>{
  const {kind,id}=req.params as {kind:string;id:string};if(!isKind(kind)||!isId(id))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{const r=await pool.query("SELECT "+fields+" FROM platform_heritage.public_items WHERE kind=$1 AND id=$2",[kind,id]);if(!r.rowCount)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});if(!isHeritageItem(r.rows[0]))throw Error("invalid public record");return r.rows[0];}catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
}
