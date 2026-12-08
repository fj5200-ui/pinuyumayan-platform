import {readFileSync} from "node:fs";
import {isId,isKind,type HeritageKind,type PublicVisibility} from "../packages/platform-contract/heritage.ts";
import {isRightsNotice,mayPublish} from "../packages/platform-contract/rights.ts";

// node scripts/preflight-beta-heritage.ts EXPECTED_BACKUP_RECEIPT_SHA256 INVENTORY_JSON REVIEWS_JSON
// Supply opaque record keys and fingerprints from the verified isolated backup copy.
// Evidence digests refer to existing review records. This process checks the supplied mapping only and emits counts.
type LegacyVisibility=PublicVisibility|"restricted"|"private"|"unknown";
type SourceRecord={sourceRef:string;recordSha256:string;kind:HeritageKind;legacyVisibility:LegacyVisibility};
type ReviewRecord={sourceRef:string;recordSha256:string;targetRecordId:string;visibility:PublicVisibility;
 rightsNotice:unknown;rightsEvidenceSha256:string|null;cultureEvidenceSha256:string|null;spatialEvidenceSha256:string|null};
type Manifest<T>={schemaVersion:"1.0.0";backupReceiptSha256:string;records:T[]};

const precision={content:0,approximate:1,precise:2} satisfies Record<PublicVisibility,number>;
const isDigest=(x:unknown):x is string=>isId(x)&&x.length===64;
const isOptionalDigest=(x:unknown):x is string|null=>x===null||isDigest(x);
const isVisibility=(x:unknown):x is PublicVisibility=>typeof x==="string"&&Object.hasOwn(precision,x);
const isLegacyVisibility=(x:unknown):x is LegacyVisibility=>isVisibility(x)||x==="restricted"||x==="private"||x==="unknown";
const fields=(x:unknown,keys:string[]):x is Record<string,unknown>=>
 typeof x==="object"&&x!==null&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(key=>Object.hasOwn(x,key));

function isSource(x:unknown):x is SourceRecord{
 return fields(x,["sourceRef","recordSha256","kind","legacyVisibility"])&&isDigest(x.sourceRef)&&isDigest(x.recordSha256)&&
  isKind(x.kind)&&isLegacyVisibility(x.legacyVisibility)&&
  !(x.kind==="culture"&&(x.legacyVisibility==="approximate"||x.legacyVisibility==="precise"));
}

function isReview(x:unknown):x is ReviewRecord{
 return fields(x,["sourceRef","recordSha256","targetRecordId","visibility","rightsNotice","rightsEvidenceSha256","cultureEvidenceSha256","spatialEvidenceSha256"])&&
  isDigest(x.sourceRef)&&isDigest(x.recordSha256)&&isDigest(x.targetRecordId)&&isVisibility(x.visibility)&&
  isOptionalDigest(x.rightsEvidenceSha256)&&isOptionalDigest(x.cultureEvidenceSha256)&&isOptionalDigest(x.spatialEvidenceSha256);
}

function readManifest<T>(path:string,validate:(row:unknown)=>row is T):Manifest<T>|null{
 try{
  const value:unknown=JSON.parse(readFileSync(path,"utf8"));
  if(!fields(value,["schemaVersion","backupReceiptSha256","records"])||value.schemaVersion!=="1.0.0"||
   !isDigest(value.backupReceiptSha256)||!Array.isArray(value.records)||!value.records.every(validate))return null;
  return {schemaVersion:value.schemaVersion,backupReceiptSha256:value.backupReceiptSha256,records:value.records};
 }catch{return null;}
}

function holdReason(source:SourceRecord,review:ReviewRecord|undefined){
 if(!isVisibility(source.legacyVisibility))return "LEGACY_VISIBILITY_HELD";
 if(!review)return "REVIEW_REQUIRED";
 if(source.recordSha256!==review.recordSha256)return "RECORD_FINGERPRINT_MISMATCH";
 if(precision[review.visibility]>precision[source.legacyVisibility])return "VISIBILITY_INCREASE";
 if(!isRightsNotice(review.rightsNotice)||!mayPublish(review.rightsNotice))return "RIGHTS_NOTICE_NOT_PUBLISHABLE";
 if(!review.rightsEvidenceSha256||!review.cultureEvidenceSha256||review.rightsEvidenceSha256===review.cultureEvidenceSha256)return "RIGHTS_AND_CULTURE_EVIDENCE_REQUIRED";
 if(review.visibility==="content"&&review.spatialEvidenceSha256!==null)return "UNEXPECTED_SPATIAL_EVIDENCE";
 if(review.visibility!=="content"&&(!review.spatialEvidenceSha256||review.spatialEvidenceSha256===review.rightsEvidenceSha256||
  review.spatialEvidenceSha256===review.cultureEvidenceSha256))return "SPATIAL_EVIDENCE_REQUIRED";
 return null;
}

const report=(result:object)=>console.log(JSON.stringify({schemaVersion:"1.0.0",mode:"preflight",writes:0,publications:0,...result}));
function fail(code:string){report({decision:"blocked",code});return 2;}

function main(args:string[]){
 if(args.length!==3||!isDigest(args[0]))return fail("EXPECTED_RECEIPT_DIGEST_AND_TWO_MANIFEST_PATHS");
 const [receiptSha256,inventoryPath,reviewsPath]=args;
 const inventory=readManifest(inventoryPath,isSource);
 if(!inventory||!inventory.records.length)return fail("INVALID_OR_EMPTY_INVENTORY");
 const reviews=readManifest(reviewsPath,isReview);
 if(!reviews)return fail("INVALID_REVIEWS");
 if(inventory.backupReceiptSha256!==receiptSha256||reviews.backupReceiptSha256!==receiptSha256)return fail("BACKUP_RECEIPT_MISMATCH");
 const knownSources=new Set(inventory.records.map(row=>row.sourceRef));
 if(knownSources.size!==inventory.records.length)return fail("DUPLICATE_SOURCE");
 const reviewsBySource=new Map(reviews.records.map(row=>[row.sourceRef,row]));
 if(reviewsBySource.size!==reviews.records.length)return fail("DUPLICATE_REVIEW");
 if(new Set(reviews.records.map(row=>row.targetRecordId)).size!==reviews.records.length)return fail("DUPLICATE_TARGET");
 if(reviews.records.some(row=>!knownSources.has(row.sourceRef)))return fail("ORPHAN_REVIEW");

 const heldByReason:Record<string,number>={};
 let eligibleForIsolatedRehearsal=0;
 for(const source of inventory.records){
  const reason=holdReason(source,reviewsBySource.get(source.sourceRef));
  if(reason)heldByReason[reason]=(heldByReason[reason]??0)+1;
  else eligibleForIsolatedRehearsal++;
 }
 const held=inventory.records.length-eligibleForIsolatedRehearsal;
 report({decision:held?"blocked":"ready_for_isolated_rehearsal",inventoryRecords:inventory.records.length,
  reviewRecords:reviews.records.length,eligibleForIsolatedRehearsal,held,heldByReason});
 return held?2:0;
}

process.exitCode=main(process.argv.slice(2));
