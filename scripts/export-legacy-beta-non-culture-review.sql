-- Private review queue only. This does not grant rights, import or publish records.
-- Compare every sourceRef and recordSha256 with the fixed audit snapshot before use.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL TIME ZONE 'UTC';
WITH
c AS MATERIALIZED (SELECT * FROM pinu_ingest.beta_restored_catalog_rows WHERE kind IN ('language','news','tribe')),
d AS MATERIALIZED (SELECT * FROM pinu_ingest.beta_restored_detail_rows WHERE kind IN ('language','news','tribe')),
s AS MATERIALIZED (
 SELECT source_system AS sys,source_table AS tbl,source_id::text AS sid,source_row_sha256 AS digest,review_state,payload
 FROM pinu_ingest.source_rows WHERE source_table IN ('contents','citations','content_revisions','rights_records')
),
queue AS (
 SELECT encode(sha256(convert_to(jsonb_build_array(c.legacy_evidence->>'sourceSystem',c.legacy_evidence->>'sourceId')::text,'UTF8')),'hex') AS source_ref,
 encode(sha256(convert_to(jsonb_build_array(to_jsonb(c),to_jsonb(d))::text,'UTF8')),'hex') AS record_digest,
 c.kind AS kind,c.legacy_evidence->>'sourceSystem' AS source_system,c.legacy_evidence->>'sourceId' AS source_id,
 src.digest AS source_digest, rev.sid AS revision_id, rev.digest AS revision_digest,
 cit.sid AS citation_id,cit.digest AS citation_digest,cit.payload->>'public_url' AS citation_url,
 ri.sid AS rights_id,ri.digest AS rights_digest,ri.payload->>'evidence_present'='true' AS evidence_present,
 ri.payload->>'evidence_public_url' AS evidence_public_url,ri.payload->>'evidence_sha256' AS rights_evidence_digest,
 (src.review_state='pending' AND rev.review_state='pending' AND cit.review_state='pending' AND ri.review_state='pending') AS all_pending
 FROM c JOIN d USING(id)
 JOIN s src ON src.sys=c.legacy_evidence->>'sourceSystem' AND src.tbl='contents' AND src.sid=c.legacy_evidence->>'sourceId' AND src.digest=c.legacy_evidence->>'sourceRowSha256'
 JOIN s rev ON rev.sys=src.sys AND rev.tbl='content_revisions' AND rev.sid=c.legacy_evidence->>'revisionId' AND rev.digest=c.legacy_evidence->>'revisionRowSha256'
 JOIN s cit ON cit.sys=src.sys AND cit.tbl='citations' AND cit.sid=c.legacy_evidence->>'citationId' AND cit.digest=c.legacy_evidence->>'citationRowSha256'
 JOIN s ri ON ri.sys=src.sys AND ri.tbl='rights_records' AND ri.sid=c.legacy_evidence->>'rightsId' AND ri.digest=c.legacy_evidence->>'rightsRowSha256'
)
SELECT coalesce(jsonb_agg(to_jsonb(queue)||jsonb_build_object('review_state','review_required','publish_allowed',false) ORDER BY source_ref),'[]'::jsonb) FROM queue;
COMMIT;
