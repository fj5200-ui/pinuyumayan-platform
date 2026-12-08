import type {FastifyInstance,FastifyRequest,FastifyReply} from "fastify";
import type pg from "pg";
import {GENERATION} from "../../../packages/platform-contract/status.ts";
import {GEO_VERSION,parseGeoQuery,matchesGeoPublic,type GeoKind} from "../../../packages/platform-contract/geo.ts";

// eng-07-02 地理公開資料唯讀服務。
// 核准／發布過濾完全在 SQL 端（platform_geo.public_read，安全定義器）執行：
// 未核准部落、私有點位與隱藏圖層一律不會離開資料庫；本層僅轉發白名單查詢，
// 並對回應做契約驗證（exact-key、GENERATION 綁定、近傍排序、bbox 限制），驗證失敗即 503。
export function registerGeoPublic(app:FastifyInstance,pool:pg.Pool){
 const handler=(kind:GeoKind)=>async(req:FastifyRequest,reply:FastifyReply)=>{
  reply.header("cache-control","public, max-age=60, must-revalidate");
  const raw=typeof req.query==="object"&&req.query!==null?req.query as Record<string,unknown>:{};
  const query=parseGeoQuery({...raw,kind});
  if(!query)return reply.code(400).send({code:"INVALID_QUERY",requestId:req.id});
  try{
   const r=await pool.query("SELECT platform_geo.public_read($1) AS items",
    [JSON.stringify({kind:query.kind,near:query.near,radius:query.radiusM,bbox:query.bbox,limit:query.limit})]);
   const items=r.rows[0]?.items;
   if(!Array.isArray(items))throw Error("invalid public geo result");
   const result={schemaVersion:GEO_VERSION,generation:GENERATION,kind:query.kind,total:items.length,items};
   if(!matchesGeoPublic(result,query))throw Error("invalid public geo result");
   return result;
  }catch{
   return reply.header("cache-control","no-store").code(503).send({code:"GEO_UNAVAILABLE",requestId:req.id});
  }
 };
 app.get("/geo/tribes",handler("tribes"));
 app.get("/geo/places",handler("places"));
 app.get("/geo/layers",handler("layers"));
}
