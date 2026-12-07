import type {FastifyInstance,FastifyReply,FastifyRequest} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {isPublicResult,isSlug} from "../../../packages/platform-contract/content.ts";
import {parseKnowledgeQuery,parseKnowledgeSuggestionsQuery,parseKnowledgeHistoryQuery,parseKnowledgeFeedbackQuery,isKnowledgeSuggestions,isKnowledgeRelated,isKnowledgeHistory,isKnowledgeFeedback,isKnowledgeFeedbackMutation,isKnowledgeFeedbackReceipt} from "../../../packages/platform-contract/knowledge.ts";
import type {Identity} from "../../../packages/platform-contract/identity.ts";
import {communicationContext} from "./communication.ts";
const fields='id,kind,slug,revision,platform_content.utc(published_at) AS "publishedAt",platform_content.utc(updated_at) AS "updatedAt",payload,featured_active AS "featuredActive",announcement_active AS "announcementActive",event_state AS "eventState",registration_state AS "registrationState"';
const envelope={schemaVersion:"1.0.0",generation:GENERATION};
export function registerKnowledgePublic(app:FastifyInstance,pool:pg.Pool){
 app.get("/api/v1/content/knowledge",async(req,reply)=>{
  reply.header("cache-control","no-store");const q=parseKnowledgeQuery(req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const where=`kind='knowledge' AND ($1='' OR strpos(lower(normalize(concat_ws(' ',payload->>'title',payload->>'indigenousTitle',payload->>'summary',payload->'blocks'::text,platform_content.knowledge_terms(payload->'knowledge')),NFC)),lower(normalize($1,NFC)))>0) AND ($2='all' OR payload->'knowledge'->>'format'=$2) AND ($3='all' OR payload->>'category'=$3) AND ($4='all' OR payload->'knowledge'->'functions' ? $4) AND ($5='all' OR payload->'knowledge'->'problemTypes' ? $5)`;
   const order=q.sort==="oldest"?"published_at ASC,id ASC":"published_at DESC,id ASC";
   const offset=(q.page-1)*q.limit;
   const r=await pool.query(`WITH filtered AS MATERIALIZED(SELECT * FROM platform_content.public_items WHERE ${where}),page AS(SELECT ${fields},row_number() OVER(ORDER BY ${order}) AS ordinal FROM filtered ORDER BY ${order} LIMIT $6 OFFSET $7) SELECT (SELECT count(*)::integer FROM filtered) AS total,coalesce((SELECT jsonb_agg(to_jsonb(p)-'ordinal' ORDER BY ordinal) FROM page p),'[]'::jsonb) AS items`,[q.q,q.format,q.category,q.function,q.problemType,q.limit,offset]);
   const v={...envelope,kind:"knowledge",total:r.rows[0]?.total,page:q.page,limit:q.limit,items:r.rows[0]?.items};
   if(!isPublicResult(v)||v.items.length!==Math.max(0,Math.min(q.limit,v.total-offset))||v.items.some(i=>q.format!=="all"&&i.payload.knowledge?.format!==q.format||q.category!=="all"&&i.payload.category!==q.category||q.function!=="all"&&!i.payload.knowledge?.functions.includes(q.function)||q.problemType!=="all"&&!i.payload.knowledge?.problemTypes.includes(q.problemType)))throw Error("invalid knowledge listing");
   return v;
  }catch{return reply.code(503).send({code:"KNOWLEDGE_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/knowledge/suggestions",async(req,reply)=>{
  reply.header("cache-control","no-store");const q=parseKnowledgeSuggestionsQuery(req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const r=await pool.query(`WITH candidates AS(SELECT payload->>'title' AS text,'title'::text AS kind,0 AS priority FROM platform_content.public_items WHERE kind='knowledge' UNION ALL SELECT x,'keyword',1 FROM platform_content.public_items p CROSS JOIN LATERAL jsonb_array_elements_text(p.payload->'knowledge'->'keywords') x WHERE p.kind='knowledge' UNION ALL SELECT x,'synonym',2 FROM platform_content.public_items p CROSS JOIN LATERAL jsonb_array_elements_text(p.payload->'knowledge'->'synonyms') x WHERE p.kind='knowledge' UNION ALL SELECT platform_content.knowledge_function_label(x),'keyword',1 FROM platform_content.public_items p CROSS JOIN LATERAL jsonb_array_elements_text(p.payload->'knowledge'->'functions') x WHERE p.kind='knowledge'),unique_candidates AS(SELECT DISTINCT ON(text) text,kind,priority FROM candidates WHERE $1<>'' AND strpos(lower(normalize(text,NFC)),lower(normalize($1,NFC)))>0 ORDER BY text,priority) SELECT text,kind FROM unique_candidates ORDER BY priority,text LIMIT $2`,[q.q,q.limit]);
   const v={...envelope,scope:"public",query:q,items:r.rows};if(!isKnowledgeSuggestions(v,q))throw Error("invalid suggestions");return v;
  }catch{return reply.code(503).send({code:"KNOWLEDGE_UNAVAILABLE",requestId:req.id});}
 });
 app.get("/api/v1/knowledge/:slug/related",async(req,reply)=>{
  reply.header("cache-control","no-store");const {slug}=req.params as {slug:string},q=req.query as Record<string,unknown>;
  if(!isSlug(slug))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
  const limit=q.limit===undefined?8:typeof q.limit==="string"&&/^[1-8]$/.test(q.limit)?Number(q.limit):null;
  if(Object.keys(q).some(k=>k!=="limit")||limit===null)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const r=await pool.query(`WITH source AS MATERIALIZED(SELECT * FROM platform_content.public_items WHERE kind='knowledge' AND slug=$1),candidates AS(SELECT p.*,coalesce((SELECT ordinal::integer FROM jsonb_array_elements_text(s.payload->'knowledge'->'relatedIds') WITH ORDINALITY x(id,ordinal) WHERE x.id=p.id::text),CASE WHEN p.payload->'knowledge'->'relatedIds' ? s.id::text THEN 50 ELSE 100 END) AS relevance FROM platform_content.public_items p CROSS JOIN source s WHERE p.kind='knowledge' AND p.id<>s.id AND (s.payload->'knowledge'->'relatedIds' ? p.id::text OR p.payload->'knowledge'->'relatedIds' ? s.id::text OR p.payload->>'category'=s.payload->>'category' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(s.payload->'knowledge'->'functions') f WHERE p.payload->'knowledge'->'functions' ? f))),page AS(SELECT ${fields},row_number() OVER(ORDER BY relevance,published_at DESC,id) AS ordinal FROM candidates ORDER BY relevance,published_at DESC,id LIMIT $2) SELECT s.id AS "sourceId",coalesce((SELECT jsonb_agg(to_jsonb(p)-'ordinal' ORDER BY ordinal) FROM page p),'[]'::jsonb) AS items FROM source s`,[slug,limit]);
   if(!r.rowCount)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});const v={...envelope,scope:"public",...r.rows[0]};if(!isKnowledgeRelated(v)||v.items.length>limit)throw Error("invalid related knowledge");return v;
  }catch{return reply.code(503).send({code:"KNOWLEDGE_UNAVAILABLE",requestId:req.id});}
 });
}
type Actor={identity:Identity;sessionId:string};
type Fail=(q:FastifyRequest,r:FastifyReply,status:number,code:string)=>unknown;
export function registerKnowledgePrivate(app:FastifyInstance,pool:pg.Pool,actor:(q:FastifyRequest,touch?:boolean)=>Promise<Actor|null>,fail:Fail){
 const handle=(e:unknown,q:FastifyRequest,r:FastifyReply)=>{const c=(e as {code?:string})?.code;return c==="42501"?fail(q,r,403,"KNOWLEDGE_FORBIDDEN"):c==="40001"||c==="23505"?fail(q,r,409,"KNOWLEDGE_CONFLICT"):c==="P0002"?fail(q,r,404,"NOT_FOUND"):c==="22023"||c==="23514"?fail(q,r,400,"INVALID_KNOWLEDGE"):fail(q,r,503,"KNOWLEDGE_UNAVAILABLE");};
 app.get("/content/knowledge/history",async(req,reply)=>{
  const x=await actor(req,false);if(!x)return fail(req,reply,401,"AUTH_REQUIRED");const q=parseKnowledgeHistoryQuery(req.query);if(!q)return fail(req,reply,400,"INVALID_QUERY");
  try{const r=await pool.query("SELECT platform_content.knowledge_history($1,$2,$3,$4,$5) AS result",[x.identity.id,x.sessionId,q.id,q.before,q.limit]);const v={...r.rows[0]?.result,...envelope,identity:x.identity,context:communicationContext(x.sessionId),kind:"knowledge"};if(!isKnowledgeHistory(v)||v.id!==q.id||v.items.length>q.limit||q.before!==null&&v.items.some(i=>i.revision>=q.before!))throw Error("invalid knowledge history");return v;}catch(e){return handle(e,req,reply);}
 });
 app.get("/member/knowledge-feedback",async(req,reply)=>{
  const x=await actor(req,false);if(!x)return fail(req,reply,401,"AUTH_REQUIRED");const q=parseKnowledgeFeedbackQuery(req.query);if(!q)return fail(req,reply,400,"INVALID_QUERY");
  try{const r=await pool.query("SELECT platform_content.knowledge_feedback_get($1,$2,$3,$4) AS result",[x.identity.id,x.sessionId,q.id,q.revision]);const v={...r.rows[0]?.result,...envelope,scope:"self",context:communicationContext(x.sessionId)};if(!isKnowledgeFeedback(v)||v.id!==q.id||v.revision!==q.revision)throw Error("invalid knowledge feedback");return v;}catch(e){return handle(e,req,reply);}
 });
 app.post("/member/knowledge-feedback",async(req,reply)=>{
  const first=await actor(req,false);if(!first)return fail(req,reply,401,"AUTH_REQUIRED");const b=req.body;if(!isKnowledgeFeedbackMutation(b))return fail(req,reply,400,"INVALID_KNOWLEDGE");
  if(b.context!==communicationContext(first.sessionId))return fail(req,reply,409,"SESSION_CHANGED");
  const x=await actor(req,true);if(!x)return fail(req,reply,401,"AUTH_REQUIRED");if(x.identity.id!==first.identity.id||b.context!==communicationContext(x.sessionId))return fail(req,reply,409,"SESSION_CHANGED");
  try{const r=await pool.query("SELECT platform_content.knowledge_feedback_save($1,$2,$3,$4,$5,$6) AS result",[x.identity.id,x.sessionId,b.id,b.revision,b.expectedVersion,b.helpful]);const v={...r.rows[0]?.result,...envelope,scope:"self",context:communicationContext(x.sessionId)};if(!isKnowledgeFeedbackReceipt(v,b))throw Error("invalid knowledge receipt");return v;}catch(e){return handle(e,req,reply);}
 });
}
