#!/usr/bin/env python3
"""Read-only intake of exact GIS R35 and CULTURE R46 snapshots. No approval or coordinate generation."""
import pathlib,sqlite3,hashlib,json,sys,collections
if len(sys.argv)!=4:raise SystemExit("usage: prepare-heritage-import.py GIS_SQLITE CULTURE_JSON R33_MANIFEST")
gp,cp,rp=map(pathlib.Path,sys.argv[1:])
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(gp)=="14d82975bf311673329d2e2e656fbbada22ca4a25215255db64f7a457f8e18ec"
raw=cp.read_bytes()
assert hashlib.sha1(("blob "+str(len(raw))+"\0").encode()+raw).hexdigest()=="72f845352f51a5bd6ea43ca730d1265a74537a27"
r33=json.loads(rp.read_text())
assert r33["db_sha256"]=="88b9bf8e927ced015e75cd2fbe85397b8c6cba06b02ead9047f914ecb7b8da67"
assert r33["source_crs_confirmed"]==0 and r33["formal_publication"]==0
j=lambda v:json.dumps(v,ensure_ascii=False,separators=(",",":"))
key=lambda *v:hashlib.sha256("\n".join(v).encode()).hexdigest()
code_names={"OGDL-1.0","ODbL-1.0","UNKNOWN"}
gis_batch="GIS-R35-20261207"
culture_batch="CULTURE-R46-20261207"
batches=[[gis_batch,"b1a59b0b319977f3ab3c047e3977133a4e05eb06",sha(gp),j({"sourceRows":40,"rightsRows":3589,"R33":r33,"adoption":"metadata-and-rights-only","publication":0})],[culture_batch,"c208c07373201539a2f46e8256002d34e31d8303",sha(cp),j({"blob":"72f845352f51a5bd6ea43ca730d1265a74537a27","adoption":"record-and-component-evidence-only","publication":0})]]
sources=[];records=[]
c=sqlite3.connect("file:"+str(gp.resolve())+"?mode=ro",uri=True);c.row_factory=sqlite3.Row
assert c.execute("PRAGMA quick_check").fetchone()[0]=="ok"
assert c.execute("PRAGMA foreign_key_check").fetchall()==[]
sources_by_id={}
for row in c.execute("SELECT * FROM source_register ORDER BY dataset_id"):
 p=json.loads(row["payload"]);assert p["dataset_id"]==row["dataset_id"] and p["license"]==row["license"]
 assert p["formal_publication"]=="not_approved" and p["record_rights_inherited"] is False and p["license"] in code_names
 sid=key(gis_batch,row["dataset_id"]);sources_by_id[row["dataset_id"]]=sid
 sources.append([sid,gis_batch,"gis",row["dataset_id"],p["title"],p["provider"],p.get("source_uri"),row["license"],row["license_uri"],j(p)])
assert len(sources)==40
for row in c.execute("SELECT * FROM record_rights ORDER BY dataset_id,source_record_id"):
 p=json.loads(row["payload"]);sid=sources_by_id[row["dataset_id"]]
 assert p["dataset_id"]==row["dataset_id"] and p["source_record_id"]==row["source_record_id"]
 assert p["formal_publication"]=="not_approved" and p["record_license_inferred"] is False
 assert p.get("record_marker_uri") is None and p.get("media_marker_uri") is None
 for k in ("decision","location_rights","content_rights","media_rights","culture_conditions"):assert p[k]==row[k]
 records.append([key(sid,row["source_record_id"]),sid,row["source_record_id"],p["record_unit"],p.get("source_license") or "", "UNKNOWN","reported" if p.get("source_license") not in (None,"UNKNOWN") else "unknown",row["location_rights"],row["content_rights"],row["media_rights"],row["culture_conditions"],p["spatial_quality"],row["decision"],j(p)])
assert len(records)==3589
d=json.loads(raw);assert len(d["records"])==7 and d["checkpoint"]["final_publication_cleared"]==0
asset_count=0
for p in d["records"]:
 assert p["publication_status"]=="review_required" and p["ai_training_status"]=="not_cleared"
 sid=key(culture_batch,p["id"])
 sources.append([sid,culture_batch,"culture",p["id"],p["title"],p["institution"],p["source_url"],p.get("text_license"),None,j({k:v for k,v in p.items() if k!="assets"})])
 records.append([key(sid,"record"),sid,"record","research_record",p.get("text_license") or "","UNKNOWN","reported" if p.get("text_license") else "unknown","not_applicable","source_review_pending","separate_asset_review",p.get("culture_permission","not_cleared"),"not_applicable",p["publication_status"],j({k:v for k,v in p.items() if k!="assets"})])
 for a in p.get("assets",[]):
  code="UNKNOWN"
  if a.get("license_raw")=="CC0" and a.get("version")=="1.0" and a.get("license_uri")=="https://creativecommons.org/publicdomain/zero/1.0/deed.zh-hant":code="CC0-1.0"
  elif a.get("license_raw")=="歷史紀錄：CC BY-NC-SA 3.0 TW" and a.get("version")=="3.0" and a.get("license_uri")=="https://creativecommons.org/licenses/by-nc-sa/3.0/tw/deed.zh-hant":code="CC-BY-NC-SA-3.0-TW"
  rk="asset:"+a["asset_id"]
  records.append([key(sid,rk),sid,rk,a["asset_type"],a.get("license_raw") or "",code,"reported" if a.get("license_raw") else "unknown","not_applicable","separate_field_review","source_review_pending",p.get("culture_permission","not_cleared"),"not_applicable",a["rights_status"],j(a)])
  asset_count+=1
assert len(sources)==47 and len(records)==3605 and asset_count==9
assert len({x[0] for x in records})==len(records)
def copy(table,cols,rows):
 print("COPY platform_heritage."+table+" ("+",".join(cols)+") FROM STDIN WITH (FORMAT csv, NULL '__PINU_SQL_NULL__');")
 for row in rows:print(",".join("__PINU_SQL_NULL__" if v is None else '"'+str(v).replace('"','""')+'"' for v in row))
 print(r"\.")
print("BEGIN;")
print("SET LOCAL lock_timeout='5s';")
copy("research_batches",["id","source_commit","source_sha256","receipt"],batches)
copy("source_records",["id","batch_id","domain","source_key","title","provider","source_uri","declared_license","declared_license_uri","source_payload"],sources)
copy("rights_records",["id","source_id","record_key","unit","label_raw","license_code","label_state","location_rights","content_rights","media_rights","culture_conditions","spatial_quality","upstream_decision","upstream_payload"],records)
print("DO $$BEGIN IF (SELECT count(*) FROM platform_heritage.source_records)<>47 OR (SELECT count(*) FROM platform_heritage.rights_records)<>3605 OR (SELECT count(*) FROM platform_heritage.rights_records WHERE rights_state<>'pending' OR culture_state<>'pending' OR source_checked OR conditions_checked)<>0 OR (SELECT count(*) FROM platform_heritage.public_items)<>0 THEN RAISE EXCEPTION 'intake invariant mismatch';END IF;END$$;")
print("COMMIT;")
print(j({"gis":{"sources":40,"rightsRecords":3589,"sqliteSha256":sha(gp),"commit":batches[0][1],"sourceLicenses":dict(collections.Counter(x[7] for x in sources[:40])),"r33DumpSha256":r33["db_sha256"],"candidateGeometries":r33["counts"]["candidates"],"crsConfirmed":0,"geometryImported":0},"culture":{"records":7,"assetRightsRecords":9,"componentCC0Reported":sum(x[5]=="CC0-1.0" for x in records),"historical3TwReported":sum(x[5]=="CC-BY-NC-SA-3.0-TW" for x in records),"sha256":sha(cp),"commit":batches[1][1],"blob":"72f845352f51a5bd6ea43ca730d1265a74537a27"},"sourcesTotal":47,"rightsRowsTotal":3605,"approved":0,"publicItems":0}),file=sys.stderr)
