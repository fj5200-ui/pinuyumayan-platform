import assert from "node:assert/strict";
import Fastify from "fastify";
import pg from "pg";
import {registerHeritage} from "../apps/api/src/heritage.ts";

// Use a disposable PostGIS instance with API migrations 001 through 009 applied.
const fixtureDatabase="pinu_r29_heritage_fixture";
assert.equal(process.env.PGDATABASE,fixtureDatabase);
const db=new pg.Client();
const app=Fastify({logger:false});
const id=digit=>digit.repeat(64);
const approved=id("b"),pending=id("c");
const list="/api/v1/heritage/places";
const bbox="120.8,22.6,121.3,23.1";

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
   ($8,2,$9,'places','Viewport withdrawal','facility','Fixture','content',NULL,NULL,NULL,false,NULL,now()-interval '1 hour',now())`,[..."12345678"].map(id).concat(approved,pending));

 registerHeritage(app,db);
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
 assert.deepEqual(unbounded.items.map(({id})=>id),[..."1234"].map(id));
 assert.equal(unbounded.items[3].point,null);
 assert.equal(unbounded.items[3].area,"Fixture region");
 assert.deepEqual((await get(`${list}/${id("3")}`)).point,[122,24]);
 await db.query("RESET ROLE");
 await db.query("UPDATE platform_heritage.rights_records SET culture_state='denied' WHERE id=$1",[approved]);
 await db.query("SET LOCAL ROLE status_reader_writer");
 assert.equal((await get(`${list}?bbox=${bbox}`)).total,0);
 await db.query("ROLLBACK");
 assert.equal((await db.query("SELECT count(*)::integer AS total FROM platform_heritage.rights_records")).rows[0].total,0);
 console.log(JSON.stringify({scope:"isolated PostGIS/Fastify synthetic fixture",...version,role:role.rows[0].name,viewportCounts:[2,2,2,0],publishesBoundary:true,excludesPrivateApproximatePendingFutureAndWithdrawn:true,unboundedPreservesApproximate:true,cultureRevocationRemovesResults:true,rollbackVerified:true}));
}finally{
 await app.close();
 await db.end();
}
