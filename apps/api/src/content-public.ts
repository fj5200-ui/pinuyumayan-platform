import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isKind,isSlug,isPublicItem,isPublicResult,matchesEventVillage,matchesEventVillagesResult,matchesVillagesResult,parseEventVillagesQuery,parseNewsVillagesQuery,parsePublicQuery,type PublicQuery} from "../../../packages/platform-contract/content.ts";
import {isEventCalendarMonth,isCalendarDays,parseEventCalendarQuery} from "../../../packages/platform-contract/calendar.ts";
const fields='id,kind,slug,revision,platform_content.utc(published_at) AS "publishedAt",platform_content.utc(updated_at) AS "updatedAt",payload,featured_active AS "featuredActive",announcement_active AS "announcementActive",event_state AS "eventState",registration_state AS "registrationState"';
const contentFilters=`($2='' OR strpos(lower(concat_ws(' ',payload->>'title',payload->>'indigenousTitle',payload->>'summary',payload->>'villageLabel',payload->>'publisher',payload->'event'->>'organizer',payload->'event'->>'place',payload->'tags'::text,payload->'blocks'::text)),lower($2))>0) AND ($3='all' OR payload->>'category'=$3) AND ($4='all' OR event_state=$4)`;
const villageLabel=`normalize(payload->>'villageLabel',NFC) COLLATE "C"`;
const villageFilter=(parameter:number)=>`($${parameter}='' OR ${villageLabel}=$${parameter})`;
const where=`kind=$1 AND ${contentFilters} AND ${villageFilter(7)} AND (
 ($1='news' AND ($5::date IS NULL OR published_at>=($5::date::timestamp AT TIME ZONE 'Asia/Taipei')) AND ($6::date IS NULL OR published_at<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Taipei')))
 OR
 ($1='events' AND (($5::date IS NULL AND $6::date IS NULL) OR (event_start IS NOT NULL AND event_end IS NOT NULL AND event_state<>'postponed' AND ($5::date IS NULL OR event_end>($5::date::timestamp AT TIME ZONE 'Asia/Taipei')) AND ($6::date IS NULL OR event_start<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Taipei')))))
 )`;
const calendarCounts=`WITH bounds AS (
 SELECT $1::date AS start_day,($1::date+interval '1 month')::date AS end_day
), days AS (
 SELECT start_day+day_offset AS day FROM bounds
 CROSS JOIN LATERAL generate_series(0,end_day-start_day-1) AS offsets(day_offset)
), events AS MATERIALIZED (
 SELECT id,event_start,event_end FROM platform_content.public_items CROSS JOIN bounds
 WHERE kind='events' AND ${contentFilters} AND ${villageFilter(5)} AND event_state<>'postponed'
  AND event_start<(end_day::timestamp AT TIME ZONE 'Asia/Taipei')
  AND event_end>(start_day::timestamp AT TIME ZONE 'Asia/Taipei')
)
SELECT to_char(d.day,'YYYY-MM-DD') AS date,count(e.id)::integer AS count
FROM days d LEFT JOIN events e ON e.event_start<((d.day+1)::timestamp AT TIME ZONE 'Asia/Taipei')
 AND e.event_end>(d.day::timestamp AT TIME ZONE 'Asia/Taipei')
GROUP BY d.day ORDER BY d.day`;
const villagesByKind=`WITH matches AS (
 SELECT ${villageLabel} AS label FROM platform_content.public_items WHERE ${where}
), counts AS MATERIALIZED (
 SELECT label,count(*)::integer AS count FROM matches WHERE label<>'' GROUP BY label
), page AS (SELECT label,count FROM counts ORDER BY count DESC,label LIMIT $8 OFFSET $9)
SELECT (SELECT count(*)::integer FROM counts) AS total,
 COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.count DESC,p.label) FROM page p),'[]'::jsonb) AS items`;
const listArgs=(query:PublicQuery)=>[query.kind,query.q,query.category,query.state,query.from,query.to,query.village??""];
export function registerContentPublic(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/content/:kind",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const {kind}=req.params as {kind:string};if(!isKind(kind))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  const q=parsePublicQuery(kind,req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const order=q.sort==="oldest"?"published_at ASC,id ASC":q.sort==="upcoming"?"CASE event_state WHEN 'ongoing' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,event_start ASC NULLS LAST,published_at DESC,id ASC":"announcement_active DESC,CASE WHEN announcement_active THEN (payload->'announcement'->>'rank')::integer ELSE 0 END DESC,featured_active DESC,CASE WHEN featured_active THEN (payload->'featured'->>'rank')::integer ELSE 0 END DESC,published_at DESC,id ASC";
   // Count and rows share one statement snapshot, including empty pages.
   const offset=(q.page-1)*q.limit;
   const result=await pool.query(`WITH filtered AS MATERIALIZED (SELECT * FROM platform_content.public_items WHERE ${where}), page AS (SELECT ${fields},row_number() OVER (ORDER BY ${order}) AS ordinal FROM filtered ORDER BY ${order} LIMIT $8 OFFSET $9) SELECT (SELECT count(*)::integer FROM filtered) AS total, COALESCE((SELECT jsonb_agg(to_jsonb(p)-'ordinal' ORDER BY p.ordinal) FROM page p),'[]'::jsonb) AS items`,[...listArgs(q),q.limit,offset]);
   const value={schemaVersion:"1.0.0",generation:GENERATION,kind,total:result.rows[0]?.total,page:q.page,limit:q.limit,items:result.rows[0]?.items};
   if(!isPublicResult(value)||value.items.length!==Math.min(q.limit,Math.max(0,value.total-offset))||value.items.some(i=>q.category!=="all"&&i.payload.category!==q.category||q.state!=="all"&&i.eventState!==q.state||!matchesEventVillage(i,q)))throw Error("content contract mismatch");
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
  const raw=req.query as Record<string,unknown>;
  if(!isEventCalendarMonth(raw.month))return reply.code(400).send({code:"INVALID_MONTH",requestId:req.id});
  const query=parseEventCalendarQuery(raw);
  if(!query)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  const {month,filter}=query;
  try{
   const r=await pool.query(calendarCounts,[month+"-01",filter.q,filter.category,filter.state,filter.village??""]);
   if(!isCalendarDays(month,r.rows))throw Error("calendar count contract mismatch");
   return {schemaVersion:"1.0.0",generation:GENERATION,month,timezone:"Asia/Taipei",days:r.rows};
  }catch{return reply.code(503).send({code:"CALENDAR_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/events/villages",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const q=parseEventVillagesQuery(req.query);
  if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const r=await pool.query(villagesByKind,[...listArgs(q),q.limit,(q.page-1)*q.limit]);
   const value={schemaVersion:"1.0.0",generation:GENERATION,total:r.rows[0]?.total,page:q.page,limit:q.limit,items:r.rows[0]?.items};
   if(!matchesEventVillagesResult(value,q))throw Error("event village contract mismatch");
   return value;
  }catch{return reply.code(503).send({code:"CONTENT_UNAVAILABLE",requestId:req.id});}
 });
 // Candidate (V3.2 Batch 3, Z1): news village facet, mirroring /api/v1/events/villages
 // exactly — same published-only public_items source, same query filters
 // (q/category/from/to/page/limit), same label/count result shape, same
 // cache-control and fail-closed behaviour. NOT in the frozen OpenAPI contract;
 // see the allowlist entry in tests/openapi-drift.test.mjs (MAIN decision).
 app.get("/api/v1/news/villages",async(req,reply)=>{
  reply.header("cache-control","no-store");
  const q=parseNewsVillagesQuery(req.query);
  if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const r=await pool.query(villagesByKind,[...listArgs(q),q.limit,(q.page-1)*q.limit]);
   const value={schemaVersion:"1.0.0",generation:GENERATION,total:r.rows[0]?.total,page:q.page,limit:q.limit,items:r.rows[0]?.items};
   if(!matchesVillagesResult(value,q))throw Error("news village contract mismatch");
   return value;
  }catch{return reply.code(503).send({code:"CONTENT_UNAVAILABLE",requestId:req.id});}
 });
}
