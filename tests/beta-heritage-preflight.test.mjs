import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {LICENSES} from "../packages/platform-contract/rights.ts";

const script=fileURLToPath(new URL("../scripts/preflight-beta-heritage.ts",import.meta.url));
const digest=n=>n.toString(16).padStart(64,"0");
const backupReceiptSha256=digest(1);
const rightsNotice={code:"OGDL-1.0",rawLabel:"OGDL-1.0",version:LICENSES["OGDL-1.0"].version,officialUri:LICENSES["OGDL-1.0"].uri,
 labelState:"verified",sourceTitle:"Synthetic source title",sourceUri:"https://example.com/source",provider:"Synthetic provider",
 creator:null,rightsHolder:null,attribution:"Synthetic source attribution",sourceVersion:"test-v1",adaptation:"none",modificationNote:null,
 rightsState:"approved",cultureState:"approved",sourceChecked:true,conditionsChecked:true,markerVerified:false};
const record=(n,legacyVisibility="precise",kind="places")=>({sourceRef:digest(n+100),recordSha256:digest(n+200),kind,legacyVisibility});
const review=(row,n,visibility="precise")=>({sourceRef:row.sourceRef,recordSha256:row.recordSha256,targetRecordId:digest(n+300),visibility,rightsNotice,
 rightsEvidenceSha256:digest(n+400),cultureEvidenceSha256:digest(n+500),spatialEvidenceSha256:visibility==="content"?null:digest(n+600)});
const manifest=records=>({schemaVersion:"1.0.0",backupReceiptSha256,records});
const publicItem=(row,mapping)=>({id:mapping.targetRecordId,kind:row.kind,title:"Synthetic destination title",indigenousTitle:null,
 category:row.kind==="culture"?"history":"facility",summary:"Synthetic summary",body:[],tribes:[],visibility:mapping.visibility,
 area:mapping.visibility==="approximate"?"Synthetic area":null,point:mapping.visibility==="precise"?[121.12,22.86]:null,
 rights:mapping.rightsNotice,publishedAt:"2026-12-08T01:00:00.000Z"});
function bind(mapping,item){
 const payload=typeof item==="string"?item:JSON.stringify(item);
 return {reviewed:{...mapping,targetPayloadSha256:createHash("sha256").update(payload,"utf8").digest("hex")},
  destination:{targetRecordId:mapping.targetRecordId,payload}};
}

function run(inventory,reviews,expected=backupReceiptSha256,destinations){
 const dir=mkdtempSync(join(tmpdir(),"pinu-beta-preflight-"));
 const inventoryPath=join(dir,"inventory.json"),reviewsPath=join(dir,"reviews.json"),destinationsPath=join(dir,"destinations.json");
 try{
  writeFileSync(inventoryPath,typeof inventory==="string"?inventory:JSON.stringify(inventory));
  writeFileSync(reviewsPath,JSON.stringify(reviews));
  const args=[script,expected,inventoryPath,reviewsPath];
  if(destinations!==undefined){
   writeFileSync(destinationsPath,JSON.stringify(destinations));
   args.push(destinationsPath);
  }
  const result=spawnSync(process.execPath,args,{encoding:"utf8"});
  assert.equal(result.stderr,"");
  assert.doesNotMatch(result.stdout,/Synthetic source|Synthetic destination|example\.com|inventory\.json|reviews\.json|destinations\.json|121\.12/);
  const report=JSON.parse(result.stdout);
  assert.equal(report.writes,0);
  assert.equal(report.publications,0);
  return {code:result.status,report};
 }finally{rmSync(dir,{recursive:true,force:true});}
}

test("same backup, reviews and exact public payloads allow only isolated rehearsal",()=>{
 const culture=record(1,"content","culture"),precise=record(2),reduced=record(3),approximate=record(4,"approximate");
 const rows=[culture,precise,reduced,approximate];
 const mappings=[review(culture,1,"content"),review(precise,2),review(reduced,3,"approximate"),review(approximate,4,"content")];
 const bound=mappings.map((mapping,i)=>bind(mapping,publicItem(rows[i],mapping)));
 const {code,report}=run(manifest(rows),manifest(bound.map(row=>row.reviewed)),backupReceiptSha256,manifest(bound.map(row=>row.destination)));
 assert.equal(code,0);
 assert.deepEqual(report,{schemaVersion:"1.0.0",mode:"preflight",writes:0,publications:0,
  decision:"ready_for_isolated_rehearsal",inventoryRecords:4,reviewRecords:4,eligibleForIsolatedRehearsal:4,held:0,heldByReason:{}});
});

test("restricted records, stale reviews and unsupported rights stay held with actionable counts",()=>{
 const rows=[record(1,"private"),record(2,"restricted"),record(3,"unknown"),record(4),record(5),record(6,"approximate"),
  record(7),record(8),record(9),record(10),record(11),record(12,"content","culture"),record(13),record(14)];
 const mapping=rows.map((row,i)=>review(row,i,i===11?"content":"precise"));
 Object.assign(mapping[4],{recordSha256:digest(9999)});
 Object.assign(mapping[6],{rightsNotice:{...rightsNotice,version:"2.0"}});
 Object.assign(mapping[7],{rightsNotice:{...rightsNotice,cultureState:"pending"}});
 Object.assign(mapping[8],{cultureEvidenceSha256:null});
 Object.assign(mapping[9],{cultureEvidenceSha256:mapping[9].rightsEvidenceSha256});
 Object.assign(mapping[10],{spatialEvidenceSha256:null});
 Object.assign(mapping[11],{spatialEvidenceSha256:digest(999)});
 Object.assign(mapping[12],{spatialEvidenceSha256:mapping[12].rightsEvidenceSha256});
 const {reviewed,destination}=bind(mapping[13],publicItem(rows[13],mapping[13]));
 mapping[13]=reviewed;
 mapping.splice(3,1);
 const {code,report}=run(manifest(rows),manifest(mapping),backupReceiptSha256,manifest([destination]));
 assert.equal(code,2);
 assert.equal(report.decision,"blocked");
 assert.equal(report.eligibleForIsolatedRehearsal,1);
 assert.equal(report.held,13);
 assert.deepEqual(report.heldByReason,{LEGACY_VISIBILITY_HELD:3,REVIEW_REQUIRED:1,RECORD_FINGERPRINT_MISMATCH:1,
  VISIBILITY_INCREASE:1,RIGHTS_NOTICE_NOT_PUBLISHABLE:2,RIGHTS_AND_CULTURE_EVIDENCE_REQUIRED:2,
  SPATIAL_EVIDENCE_REQUIRED:2,UNEXPECTED_SPATIAL_EVIDENCE:1});
 assert.ok(!JSON.stringify(report).includes(rows[0].sourceRef));
});

test("metadata-only runs continue to identify holds without declaring rehearsal readiness",()=>{
 const row=record(1),mapping=review(row,1),{reviewed}=bind(mapping,publicItem(row,mapping));
 for(const [m,reason] of [[mapping,"DESTINATION_REVIEW_BINDING_REQUIRED"],[reviewed,"DESTINATION_PAYLOAD_REQUIRED"]]){
  const {code,report}=run(manifest([row]),manifest([m]));
  assert.equal(code,2);
  assert.equal(report.eligibleForIsolatedRehearsal,0);
  assert.deepEqual(report.heldByReason,{[reason]:1});
 }
});

test("changed destination bytes, embedded private fields, and conflicting review data stay held",()=>{
 const row=record(1),mapping=review(row,1),item=publicItem(row,mapping),original=bind(mapping,item);
 const approximate=record(2,"approximate"),areaMapping=review(approximate,2,"approximate"),areaItem=publicItem(approximate,areaMapping);
 const originalArea=bind(areaMapping,areaItem);
 const cases=[
  [row,{reviewed:original.reviewed,destination:{...original.destination,payload:JSON.stringify({...item,point:[121.13,22.86]})}},
   "DESTINATION_PAYLOAD_FINGERPRINT_MISMATCH"],
  [approximate,{reviewed:originalArea.reviewed,destination:{...originalArea.destination,payload:JSON.stringify({...areaItem,area:"Changed area"})}},
   "DESTINATION_PAYLOAD_FINGERPRINT_MISMATCH"],
  [row,bind(mapping,{...item,privateGeom:[121.13,22.86]}),"INVALID_DESTINATION_PAYLOAD"],
  [row,bind(mapping,{...item,point:[181,22.86]}),"INVALID_DESTINATION_PAYLOAD"],
  [row,bind(mapping,{...item,title:"\ud800"}),"INVALID_DESTINATION_PAYLOAD"],
  [row,bind(mapping,original.destination.payload.replace('"point":','"point":[121.13,22.86],"point":')),"INVALID_DESTINATION_PAYLOAD"],
  [row,bind(mapping,{...item,rights:{...item.rights,attribution:"Changed attribution"}}),"DESTINATION_REVIEW_MISMATCH"],
  [row,bind(mapping,{...item,id:digest(1000)}),"DESTINATION_REVIEW_MISMATCH"],
  [row,bind(mapping,{...item,visibility:"approximate",area:"Synthetic area",point:null}),"DESTINATION_REVIEW_MISMATCH"]
 ];
 for(const [source,bound,reason] of cases){
  const {code,report}=run(manifest([source]),manifest([bound.reviewed]),backupReceiptSha256,manifest([bound.destination]));
  assert.equal(code,2);
  assert.equal(report.eligibleForIsolatedRehearsal,0);
  assert.deepEqual(report.heldByReason,{[reason]:1});
 }
});

test("destination manifests are tied to the receipt and unambiguous reviewed targets",()=>{
 const row=record(1),mapping=review(row,1),{reviewed,destination}=bind(mapping,publicItem(row,mapping));
 for(const [destinations,reason] of [
  [{...manifest([destination]),backupReceiptSha256:digest(2)},"BACKUP_RECEIPT_MISMATCH"],
  [manifest([{...destination,payload:{}}]),"INVALID_DESTINATIONS"],
  [manifest([destination,destination]),"DUPLICATE_DESTINATION"],
  [manifest([{...destination,targetRecordId:digest(77)}]),"ORPHAN_DESTINATION"]
 ]){
  const {code,report}=run(manifest([row]),manifest([reviewed]),backupReceiptSha256,destinations);
  assert.equal(code,2);
  assert.equal(report.code,reason);
 }
});

const projectionPath=process.env.PINU_BETA_HERITAGE_FIXTURE_PROJECTION;
if(projectionPath)test("a projected PostGIS item is bound to its reviewed public coordinate bytes",()=>{
 const item=JSON.parse(readFileSync(projectionPath,"utf8"));
 const row=record(101),mapping={...review(row,101),targetRecordId:"1".repeat(64),rightsNotice:{...rightsNotice,
  rawLabel:"Synthetic verified licence",sourceTitle:"Synthetic source",attribution:"Synthetic attribution",sourceVersion:"fixture-v1"}};
 assert.deepEqual(item.point,[12,13]);
 assert.deepEqual(item.rights,mapping.rightsNotice);
 const bound=bind(mapping,item);
 const good=run(manifest([row]),manifest([bound.reviewed]),backupReceiptSha256,manifest([bound.destination]));
 assert.equal(good.code,0);
 assert.equal(good.report.eligibleForIsolatedRehearsal,1);
 const changed={...bound.destination,payload:JSON.stringify({...item,point:[15,16]})};
 const blocked=run(manifest([row]),manifest([bound.reviewed]),backupReceiptSha256,manifest([changed]));
 assert.equal(blocked.code,2);
 assert.deepEqual(blocked.report.heldByReason,{DESTINATION_PAYLOAD_FINGERPRINT_MISMATCH:1});
});

test("malformed manifests, unbound backups and ambiguous mappings fail closed",()=>{
 const first=record(1),second=record(2),reviewFirst=review(first,1),reviewSecond=review(second,2);
 for(const [inventory,reviews,expected,error] of [
  [manifest([]),manifest([]),backupReceiptSha256,"INVALID_OR_EMPTY_INVENTORY"],
  ['{"Synthetic source payload":',manifest([]),backupReceiptSha256,"INVALID_OR_EMPTY_INVENTORY"],
  [manifest([{...first,legacyVisibility:"published"}]),manifest([]),backupReceiptSha256,"INVALID_OR_EMPTY_INVENTORY"],
  [manifest([first]),manifest([{...reviewFirst,recordSha256:reviewFirst.recordSha256+"\n"}]),backupReceiptSha256,"INVALID_REVIEWS"],
  [manifest([first]),manifest([reviewFirst]),digest(999),"BACKUP_RECEIPT_MISMATCH"],
  [manifest([first,first]),manifest([reviewFirst]),backupReceiptSha256,"DUPLICATE_SOURCE"],
  [manifest([first]),manifest([reviewFirst,reviewFirst]),backupReceiptSha256,"DUPLICATE_REVIEW"],
  [manifest([first,second]),manifest([reviewFirst,{...reviewSecond,targetRecordId:reviewFirst.targetRecordId}]),backupReceiptSha256,"DUPLICATE_TARGET"],
  [manifest([first]),manifest([reviewSecond]),backupReceiptSha256,"ORPHAN_REVIEW"]
 ]){
  const {code,report}=run(inventory,reviews,expected);
  assert.equal(code,2);
  assert.deepEqual(report,{schemaVersion:"1.0.0",mode:"preflight",writes:0,publications:0,decision:"blocked",code:error});
 }
});
