import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isKind,isId,isHeritageItem,matchesHeritageClusters,matchesHeritageQuery,parseHeritageClusterQuery,parseHeritageQuery} from "../../../packages/platform-contract/heritage.ts";
import {isRightsNotice,mayPublish} from "../../../packages/platform-contract/rights.ts";
const fields='id,kind,title,"indigenousTitle",category,summary,body,tribes,area,visibility,point,rights,"publishedAt"';
const where="kind=$1 AND ($2='' OR strpos(lower(concat_ws(' ',title,\"indigenousTitle\",summary,body::text,tribes::text,area)),lower($2))>0) AND ($3='all' OR category=$3)";
const publicItems="platform_heritage.public_items";
const viewportArguments=(first:number)=>Array.from({length:4},(_,i)=>"$"+(first+i)).join(",");
const viewportFilter=(args:string)=>` AND visibility='precise' AND ST_Intersects(
 ST_SetSRID(ST_MakePoint((point->>0)::double precision,(point->>1)::double precision),4326),
 ST_MakeEnvelope(${args},4326))`;
function readViewport(pool:pg.Pool,build:(source:string,viewport?:string)=>string,parameters:(string|number)[],firstBound?:number){
 if(firstBound===undefined)return pool.query(build(publicItems),parameters);
 const args=viewportArguments(firstBound);
 return pool.query(build(`platform_heritage.public_places_in_viewport(${args})`),parameters).catch((error:unknown)=>{
  // The existing rights-filtered read remains available before migration 022.
  if((error as {code?:unknown})?.code!=="42883")throw error;
  return pool.query(build(publicItems,viewportFilter(args)),parameters);
 });
}
const paginatedPlaces=(source:string,viewport="")=>`WITH filtered AS MATERIALIZED (
 SELECT ${fields} FROM ${source} WHERE ${where}${viewport}
), page AS (SELECT * FROM filtered ORDER BY "publishedAt" DESC,id LIMIT $4 OFFSET $5)
SELECT (SELECT count(*)::integer FROM filtered) AS total,
 COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."publishedAt" DESC,p.id) FROM page p),'[]'::jsonb) AS items`;
const clusteredPlaces=(source:string,viewport="",markerDetails=false)=>`WITH coordinates AS (
 SELECT id,(point->>0)::double precision AS lng,(point->>1)::double precision AS lat${markerDetails?',title,"indigenousTitle",category,rights':""}
 FROM ${source} WHERE ${where}${viewport}
), cells AS (
 SELECT *,
  LEAST($8-1,GREATEST(0,floor((lng-$4::double precision)/($6::double precision-$4)*$8)::integer)) AS "column",
  LEAST($8-1,GREATEST(0,floor((lat-$5::double precision)/($7::double precision-$5)*$8)::integer)) AS "row"
 FROM coordinates
), groups AS (
 SELECT "column","row",count(*)::integer AS count,
  jsonb_build_array(
   GREATEST($4,LEAST($6,avg(lng))),GREATEST($5,LEAST($7,avg(lat)))
  ) AS center,CASE WHEN count(*)=1 THEN min(id) ELSE NULL END AS "placeId"${markerDetails?`,
  CASE WHEN count(*)=1 THEN jsonb_build_object('title',min(title),'indigenousTitle',min("indigenousTitle"),
   'category',min(category),'rights',min(rights::text)::jsonb) ELSE NULL END AS marker`:""}
 FROM cells GROUP BY "row","column"
)
SELECT COALESCE(sum(count)::integer,0) AS total,
 COALESCE(jsonb_agg(to_jsonb(groups) ORDER BY "row","column"),'[]'::jsonb) AS clusters FROM groups`;
function publicMarkerClusters(clusters:unknown){
 if(!Array.isArray(clusters))throw Error("invalid public place clusters");
 return clusters.map(cluster=>{
  if(cluster?.count!==1)return cluster;
  const {rights,...marker}=cluster.marker??{};
  if(!isRightsNotice(rights)||!mayPublish(rights))throw Error("invalid public marker rights");
  return {...cluster,marker};
 });
}
export function registerHeritage(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/heritage/places/clusters",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const query=parseHeritageClusterQuery(req.query);
  if(!query)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  const {q,category,bbox,grid}=query;
  try{
   const build=(source:string,viewport?:string)=>clusteredPlaces(source,viewport,query.markerDetails);
   const {rows:[counts]}=await readViewport(pool,build,["places",q,category,...bbox,grid],4);
   const clusters=query.markerDetails?publicMarkerClusters(counts?.clusters):counts?.clusters;
   const result={schemaVersion:"1.0.0",generation:GENERATION,bbox,grid,total:counts?.total,clusters};
   if(!matchesHeritageClusters(result,query))throw Error("invalid public place clusters");
   return result;
  }catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/heritage/:kind",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind}=req.params as {kind:string};if(!isKind(kind))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  const q=parseHeritageQuery(kind,req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const offset=(q.page-1)*q.limit,{bbox}=q;
   // Both count and page use one PostgreSQL statement snapshot.
   const parameters=[kind,q.q,q.category,q.limit,offset,...(bbox??[])];
   const rows=await readViewport(pool,paginatedPlaces,parameters,bbox?6:undefined);
   const result={schemaVersion:"1.0.0",generation:GENERATION,kind,total:rows.rows[0]?.total,page:q.page,limit:q.limit,items:rows.rows[0]?.items};
   if(!matchesHeritageQuery(result,kind,q))throw Error("invalid public heritage result");
   return result;
  }catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/heritage/:kind/:id",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind,id}=req.params as {kind:string;id:string};if(!isKind(kind)||!isId(id))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{const r=await pool.query("SELECT "+fields+" FROM platform_heritage.public_items WHERE kind=$1 AND id=$2",[kind,id]);if(!r.rowCount)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});if(!isHeritageItem(r.rows[0])||r.rows[0].id!==id||r.rows[0].kind!==kind)throw Error("invalid public record");return r.rows[0];}catch{return reply.code(503).send({code:"HERITAGE_UNAVAILABLE",requestId:req.id});}
 });
}
