BEGIN;
CREATE SCHEMA platform_heritage;
REVOKE ALL ON SCHEMA platform_heritage FROM PUBLIC;
CREATE TABLE platform_heritage.research_batches(
 id text PRIMARY KEY, source_commit text NOT NULL CHECK(source_commit~'^[0-9a-f]{40}$'), source_sha256 text NOT NULL CHECK(source_sha256~'^[0-9a-f]{64}$'), receipt jsonb NOT NULL, imported_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_heritage.source_records(
 id text PRIMARY KEY CHECK(id~'^[a-f0-9]{64}$'),
 batch_id text NOT NULL REFERENCES platform_heritage.research_batches(id),
 domain text NOT NULL CHECK(domain IN ('gis','culture')),
 source_key text NOT NULL,
 title text NOT NULL, provider text NOT NULL,
 source_uri text,
 declared_license text,
 declared_license_uri text,
 source_payload jsonb NOT NULL,
 UNIQUE(batch_id,source_key)
);
CREATE TABLE platform_heritage.rights_records(
 id text PRIMARY KEY CHECK(id~'^[a-f0-9]{64}$'),
 source_id text NOT NULL REFERENCES platform_heritage.source_records(id),
 record_key text NOT NULL,
 unit text NOT NULL,
 label_raw text NOT NULL,
 license_code text NOT NULL CHECK(license_code IN ('UNKNOWN','OGDL-1.0','ODbL-1.0','CC-BY-4.0','CC-BY-SA-4.0','CC-BY-NC-4.0','CC-BY-ND-4.0','CC-BY-NC-SA-4.0','CC-BY-NC-ND-4.0','CC0-1.0','CC-BY-NC-SA-3.0-TW')),
 label_state text NOT NULL CHECK(label_state IN ('unknown','reported','verified')),
 location_rights text NOT NULL,
 content_rights text NOT NULL,
 media_rights text NOT NULL,
 culture_conditions text NOT NULL,
 spatial_quality text NOT NULL,
 upstream_decision text NOT NULL,
 upstream_payload jsonb NOT NULL,
 rights_state text NOT NULL DEFAULT 'pending' CHECK(rights_state IN ('pending','approved','denied')),
 culture_state text NOT NULL DEFAULT 'pending' CHECK(culture_state IN ('pending','approved','denied')),
 source_checked boolean NOT NULL DEFAULT false,
 conditions_checked boolean NOT NULL DEFAULT false,
 rights_evidence text,
 culture_evidence text,
 notice jsonb,
 UNIQUE(source_id,record_key),
 CHECK(rights_state<>'approved' OR (license_code<>'UNKNOWN' AND label_state='verified' AND source_checked AND conditions_checked AND rights_evidence IS NOT NULL AND length(btrim(rights_evidence))>0 AND notice IS NOT NULL)),
 CHECK(culture_state<>'approved' OR (culture_evidence IS NOT NULL AND length(btrim(culture_evidence))>0))
);
CREATE INDEX rights_source ON platform_heritage.rights_records(source_id);
CREATE TABLE platform_heritage.publication_versions(
 id text NOT NULL CHECK(id~'^[a-f0-9]{64}$'), revision integer NOT NULL CHECK(revision>0),
 rights_id text NOT NULL REFERENCES platform_heritage.rights_records(id),
 kind text NOT NULL CHECK(kind IN ('culture','places')),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
 indigenous_title text, category text NOT NULL,
 summary text NOT NULL CHECK(length(summary) BETWEEN 1 AND 1000),
 body jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(body)='array' AND jsonb_array_length(body)<=30),
 tribes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(tribes)='array' AND jsonb_array_length(tribes)<=20),
 visibility text NOT NULL CHECK(visibility IN ('precise','approximate','content','restricted','private')),
 public_area text,
 private_geom geometry(Geometry,4326),
 public_geom geometry(Point,4326),
 spatial_approved boolean NOT NULL DEFAULT false,spatial_evidence text,
 effective_at timestamptz NOT NULL,
 withdrawn_at timestamptz,
 PRIMARY KEY(id,revision),
 CHECK(kind='places' OR (visibility IN ('content','restricted','private') AND private_geom IS NULL)),
 CHECK(public_geom IS NULL OR (visibility='precise' AND spatial_approved AND spatial_evidence IS NOT NULL AND length(btrim(spatial_evidence))>0 AND ST_IsValid(public_geom) AND NOT ST_IsEmpty(public_geom) AND ST_X(public_geom) BETWEEN -180 AND 180 AND ST_Y(public_geom) BETWEEN -90 AND 90)),
 CHECK(visibility<>'precise' OR (kind='places' AND public_geom IS NOT NULL)),
 CHECK(visibility<>'approximate' OR (kind='places' AND public_geom IS NULL AND public_area IS NOT NULL AND length(btrim(public_area))>0)),
 CHECK(withdrawn_at IS NULL OR withdrawn_at>=effective_at)
);
CREATE INDEX heritage_public_geom ON platform_heritage.publication_versions USING gist(public_geom);
CREATE INDEX heritage_versions_effective ON platform_heritage.publication_versions(id,effective_at DESC,revision DESC);
CREATE TRIGGER immutable_heritage_sources BEFORE UPDATE OR DELETE ON platform_heritage.source_records FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE TRIGGER immutable_heritage_batches BEFORE UPDATE OR DELETE ON platform_heritage.research_batches FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE FUNCTION platform_heritage.protect_version() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'heritage publication history immutable'; END IF;
 IF (to_jsonb(NEW)-'withdrawn_at')<>(to_jsonb(OLD)-'withdrawn_at') OR (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at) THEN RAISE EXCEPTION 'heritage publication history immutable'; END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER immutable_heritage_versions BEFORE UPDATE OR DELETE ON platform_heritage.publication_versions FOR EACH ROW EXECUTE FUNCTION platform_heritage.protect_version();
-- Require an exact rights record; source-level license never authorizes a record.
-- Only deliberately selected public fields are returned. Never serialize private_geom or upstream payloads.
CREATE VIEW platform_heritage.public_items AS
 WITH latest AS (
  SELECT DISTINCT ON(id) * FROM platform_heritage.publication_versions
  WHERE effective_at<=statement_timestamp() ORDER BY id,effective_at DESC,revision DESC
 )
 SELECT p.id,p.kind,p.title,p.indigenous_title AS "indigenousTitle",p.category,p.summary,p.body,p.tribes,
 CASE WHEN p.visibility='content' THEN NULL ELSE p.public_area END AS area,p.visibility,
 CASE WHEN p.visibility='precise' THEN jsonb_build_array(ST_X(p.public_geom),ST_Y(p.public_geom)) ELSE 'null'::jsonb END AS point,
 jsonb_build_object('code',r.notice->'code','rawLabel',r.notice->'rawLabel','version',r.notice->'version','officialUri',r.notice->'officialUri','labelState',r.notice->'labelState','sourceTitle',r.notice->'sourceTitle','sourceUri',r.notice->'sourceUri','provider',r.notice->'provider','creator',r.notice->'creator','rightsHolder',r.notice->'rightsHolder','attribution',r.notice->'attribution','sourceVersion',r.notice->'sourceVersion','adaptation',r.notice->'adaptation','modificationNote',r.notice->'modificationNote','rightsState',r.notice->'rightsState','cultureState',r.notice->'cultureState','sourceChecked',r.notice->'sourceChecked','conditionsChecked',r.notice->'conditionsChecked','markerVerified',r.notice->'markerVerified') AS rights,platform_content.utc(p.effective_at) AS "publishedAt"
 FROM latest p JOIN platform_heritage.rights_records r ON r.id=p.rights_id
 WHERE p.withdrawn_at IS NULL AND p.visibility IN ('precise','approximate','content')
 AND r.rights_state='approved' AND r.culture_state='approved' AND r.label_state='verified'
 AND r.source_checked AND r.conditions_checked AND r.rights_evidence IS NOT NULL AND r.culture_evidence IS NOT NULL
 AND r.notice->>'code'=r.license_code AND r.notice->>'labelState'='verified'
 AND r.notice->>'rightsState'='approved' AND r.notice->>'cultureState'='approved'
 AND r.notice->'sourceChecked'='true'::jsonb AND r.notice->'conditionsChecked'='true'::jsonb
 AND jsonb_typeof(r.notice)='object' AND r.notice ?& ARRAY['code','rawLabel','version','officialUri','labelState','sourceTitle','sourceUri','provider','creator','rightsHolder','attribution','sourceVersion','adaptation','modificationNote','rightsState','cultureState','sourceChecked','conditionsChecked','markerVerified']
 AND length(btrim(coalesce(r.notice->>'attribution','')))>0 AND length(btrim(coalesce(r.notice->>'sourceVersion','')))>0
 AND r.notice->>'adaptation' IN ('none','modified') AND (r.notice->>'adaptation'<>'modified' OR length(btrim(coalesce(r.notice->>'modificationNote','')))>0)
 AND (r.license_code NOT IN ('CC-BY-ND-4.0','CC-BY-NC-ND-4.0') OR r.notice->>'adaptation'='none')
 AND (p.visibility<>'precise' OR (p.spatial_approved AND p.spatial_evidence IS NOT NULL AND p.public_geom IS NOT NULL));
CREATE VIEW platform_heritage.intake_counts AS
 SELECT s.domain,count(DISTINCT s.id)::integer AS sources,count(r.id)::integer AS records,
 count(r.id) FILTER(WHERE r.rights_state='approved' AND r.culture_state='approved')::integer AS approved
 FROM platform_heritage.source_records s LEFT JOIN platform_heritage.rights_records r ON s.id=r.source_id GROUP BY s.domain;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_heritage FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_heritage FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_heritage TO status_reader_writer;
GRANT SELECT ON platform_heritage.public_items TO status_reader_writer;
COMMIT;
