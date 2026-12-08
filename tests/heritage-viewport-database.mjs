import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import Fastify from "fastify";
import pg from "pg";
import {registerHeritage} from "../apps/api/src/heritage.ts";

// Begin with migrations 001 through 009 on a disposable PostGIS database.
const fixtureDatabase="pinu_r30_heritage_fixture";
assert.equal(process.env.PGDATABASE,fixtureDatabase);
const db=new pg.Client();
const app=Fastify({logger:false});
const id=digit=>digit.repeat(64);
const approved=id("b"),pending=id("c");
const list="/api/v1/heritage/places";
const bbox="120.8,22.6,121.3,23.1";
const cluster=`${list}/clusters?bbox=${bbox}`;
const viewportFunction="platform_heritage.public_places_in_viewport(double precision,double precision,double precision,double precision)";

function planNodes(plan){
 return [plan,...(plan.Plans??[]).flatMap(planNodes)];
}

async function get(path){
 const response=await app.inject(path);
 assert.equal(response.statusCode,200,response.body);
 assert.equal(response.headers["cache-control"],"no-store");
 return response.json();
}

await db.connect();
try{
 const {rows:[version]}=await db.query("SELECT current_database() AS database, current_setting('server_version') AS postgres, PostGIS_Lib_Version() AS postgis");
 assert.equal(version.database,fixtureDatabase);
 const setup=await db.query("SELECT count(*)::integer AS total FROM platform_heritage.rights_records");
 assert.equal(setup.rows[0].total,0,"Expected an empty disposable heritage database");
 registerHeritage(app,db);
 const before=(await db.query("SELECT to_regprocedure($1) AS fn",[viewportFunction])).rows[0];
 assert.equal(before.fn,null);
 await db.query("SET ROLE status_reader_writer");
 assert.equal((await get(`${list}?bbox=${bbox}`)).total,0);
 assert.equal((await get(cluster)).total,0);
 assert.deepEqual((await get(cluster+"&markers=1")).clusters,[]);
 await db.query("RESET ROLE");
 await db.query(await readFile(new URL("../apps/api/migrations/022-heritage-viewport.sql",import.meta.url),"utf8"));
 const fn=(await db.query(`SELECT p.prosrc AS body,
   has_function_privilege('status_reader_writer',p.oid,'EXECUTE') AS app_execute,
   has_function_privilege('pinu_identity_runtime',p.oid,'EXECUTE') AS identity_execute,
   NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) WHERE grantee=0) AS no_public_execute
   FROM pg_proc p WHERE p.oid=to_regprocedure($1)`,[viewportFunction])).rows[0];
 assert.ok(fn.app_execute&&fn.no_public_execute&&!fn.identity_execute);
 await db.query("BEGIN; SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='2s';");
 const notice={code:"OGDL-1.0",rawLabel:"OGDL-1.0",version:"1.0",officialUri:"https://data.gov.tw/license",labelState:"verified",sourceTitle:"Viewport fixture",sourceUri:"https://example.com/source",provider:"Fixture",creator:null,rightsHolder:null,attribution:"Viewport fixture",sourceVersion:"fixture-v1",adaptation:"none",modificationNote:null,rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:false};
 await db.query("INSERT INTO platform_heritage.research_batches(id,source_commit,source_sha256,receipt) VALUES('viewport-fixture',$1,$2,'{}')",["a".repeat(40),id("d")]);
 await db.query("INSERT INTO platform_heritage.source_records(id,batch_id,domain,source_key,title,provider,source_payload) VALUES($1,'viewport-fixture','gis','fixture','Viewport fixture','Fixture','{}')",[id("a")]);
 await db.query(`INSERT INTO platform_heritage.rights_records(id,source_id,record_key,unit,label_raw,license_code,label_state,location_rights,content_rights,media_rights,culture_conditions,spatial_quality,upstream_decision,upstream_payload)
   VALUES ($1,$3,'approved','fixture','OGDL-1.0','OGDL-1.0','verified','test','test','test','test','test','hold','{}'),
          ($2,$3,'pending','fixture','OGDL-1.0','OGDL-1.0','reported','test','test','test','test','test','hold','{}')`,[approved,pending,id("a")]);
 await db.query(`UPDATE platform_heritage.rights_records SET rights_state='approved',culture_state='approved',source_checked=true,conditions_checked=true,rights_evidence='test fixture',culture_evidence='test fixture',notice=$2 WHERE id=$1`,[approved,notice]);
 await db.query(`INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,public_area,private_geom,public_geom,spatial_approved,spatial_evidence,effective_at,withdrawn_at) VALUES
   ($1,1,$9,'places','Viewport interior','facility','Fixture','precise',NULL,ST_Point(130,30,4326),ST_Point(121.12,22.86,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($2,1,$9,'places','Viewport boundary','facility','Fixture','precise',NULL,NULL,ST_Point(120.8,23.1,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($3,1,$9,'places','Viewport outside','facility','Fixture','precise',NULL,ST_Point(121.12,22.86,4326),ST_Point(122,24,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($4,1,$9,'places','Viewport area','village','Fixture','approximate','Fixture region',ST_Point(121.12,22.86,4326),NULL,false,NULL,now()-interval '2 hours',NULL),
   ($5,1,$9,'places','Viewport private','landmark','Fixture','private',NULL,ST_Point(121.12,22.86,4326),NULL,false,NULL,now()-interval '2 hours',NULL),
   ($6,1,$10,'places','Viewport pending','facility','Fixture','precise',NULL,NULL,ST_Point(121.12,22.86,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($7,1,$9,'places','Viewport future','facility','Fixture','precise',NULL,NULL,ST_Point(121.12,22.86,4326),true,'fixture',now()+interval '2 hours',NULL),
   ($8,1,$9,'places','Viewport former','facility','Fixture','precise',NULL,NULL,ST_Point(121.12,22.86,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($8,2,$9,'places','Viewport withdrawal','facility','Fixture','content',NULL,NULL,NULL,false,NULL,now()-interval '1 hour',now()),
   ($11,1,$9,'places','Viewport before move','facility','Fixture','precise',NULL,NULL,ST_Point(121.12,22.86,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($11,2,$9,'places','Viewport after move','facility','Fixture','precise',NULL,NULL,ST_Point(122,24,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($12,1,$9,'places','Viewport before restriction','facility','Fixture','precise',NULL,NULL,ST_Point(121.12,22.86,4326),true,'fixture',now()-interval '2 hours',NULL),
   ($12,2,$9,'places','Viewport after restriction','facility','Fixture','restricted',NULL,ST_Point(121.12,22.86,4326),NULL,false,NULL,now()-interval '1 hour',NULL)`,[..."12345678"].map(id).concat(approved,pending,id("9"),id("a")));

 await db.query("SET LOCAL ROLE status_reader_writer");
 const role=await db.query("SELECT current_user AS name, has_table_privilege(current_user,'platform_heritage.publication_versions','SELECT') AS can_read_private");
 assert.deepEqual(role.rows,[{name:"status_reader_writer",can_read_private:false}]);
 const first=await get(`${list}?bbox=${bbox}&q=Viewport&category=facility&limit=1`);
 assert.equal(first.total,2);
 assert.deepEqual(first.items.map(({id,point})=>[id,point]),[[id("1"),[121.12,22.86]]]);
 const second=await get(`${list}?bbox=${bbox}&q=Viewport&category=facility&limit=1&page=2`);
 assert.equal(second.total,2);
 assert.deepEqual(second.items.map(({id,point})=>[id,point]),[[id("2"),[120.8,23.1]]]);
 const third=await get(`${list}?bbox=${bbox}&limit=1&page=3`);
 assert.equal(third.total,2);
 assert.deepEqual(third.items,[]);
 assert.equal((await get(`${list}?bbox=${bbox}&category=village`)).total,0);
 const unbounded=await get(list);
 assert.deepEqual(unbounded.items.map(({id})=>id),[..."12349"].map(id));
 assert.equal(unbounded.items[3].point,null);
 assert.equal(unbounded.items[3].area,"Fixture region");
 assert.deepEqual((await get(`${list}/${id("3")}`)).point,[122,24]);
 assert.deepEqual((await get(`${list}/${id("9")}`)).point,[122,24]);
 await db.query("RESET ROLE");
 const scale=12000;
 await db.query(`INSERT INTO platform_heritage.publication_versions(
   id,revision,rights_id,kind,title,category,summary,visibility,public_geom,spatial_approved,spatial_evidence,effective_at
 ) SELECT md5('outside-a:'||g)||md5('outside-b:'||g),1,$1,'places','Outside fixture','facility',
   'Scale fixture','precise',ST_Point(100+(g%100)*0.1,10+(g%200)*0.05,4326),true,'fixture',now()-interval '2 hours'
 FROM generate_series(1,$2) g`,[approved,scale]);
 await db.query("ANALYZE platform_heritage.publication_versions");
 const {rows:[indexed]}=await db.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+fn.body.trim().replace(/;$/,""),bbox.split(",").map(Number));
 const details=indexed["QUERY PLAN"][0];
 const nodes=planNodes(details.Plan);
 assert.ok(nodes.some(n=>n["Index Name"]==="heritage_public_geom"),"The selective viewport should use the existing GiST index");
 assert.ok(nodes.some(n=>n["Index Name"]==="heritage_versions_effective"||n["Index Name"]==="publication_versions_pkey"),"Current view should look up candidate IDs by index");
 await db.query("SET LOCAL ROLE status_reader_writer");
 assert.equal((await get(`${list}?bbox=${bbox}`)).total,2);
 await db.query("RESET ROLE");
 await db.query(`INSERT INTO platform_heritage.publication_versions(
  id,revision,rights_id,kind,title,indigenous_title,category,summary,visibility,public_geom,spatial_approved,spatial_evidence,effective_at
 ) VALUES($1,1,$2,'places','Viewport close neighbor','Fixture name','facility','Fixture','precise',ST_Point(121.15,22.87,4326),true,'fixture',now()-interval '2 hours')`,[id("e"),approved]);
 await db.query("SET LOCAL ROLE status_reader_writer");
 const coarse=await get(cluster+"&grid=4&q=Viewport&category=facility");
 assert.equal(coarse.total,3);
 assert.deepEqual(coarse.clusters.map(({row,column,count,placeId})=>[row,column,count,placeId]),[
  [2,2,2,null],[3,0,1,id("2")],
 ]);
 assert.deepEqual(coarse.clusters[1].center,[120.8,23.1]);
 assert.ok(Math.abs(coarse.clusters[0].center[0]-121.135)<1e-10);
 assert.ok(Math.abs(coarse.clusters[0].center[1]-22.865)<1e-10);
 const fine=await get(cluster+"&grid=16");
 assert.equal(fine.total,(await get(`${list}?bbox=${bbox}&limit=1`)).total);
 assert.deepEqual(fine.clusters.map(({count,placeId})=>[count,placeId]),[[1,id("1")],[1,id("e")],[1,id("2")]]);
 assert.ok(fine.clusters.every(cell=>!Object.hasOwn(cell,"marker")));
 const detailed=await get(cluster+"&grid=16&markers=1");
 const named=detailed.clusters.find(cell=>cell.placeId===id("e"));
 assert.deepEqual(named.marker,{title:"Viewport close neighbor",indigenousTitle:"Fixture name",category:"facility"});
 assert.ok(!Object.hasOwn(named.marker,"point"));
 const display=await get(cluster+"&grid=4&markers=1");
 assert.equal(display.clusters[0].marker,null);
 assert.deepEqual(display.clusters[1].marker,{title:"Viewport boundary",indigenousTitle:null,category:"facility"});
 assert.equal((await get(cluster+"&category=village")).total,0);
 assert.equal((await get(cluster+"&q=close+neighbor")).total,1);
 await db.query("RESET ROLE");
 for(const malformed of [{...notice,version:"2.0"},{...notice,officialUri:"https://example.com/license"}]){
  await db.query("UPDATE platform_heritage.rights_records SET notice=$2 WHERE id=$1",[approved,malformed]);
  await db.query("SET LOCAL ROLE status_reader_writer");
  assert.deepEqual(await get(cluster+"&grid=16"),fine);
  const response=await app.inject(cluster+"&grid=16&markers=1");
  assert.equal(response.statusCode,503);
  assert.equal(response.headers["cache-control"],"no-store");
  assert.deepEqual(response.json(),{code:"HERITAGE_UNAVAILABLE",requestId:response.json().requestId});
  await db.query("RESET ROLE");
 }
 await db.query("UPDATE platform_heritage.rights_records SET notice=$2 WHERE id=$1",[approved,notice]);
 await db.query("SET LOCAL ROLE status_reader_writer");
 assert.deepEqual(await get(cluster+"&grid=16&markers=1"),detailed);
 await db.query("RESET ROLE");
 await db.query("UPDATE platform_heritage.rights_records SET culture_state='denied' WHERE id=$1",[approved]);
 await db.query("SET LOCAL ROLE status_reader_writer");
 assert.equal((await get(`${list}?bbox=${bbox}`)).total,0);
 assert.deepEqual((await get(cluster)).clusters,[]);
 assert.deepEqual((await get(cluster+"&markers=1")).clusters,[]);
 await db.query("ROLLBACK");
 assert.equal((await db.query("SELECT count(*)::integer AS total FROM platform_heritage.rights_records")).rows[0].total,0);
 console.log(JSON.stringify({scope:"isolated PostGIS/Fastify synthetic fixture",...version,role:role.rows[0].name,
  preMigrationQueryPassed:true,restrictedExecute:true,viewportCounts:[2,2,2,0],publishesBoundary:true,
  excludesPrivateApproximatePendingFutureAndWithdrawn:true,currentRevisionCheckedAfterSpatialSelection:true,
  unboundedPreservesApproximate:true,cultureRevocationRemovesResults:true,rollbackVerified:true,
  clusters:{preMigrationFallback:true,publicOnly:true,coarseCounts:coarse.clusters.map(c=>c.count),
   fineCounts:fine.clusters.map(c=>c.count),listTotalMatches:true,keywordAndCategoryFilters:true,
   markerDetailsOptIn:true,approvedNamesAndCategory:true,groupedCellHasNoMarker:true,legacyShapeUnchanged:true,
   malformedNoticeVersionAndUriFailClosed:true,noticeRestoredSuccessfully:true,
   includesBoundaryPoint:true,cultureRevocationClearsClusters:true},
  spatialQueryPlan:{outsideRows:scale,indexNames:[...new Set(nodes.flatMap(n=>n["Index Name"]?[n["Index Name"]]:[]))],executionMs:details["Execution Time"],sharedHitBlocks:details.Plan["Shared Hit Blocks"]}}));
}finally{
 await app.close();
 await db.end();
}
