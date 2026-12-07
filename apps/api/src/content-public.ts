import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isKind,isSlug,isPublicItem,isPublicResult,parsePublicQuery,isDay} from "../../../packages/platform-contract/content.ts";
const fields='id,kind,slug,revision,platform_content.utc(published_at) AS "publishedAt",platform_content.utc(updated_at) AS "updatedAt",payload,featured_active AS "featuredActive",announcement_active AS "announcementActive",event_state AS "eventState",registration_state AS "registrationState"';
const where=`kind=$1 AND ($2='' OR strpos(lower(concat_ws(' ',payload->>'title',payload->>'indigenousTitle',payload->>'summary',payload->>'villageLabel',payload->>'publisher',payload->'event'->>'organizer',payload->'event'->>'place',payload->'tags'::text,payload->'blocks'::text)),lower($2))>0) AND ($3='all' OR payload->>'category'=$3) AND ($4='all' OR event_state=$4) AND (
 ($1='news' AND ($5::date IS NULL OR published_at>=($5::date::timestamp AT TIME ZONE 'Asia/Taipei')) AND ($6::date IS NULL OR published_at<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Taipei')))
 OR
 ($1='events' AND (($5::date IS NULL AND $6::date IS NULL) OR (event_start IS NOT NULL AND event_end IS NOT NULL AND event_state<>'postponed' AND ($5::date IS NULL OR event_end>($5::date::timestamp AT TIME ZONE 'Asia/Taipei')) AND ($6::date IS NULL OR event_start<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Taipei')))))
 )`;
export function registerContentPublic(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/content/:kind",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind}=req.params as {kind:string};if(!isKind(kind))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  const q=parsePublicQuery(kind,req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const args=[kind,q.q,q.category,q.state,q.from,q.to];
   const order=q.sort==="oldest"?"published_at ASC,id ASC":q.sort==="upcoming"?"CASE event_state WHEN 'ongoing' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,event_start ASC NULLS LAST,published_at DESC,id ASC":"announcement_active DESC,CASE WHEN announcement_active THEN (payload->'announcement'->>'rank')::integer ELSE 0 END DESC,featured_active DESC,CASE WHEN featured_active THEN (payload->'featured'->>'rank')::integer ELSE 0 END DESC,published_at DESC,id ASC";
   // Count and rows share one statement snapshot, including empty pages.
   const offset=(q.page-1)*q.limit;
   const result=await pool.query(`WITH filtered AS MATERIALIZED (SELECT * FROM platform_content.public_items WHERE ${where}), page AS (SELECT ${fields},row_number() OVER (ORDER BY ${order}) AS ordinal FROM filtered ORDER BY ${order} LIMIT $7 OFFSET $8) SELECT (SELECT count(*)::integer FROM filtered) AS total, COALESCE((SELECT jsonb_agg(to_jsonb(p)-'ordinal' ORDER BY p.ordinal) FROM page p),'[]'::jsonb) AS items`,[...args,q.limit,offset]);
   const value={schemaVersion:"1.0.0",generation:GENERATION,kind,total:result.rows[0]?.total,page:q.page,limit:q.limit,items:result.rows[0]?.items};
   if(!isPublicResult(value)||value.items.length!==Math.min(q.limit,Math.max(0,value.total-offset))||value.items.some(i=>q.category!=="all"&&i.payload.category!==q.category||q.state!=="all"&&i.eventState!==q.state))throw Error("content contract mismatch");
   return value;
  }catch{return reply.code(503).send({code:"CONTENT_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/content/:kind/:slug",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind,slug}=req.params as {kind:string;slug:string};
  if(!isKind(kind)||!isSlug(slug))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  try{const r=await pool.query("SELECT "+fields+" FROM platform_content.public_items WHERE kind=$1 AND slug=$2",[kind,slug]);if(!r.rowCount)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});if(!isPublicItem(r.rows[0])||r.rows[0].kind!==kind||r.rows[0].slug!==slug)throw Error("invalid content");return r.rows[0];}catch{return reply.code(503).send({code:"CONTENT_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/events/calendar",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const q=req.query as Record<string,unknown>;const month=q.month;
  if(Object.keys(q).length!==1||typeof month!=="string"||!/^\d{4}-\d{2}$/.test(month)||!isDay(month+"-01"))return reply.code(400).send({code:"INVALID_MONTH",requestId:req.id});
  try{
   const r=await pool.query("WITH days AS (SELECT x::date AS day FROM generate_series($1::date,($1::date+interval '1 month'-interval '1 day')::date,interval '1 day') x) SELECT to_char(d.day,'YYYY-MM-DD') AS date,count(p.id)::integer AS count FROM days d LEFT JOIN platform_content.public_items p ON p.kind='events' AND p.event_state<>'postponed' AND p.event_start<((d.day+1)::timestamp AT TIME ZONE 'Asia/Taipei') AND p.event_end>(d.day::timestamp AT TIME ZONE 'Asia/Taipei') GROUP BY d.day ORDER BY d.day",[month+"-01"]);
   return {schemaVersion:"1.0.0",generation:GENERATION,month,timezone:"Asia/Taipei",days:r.rows};
  }catch{return reply.code(503).send({code:"CALENDAR_UNAVAILABLE",requestId:req.id});}
 });
}
