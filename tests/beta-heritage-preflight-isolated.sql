-- Run against a fresh, isolated PostGIS database with MAIN migrations applied.
BEGIN;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

DO $$
DECLARE
 source_id text := repeat('a', 64);
 review_id text := repeat('b', 64);
 denied_id text := repeat('c', 64);
 pending_id text := repeat('d', 64);
 approved_notice jsonb := jsonb_build_object(
  'code', 'OGDL-1.0', 'rawLabel', 'Synthetic verified licence', 'version', '1.0',
  'officialUri', 'https://data.gov.tw/license', 'labelState', 'verified',
  'sourceTitle', 'Synthetic source', 'sourceUri', 'https://example.com/source',
  'provider', 'Synthetic provider', 'creator', NULL, 'rightsHolder', NULL,
  'attribution', 'Synthetic attribution', 'sourceVersion', 'fixture-v1',
  'adaptation', 'none', 'modificationNote', NULL,
  'rightsState', 'approved', 'cultureState', 'approved', 'sourceChecked', true,
  'conditionsChecked', true, 'markerVerified', false
 );
BEGIN
 IF current_database() <> 'pinu_r45_heritage_fixture' OR EXISTS (SELECT 1 FROM platform_heritage.source_records) THEN
  RAISE EXCEPTION 'Expected an empty disposable heritage fixture database';
 END IF;

 INSERT INTO platform_heritage.research_batches(id, source_commit, source_sha256, receipt)
 VALUES ('r45-beta-heritage-fixture', repeat('e', 40), repeat('f', 64), '{}');

 INSERT INTO platform_heritage.source_records(
  id, batch_id, domain, source_key, title, provider, declared_license, source_payload
 ) VALUES (source_id, 'r45-beta-heritage-fixture', 'gis', 'synthetic-source',
  'Synthetic source', 'Synthetic provider', 'OGDL-1.0', '{"fixturePrivateSource":true}');

 INSERT INTO platform_heritage.rights_records(
  id, source_id, record_key, unit, label_raw, license_code, label_state, location_rights,
  content_rights, media_rights, culture_conditions, spatial_quality, upstream_decision,
  upstream_payload, rights_state
 ) VALUES
  (review_id, source_id, 'review', 'fixture', 'OGDL-1.0', 'OGDL-1.0', 'reported', 'fixture',
   'fixture', 'fixture', 'fixture', 'fixture', 'legacy-public-flag', '{}', 'pending'),
  (denied_id, source_id, 'denied', 'fixture', 'OGDL-1.0', 'OGDL-1.0', 'reported', 'fixture',
   'fixture', 'fixture', 'fixture', 'fixture', 'legacy-public-flag', '{}', 'denied'),
  (pending_id, source_id, 'unreviewed', 'fixture', 'OGDL-1.0', 'OGDL-1.0', 'reported', 'fixture',
   'fixture', 'fixture', 'fixture', 'fixture', 'legacy-public-flag', '{}', 'pending');

 INSERT INTO platform_heritage.publication_versions(
  id, revision, rights_id, kind, title, indigenous_title, category, summary, visibility,
  public_area, private_geom, public_geom, spatial_approved, spatial_evidence, effective_at
 ) VALUES
  (repeat('1', 64), 1, review_id, 'places', 'Synthetic approved place', 'Synthetic second title',
   'facility', 'Synthetic summary', 'precise', 'Synthetic public area',
   ST_SetSRID(ST_MakePoint(15, 16), 4326), ST_SetSRID(ST_MakePoint(12, 13), 4326),
   true, 'Synthetic spatial approval', statement_timestamp() - interval '1 hour'),
  (repeat('2', 64), 1, review_id, 'places', 'Synthetic restricted place', NULL, 'facility',
   'Synthetic summary', 'restricted', NULL, ST_SetSRID(ST_MakePoint(15, 16), 4326),
   NULL, false, NULL, statement_timestamp() - interval '1 hour'),
  (repeat('3', 64), 1, denied_id, 'culture', 'Synthetic denied item', NULL, 'history',
   'Synthetic summary', 'content', NULL, NULL, NULL, false, NULL, statement_timestamp() - interval '1 hour'),
  (repeat('4', 64), 1, pending_id, 'culture', 'Synthetic unreviewed item', NULL, 'history',
   'Synthetic summary', 'content', NULL, NULL, NULL, false, NULL, statement_timestamp() - interval '1 hour');

 IF EXISTS (SELECT 1 FROM platform_heritage.public_items)
  OR NOT EXISTS (SELECT 1 FROM platform_heritage.intake_counts
                 WHERE domain = 'gis' AND sources = 1 AND records = 3 AND approved = 0) THEN
  RAISE EXCEPTION 'The declared source licence must not approve individual items';
 END IF;

 UPDATE platform_heritage.rights_records
 SET label_state = 'verified', source_checked = true, conditions_checked = true,
  rights_state = 'approved', rights_evidence = 'Synthetic record rights approval',
  notice = approved_notice || '{"fixturePrivateNotice":true}'::jsonb
 WHERE id = review_id;

 IF EXISTS (SELECT 1 FROM platform_heritage.public_items) THEN
  RAISE EXCEPTION 'Record rights approval must not substitute for cultural approval';
 END IF;

 UPDATE platform_heritage.rights_records
 SET culture_state = 'approved', culture_evidence = 'Synthetic record culture approval'
 WHERE id = review_id;

 IF NOT EXISTS (SELECT 1 FROM platform_heritage.intake_counts
                WHERE domain = 'gis' AND sources = 1 AND records = 3 AND approved = 1)
  OR (SELECT count(*) FROM platform_heritage.public_items) <> 1
  OR NOT EXISTS (
   SELECT 1 FROM platform_heritage.public_items
   WHERE id = repeat('1', 64) AND title = 'Synthetic approved place'
    AND "indigenousTitle" = 'Synthetic second title' AND category = 'facility'
    AND visibility = 'precise' AND area = 'Synthetic public area' AND point = '[12,13]'::jsonb
    AND rights = approved_notice
  ) THEN
  RAISE EXCEPTION 'Only the approved fixture may expose its unchanged public point and rights notice';
 END IF;

 IF EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'platform_heritage' AND table_name = 'public_items'
   AND column_name IN ('private_geom', 'source_payload', 'upstream_payload', 'rights_evidence', 'culture_evidence')
 ) THEN
  RAISE EXCEPTION 'The public projection exposes a private field';
 END IF;
END;
$$;

SET LOCAL ROLE status_reader_writer;
DO $$
BEGIN
 IF (SELECT count(*) FROM platform_heritage.public_items) <> 1
  OR NOT EXISTS (SELECT 1 FROM platform_heritage.public_items WHERE id = repeat('1', 64) AND point = '[12,13]'::jsonb)
  OR has_table_privilege(current_user, 'platform_heritage.publication_versions', 'SELECT') THEN
  RAISE EXCEPTION 'The public reader can see more than the approved projection';
 END IF;
 RAISE NOTICE 'PASS isolated heritage publication and private geometry boundaries';
END;
$$;

\if :{?emit_destination_projection}
\pset format unaligned
\pset tuples_only on
SELECT row_to_json(item)::text
FROM platform_heritage.public_items item
WHERE id = repeat('1', 64);
\endif

ROLLBACK;
