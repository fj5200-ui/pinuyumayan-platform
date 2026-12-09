-- Read-only lineage audit for the legacy pinu_ingest snapshot.
-- Output is PRIVATE: opaque per-record fingerprints, not publication approval.
-- Run with psql -XqAt -v ON_ERROR_STOP=1 against an isolated restored snapshot.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='60s';
SET LOCAL TIME ZONE 'UTC';
WITH
c AS MATERIALIZED (SELECT * FROM pinu_ingest.beta_restored_catalog_rows),
d AS MATERIALIZED (SELECT * FROM pinu_ingest.beta_restored_detail_rows),
s AS MATERIALIZED (
 SELECT source_system AS sys,source_table AS tbl,source_id::text AS sid,source_row_sha256 AS digest,review_state,payload
 FROM pinu_ingest.source_rows
),
refs AS (
 SELECT c.id,r.tbl,c.legacy_evidence->>'sourceSystem' AS sys,c.legacy_evidence->>r.idkey AS sid,c.legacy_evidence->>r.hashkey AS digest
 FROM c CROSS JOIN (VALUES ('contents','sourceId','sourceRowSha256'),('citations','citationId','citationRowSha256'),
 ('content_revisions','revisionId','revisionRowSha256'),('rights_records','rightsId','rightsRowSha256')) r(tbl,idkey,hashkey)
),
lineage AS (
 SELECT r.tbl,count(*) AS expected,count(s.sid) AS matched,
 count(*) FILTER(WHERE s.digest=r.digest) AS hash_matched,
 count(*) FILTER(WHERE s.review_state='pending') AS pending
 FROM refs r LEFT JOIN s ON (r.sys,r.tbl,r.sid)=(s.sys,s.tbl,s.sid) GROUP BY r.tbl
),
keys AS MATERIALIZED (SELECT legacy_evidence->>'sourceSystem' AS sys,legacy_evidence->>'sourceId' AS sid FROM c),
unprojected AS (
 SELECT s.* FROM s LEFT JOIN keys k USING(sys,sid) WHERE s.tbl='contents' AND k.sid IS NULL
),
inventory AS (
 SELECT encode(sha256(convert_to(jsonb_build_array(c.legacy_evidence->>'sourceSystem',c.legacy_evidence->>'sourceId')::text,'UTF8')),'hex') AS source_ref,
 encode(sha256(convert_to(jsonb_build_array(to_jsonb(c),to_jsonb(d))::text,'UTF8')),'hex') AS record_digest,
 c.kind, c.legacy_evidence->>'visibility' AS prior_visibility, c.legacy_evidence->>'status' AS prior_status
 FROM c JOIN d USING(id)
),
summary AS (
 SELECT jsonb_build_object(
 'catalogue',(SELECT count(*) FROM c),'details',(SELECT count(*) FROM d),
 'sourceRows',(SELECT count(*) FROM s),
 'sourcePending',(SELECT count(*) FROM s WHERE review_state='pending'),
 'activeManifests',(SELECT count(*) FROM pinu_ingest.beta_restoration_manifests WHERE active),
 'unboundActiveManifest',(SELECT count(*) FROM c LEFT JOIN pinu_ingest.beta_restoration_manifests m USING(manifest_sha256) WHERE m.active IS DISTINCT FROM true),
 'catalogueWithoutDetail',(SELECT count(*) FROM c LEFT JOIN d USING(id) WHERE d.id IS NULL),
 'detailWithoutCatalogue',(SELECT count(*) FROM d LEFT JOIN c USING(id) WHERE c.id IS NULL),
 'kindOrManifestMismatch',(SELECT count(*) FROM c JOIN d USING(id) WHERE c.kind IS DISTINCT FROM d.kind OR c.manifest_sha256 IS DISTINCT FROM d.manifest_sha256),
 'duplicateSourceKeys',(SELECT count(*) FROM (SELECT sys,sid FROM keys GROUP BY sys,sid HAVING count(*)>1) t),
 'missingSourceUrl',(SELECT count(*) FROM c WHERE source_url IS NULL OR btrim(source_url)=''),
 'newApprovalNotFalse',(SELECT count(*) FROM c WHERE legacy_evidence->>'newApprovalCreated' IS DISTINCT FROM 'false'),
 'kinds',(SELECT jsonb_object_agg(kind,n) FROM (SELECT kind,count(*) n FROM c GROUP BY kind) t),
 'lineage',(SELECT jsonb_agg(to_jsonb(lineage) ORDER BY tbl) FROM lineage),
 'unprojected',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY status,visibility),'[]'::jsonb) FROM (SELECT payload->>'status' status,payload->>'visibility' visibility,count(*) n FROM unprojected GROUP BY 1,2) t)
 ) AS value
)
SELECT jsonb_build_object('schemaVersion','1.0.0','summary',(SELECT value FROM summary),
 'inventory',(SELECT coalesce(jsonb_agg(jsonb_build_object('sourceRef',source_ref,'recordSha256',record_digest,'kind',kind,
 'priorVisibility',prior_visibility,'priorStatus',prior_status,'mappingState','review_required') ORDER BY source_ref),'[]'::jsonb) FROM inventory));
COMMIT;
