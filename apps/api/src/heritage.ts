import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isKind,isId,isHeritageItem,isHeritageResult,isPointWithinHeritageBounds,parseHeritageQuery} from "../../../packages/platform-contract/heritage.ts";
const fields='id,kind,title,"indigenousTitle",category,summary,body,tribes,area,visibility,point,rights,"publishedAt"';
const where="kind=$1 AND ($2='' OR strpos(lower(concat_ws(' ',title,\"indigenousTitle\",summary,body::text,tribes::text,area)),lower($2))>0) AND ($3='all' OR category=$3)";
const viewportFilter=` AND visibility='precise' AND ST_Intersects(
 ST_SetSRID(ST_MakePoint((point->>0)::double precision,(point->>1)::double precision),4326),
 ST_MakeEnvelope($6,$7,$8,$9,4326))`;
const publicItems="platform_heritage.public_items";
const indexedViewport="platform_heritage.public_places_in_viewport($6,$7,$8,$9)";
const paginatedPlaces=(source:string,viewport="")=>`WITH filtered AS MATERIALIZED (
 SELECT ${fields} FROM ${source} WHERE ${where}${viewport}
), page AS (SELECT * FROM filtered ORDER BY "publishedAt" DESC,id LIMIT $4 OFFSET $5)
SELECT (SELECT count(*)::integer FROM filtered) AS total,
 COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."publishedAt" DESC,p.id) FROM page p),'[]'::jsonb) AS items`;
export function registerHeritage(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/heritage/:kind",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind}=req.params as {kind:string};if(!isKind(kind))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  const q=parseHeritageQuery(kind,req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const offset=(q.page-1)*q.limit,{bbox}=q;
   // Both count and page use one PostgreSQL statement snapshot.
   const parameters=[kind,q.q,q.category,q.limit,offset,...(bbox??[])];
   const rows=await pool.query(paginatedPlaces(bbox?indexedViewport:publicItems),parameters).catch((error:unknown)=>{
    // The existing rights-filtered read remains available before migration 022.
    if(!bbox||(error as {code?:unknown})?.code!=="42883")throw error;
    return pool.query(paginatedPlaces(publicItems,viewportFilter),parameters);
   });
   const result={schemaVersion:"1.0.0",generation:GENERATION,kind,total:rows.rows[0]?.total,page:q.page,limit:q.limit,items:rows.rows[0]?.items};
   if(!isHeritageResult(result)||result.items.length!==Math.min(q.limit,Math.max(0,result.total-offset))||new Set(result.items.map(i=>i.id)).size!==result.items.length||result.items.some(i=>q.category!=="all"&&i.category!==q.category))throw Error("invalid public heritage result");
   if(bbox&&result.items.some(i=>i.visibility!=="precise"||!i.point||!isPointWithinHeritageBounds(i.point,bbox)))throw Error("invalid public heritage position");
   return result;
  }catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/heritage/:kind/:id",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind,id}=req.params as {kind:string;id:string};if(!isKind(kind)||!isId(id))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{const r=await pool.query("SELECT "+fields+" FROM platform_heritage.public_items WHERE kind=$1 AND id=$2",[kind,id]);if(!r.rowCount)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});if(!isHeritageItem(r.rows[0])||r.rows[0].id!==id||r.rows[0].kind!==kind)throw Error("invalid public record");return r.rows[0];}catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
}
