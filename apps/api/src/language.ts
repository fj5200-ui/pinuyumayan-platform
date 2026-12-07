import type {FastifyInstance} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {parseLanguageQuery,isLanguageResultForQuery,isLanguageEntry,languageValidationEnabled,LANGUAGE_VERSION} from "../../../packages/platform-contract/language.ts";
const columns='id,dialect,source,"sourceRecordId","sourcePath","sourceSha256","sourceCommit",original,standard,"originalPhonetic","standardPhonetic",zh,en,citation,"declaredLicense","sourceRights","cultureState","audioReferences"';
export function registerLanguage(app:FastifyInstance,pool:pg.Pool){
 for(const scope of ["validation","public"] as const){
  const view=scope==="validation"?"platform_language.validation_entries":"platform_language.public_entries";
  app.get("/api/v1/language/"+scope,async(req,reply)=>{
   reply.header("cache-control",scope==="validation"?"private, no-store":"no-store");
   if(scope==="validation"&&!languageValidationEnabled(process.env.LANGUAGE_VALIDATION_GENERATION))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
   const q=parseLanguageQuery(req.query);if(!q)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
   try{
    const where='($1::text=\'\' OR strpos(lower(search_text),lower($1))>0) AND ($2::text=\'all\' OR dialect=$2) AND ($3::text=\'all\' OR source=$3) AND ($4::text=\'all\' OR ($4=\'referenced\' AND "audioReferences">0) OR ($4=\'missing\' AND "audioReferences"=0))';
    const args=[q.q,q.dialect,q.source,q.audio];
    const order="CASE WHEN $1='' THEN 2 WHEN lower(original)=lower($1) OR lower(standard)=lower($1) OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(zh) z WHERE lower(z)=lower($1)) THEN 0 ELSE 1 END, original COLLATE \"C\", id";
    const sql=`WITH filtered AS MATERIALIZED (SELECT ${columns} FROM ${view} WHERE ${where}), page AS (SELECT *,row_number() OVER (ORDER BY ${order}) AS ordinal FROM filtered ORDER BY ${order} LIMIT $5 OFFSET $6), stats AS (SELECT dialect,source,count(*)::integer AS count FROM ${view} GROUP BY dialect,source) SELECT (SELECT count(*)::integer FROM filtered) AS total,COALESCE((SELECT jsonb_agg(to_jsonb(p)-'ordinal' ORDER BY ordinal) FROM page p),'[]'::jsonb) AS items,COALESCE((SELECT jsonb_agg(to_jsonb(s) ORDER BY dialect,source) FROM stats s),'[]'::jsonb) AS counts`;
    const result=await pool.query(sql,[...args,q.limit,(q.page-1)*q.limit]);
    const value={schemaVersion:LANGUAGE_VERSION,generation:GENERATION,scope,total:result.rows[0]?.total,page:q.page,limit:q.limit,items:result.rows[0]?.items,counts:result.rows[0]?.counts};
    if(!isLanguageResultForQuery(value,q,scope))throw Error("language contract mismatch");
    return value;
   }catch{return reply.code(503).send({code:"LANGUAGE_UNAVAILABLE",requestId:req.id});}
  });
  app.get("/api/v1/language/"+scope+"/:id",async(req,reply)=>{
   reply.header("cache-control","private, no-store");
   if(scope==="validation"&&!languageValidationEnabled(process.env.LANGUAGE_VALIDATION_GENERATION))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
   const {id}=req.params as {id:string};
   if(!/^[a-f0-9]{64}$/.test(id))return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
   try{
    const r=await pool.query("SELECT "+columns+" FROM "+view+" WHERE id=$1",[id]);
    if(!r.rowCount)return reply.code(404).send({code:"NOT_FOUND",requestId:req.id});
    if(!isLanguageEntry(r.rows[0])||r.rows[0].id!==id||scope==="public"&&(r.rows[0].sourceRights!=="approved"||r.rows[0].cultureState!=="approved"))throw Error("entry contract mismatch");
    return r.rows[0];
   }catch{return reply.code(503).send({code:"LANGUAGE_UNAVAILABLE",requestId:req.id});}
  });
 }
}
