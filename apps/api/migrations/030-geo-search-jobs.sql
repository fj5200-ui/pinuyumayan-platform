-- eng-30-06 Z1 PostgreSQL/PostGIS、搜尋與背景作業整合
-- 1) 啟用 pg_trgm（postgis 已於本庫啟用）
-- 2) platform_geo.places：部落地點與圖層點位（geography Point + GIST）
-- 3) trigram 搜尋索引（地名與文件 slug）
-- 4) platform_jobs 佇列：SKIP LOCKED 領取、完成、失敗重試
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS platform_geo;
REVOKE ALL ON SCHEMA platform_geo FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_geo TO pinu_identity_runtime;

CREATE TABLE IF NOT EXISTS platform_geo.places(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('tribe','landmark','service','trail')),
 tribe text CHECK(tribe IS NULL OR length(tribe) BETWEEN 1 AND 60),
 geom geography(Point,4326) NOT NULL,
 visibility text NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','private')),
 owner_id uuid REFERENCES identity.accounts(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS places_geom_gist ON platform_geo.places USING GIST(geom);
CREATE INDEX IF NOT EXISTS places_name_trgm ON platform_geo.places USING GIN(name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS places_kind_vis ON platform_geo.places(kind,visibility);

CREATE INDEX IF NOT EXISTS documents_slug_trgm ON platform_content.documents USING GIN(slug gin_trgm_ops);

CREATE SCHEMA IF NOT EXISTS platform_jobs;
REVOKE ALL ON SCHEMA platform_jobs FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_jobs TO pinu_identity_runtime;

CREATE TABLE IF NOT EXISTS platform_jobs.queue(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('reindex','transcode','notify-deliver','geo-import','backup-verify')),
 payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 max_attempts integer NOT NULL DEFAULT 5 CHECK(max_attempts BETWEEN 1 AND 20),
 run_after timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_error text CHECK(last_error IS NULL OR length(last_error)<=500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS jobs_ready ON platform_jobs.queue(status,run_after) WHERE status IN ('queued','running');

-- 領取背景作業（SKIP LOCKED 支援多 worker 安全併發）
CREATE OR REPLACE FUNCTION platform_jobs.claim(p_kind text,p_worker text,p_lease_seconds integer DEFAULT 300)
 RETURNS platform_jobs.queue LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j platform_jobs.queue%ROWTYPE;
BEGIN
 IF p_kind NOT IN ('reindex','transcode','notify-deliver','geo-import','backup-verify') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid job kind';
 END IF;
 IF p_lease_seconds NOT BETWEEN 30 AND 3600 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='lease out of range'; END IF;
 SELECT * INTO j FROM platform_jobs.queue
 WHERE kind=p_kind AND status='queued' AND run_after<=clock_timestamp()
 ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE platform_jobs.queue SET status='running',attempts=attempts+1,updated_at=clock_timestamp()
 WHERE id=j.id RETURNING * INTO j;
 RETURN j;
END $$;

CREATE OR REPLACE FUNCTION platform_jobs.complete(p_id bigint) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE platform_jobs.queue SET status='done',updated_at=clock_timestamp()
 WHERE id=$1 AND status='running'
 RETURNING true;
$$;

CREATE OR REPLACE FUNCTION platform_jobs.fail(p_id bigint,p_error text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record;
BEGIN
 SELECT * INTO r FROM platform_jobs.queue WHERE id=$1 AND status='running';
 IF NOT FOUND THEN RETURN false; END IF;
 IF r.attempts>=r.max_attempts THEN
  UPDATE platform_jobs.queue SET status='failed',last_error=left(COALESCE($2,'unknown'),500),updated_at=clock_timestamp() WHERE id=$1;
 ELSE
  UPDATE platform_jobs.queue SET status='queued',last_error=left(COALESCE($2,'unknown'),500),run_after=clock_timestamp()+interval '30 seconds'*r.attempts,updated_at=clock_timestamp() WHERE id=$1;
 END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION platform_jobs.enqueue(p_kind text,p_payload jsonb) RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 INSERT INTO platform_jobs.queue(kind,payload) VALUES($1,$2) RETURNING id;
$$;

CREATE OR REPLACE FUNCTION platform_jobs.stats() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'queued',(SELECT count(*)::int FROM platform_jobs.queue WHERE status='queued'),
  'running',(SELECT count(*)::int FROM platform_jobs.queue WHERE status='running'),
  'done',(SELECT count(*)::int FROM platform_jobs.queue WHERE status='done'),
  'failed',(SELECT count(*)::int FROM platform_jobs.queue WHERE status='failed'));
$$;

GRANT SELECT,INSERT,UPDATE,DELETE ON platform_jobs.queue TO pinu_identity_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA platform_jobs TO pinu_identity_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON platform_geo.places TO pinu_identity_runtime;

COMMIT;
