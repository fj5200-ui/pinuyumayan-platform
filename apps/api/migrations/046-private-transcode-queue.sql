-- Private transcode jobs extend the existing platform_jobs.queue.
-- No source objects, ACLs, publication state or existing job rows are migrated.
BEGIN;

DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pinu_media_producer') THEN CREATE ROLE pinu_media_producer NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pinu_media_worker') THEN CREATE ROLE pinu_media_worker NOLOGIN; END IF;
END $$;
-- Migration 002 revokes PUBLIC CONNECT; service role members need an explicit grant.
DO $$ BEGIN
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO pinu_media_producer,pinu_media_worker',current_database());
END $$;
GRANT USAGE ON SCHEMA platform_jobs TO pinu_media_producer,pinu_media_worker;
ALTER TABLE platform_jobs.queue
 ADD COLUMN media_identity text,
 ADD COLUMN lease_token uuid,
 ADD COLUMN lease_owner text,
 ADD COLUMN lease_until timestamptz,
 ADD COLUMN delivery jsonb;
ALTER TABLE platform_jobs.queue ADD CONSTRAINT media_job_state CHECK(
 media_identity IS NULL OR (
  kind='transcode' AND media_identity ~ '^[a-f0-9]{64}$'
  AND ((status='running' AND lease_token IS NOT NULL AND lease_owner IS NOT NULL AND lease_until IS NOT NULL AND delivery IS NULL)
   OR (status='done' AND lease_token IS NOT NULL AND lease_owner IS NULL AND lease_until IS NULL AND delivery IS NOT NULL)
   OR (status IN ('queued','failed') AND lease_token IS NULL AND lease_owner IS NULL AND lease_until IS NULL AND delivery IS NULL))
 ));
CREATE UNIQUE INDEX media_job_identity ON platform_jobs.queue(media_identity) WHERE media_identity IS NOT NULL;
CREATE INDEX media_job_ready ON platform_jobs.queue(run_after,lease_until,id) WHERE media_identity IS NOT NULL AND status IN ('queued','running');

-- Callers use scoped SECURITY DEFINER functions, not direct mutable queue rows.
REVOKE ALL ON platform_jobs.queue FROM PUBLIC,pinu_identity_runtime,pinu_media_producer,pinu_media_worker;
REVOKE ALL ON SEQUENCE platform_jobs.queue_id_seq FROM PUBLIC,pinu_identity_runtime,pinu_media_producer,pinu_media_worker;

CREATE FUNCTION platform_jobs.enqueue_transcode(p_job jsonb,p_max_attempts integer DEFAULT 5)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ident text; j platform_jobs.queue%ROWTYPE;
BEGIN
 IF p_job IS NULL OR jsonb_typeof(p_job)<>'object' OR
    (SELECT count(*) FROM jsonb_object_keys(p_job))<>4 OR
    NOT p_job ?& ARRAY['bucket','key','sourcePath','sourceSha256'] OR
    jsonb_typeof(p_job->'bucket')<>'string' OR (p_job->>'bucket') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$' OR
    jsonb_typeof(p_job->'key')<>'string' OR length(p_job->>'key') NOT BETWEEN 5 AND 1024 OR
    (p_job->>'key') !~* '\.wav$' OR (p_job->>'key') ~ '(^/|//|(^|/)\.\.?(/|$)|\\|[[:cntrl:]])' OR
    split_part(p_job->>'key','/',1)='_quarantine' OR
    jsonb_typeof(p_job->'sourceSha256')<>'string' OR (p_job->>'sourceSha256') !~ '^[a-f0-9]{64}$' OR
    jsonb_typeof(p_job->'sourcePath')<>'string' OR length(p_job->>'sourcePath') NOT BETWEEN 2 AND 4096 OR
    (p_job->>'sourcePath') !~ '^/' OR (p_job->>'sourcePath') ~ '(^|/)\.\.?(/|$)|//|[[:cntrl:]]' OR
    p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 20 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid transcode job';
 END IF;
 ident:=encode(sha256(convert_to(jsonb_build_array('wav-aac256-opus96-v1',p_job->>'bucket',p_job->>'key',p_job->>'sourceSha256')::text,'UTF8')),'hex');
 INSERT INTO platform_jobs.queue(kind,payload,max_attempts,media_identity)
 VALUES('transcode',p_job,p_max_attempts,ident)
 ON CONFLICT(media_identity) WHERE media_identity IS NOT NULL DO NOTHING;
 SELECT * INTO STRICT j FROM platform_jobs.queue WHERE media_identity=ident;
 IF j.payload<>p_job OR j.max_attempts<>p_max_attempts THEN
  RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='transcode job identity conflict';
 END IF;
 RETURN jsonb_build_object('id',j.id::text,'status',j.status,'attempts',j.attempts);
END $$;

CREATE FUNCTION platform_jobs.claim_transcode(p_worker text,p_lease_seconds integer DEFAULT 120)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j platform_jobs.queue%ROWTYPE; now_at timestamptz:=clock_timestamp();
BEGIN
 IF p_worker IS NULL OR p_worker !~ '^[A-Za-z0-9._:-]{1,80}$' OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 3600 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid transcode lease';
 END IF;
 -- Bounded recovery of exhausted abandoned attempts. Never acknowledge output here.
 WITH expired AS (
  SELECT id FROM platform_jobs.queue WHERE media_identity IS NOT NULL AND status='running'
   AND lease_until<=now_at AND attempts>=max_attempts ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED
 ) UPDATE platform_jobs.queue q SET status='failed',lease_token=NULL,lease_owner=NULL,lease_until=NULL,
  last_error='lease-expired',updated_at=now_at FROM expired e WHERE q.id=e.id;
 SELECT * INTO j FROM platform_jobs.queue
 WHERE media_identity IS NOT NULL AND attempts<max_attempts
  AND ((status='queued' AND run_after<=now_at) OR (status='running' AND lease_until<=now_at))
 ORDER BY run_after,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE platform_jobs.queue SET status='running',attempts=attempts+1,lease_token=gen_random_uuid(),
  lease_owner=p_worker,lease_until=now_at+make_interval(secs=>p_lease_seconds),
  last_error=CASE WHEN status='running' THEN 'lease-expired' ELSE last_error END,updated_at=now_at
 WHERE id=j.id RETURNING * INTO j;
 RETURN jsonb_build_object('id',j.id::text,'token',j.lease_token,'leaseUntil',j.lease_until,'attempt',j.attempts,'job',j.payload);
END $$;

CREATE FUNCTION platform_jobs.heartbeat_transcode(p_id bigint,p_token uuid,p_lease_seconds integer DEFAULT 120)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 3600 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid transcode lease';
 END IF;
 UPDATE platform_jobs.queue SET lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds),updated_at=clock_timestamp()
 WHERE id=p_id AND media_identity IS NOT NULL AND status='running' AND lease_token=p_token AND lease_until>clock_timestamp();
 RETURN FOUND;
END $$;

CREATE FUNCTION platform_jobs.complete_transcode(p_id bigint,p_token uuid,p_delivery jsonb)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j platform_jobs.queue%ROWTYPE; r jsonb; o jsonb;
BEGIN
 SELECT * INTO j FROM platform_jobs.queue WHERE id=p_id AND media_identity IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR j.lease_token IS DISTINCT FROM p_token THEN RETURN false; END IF;
 IF j.status='done' THEN RETURN coalesce(j.delivery=p_delivery,false); END IF;
 IF j.status<>'running' OR j.lease_until<=clock_timestamp() THEN RETURN false; END IF;
 r:=p_delivery->'receipt';
 IF p_delivery IS NULL OR jsonb_typeof(p_delivery)<>'object' OR
    (SELECT count(*) FROM jsonb_object_keys(p_delivery))<>3 OR NOT p_delivery ?& ARRAY['directory','receipt','receiptSha256'] OR
    jsonb_typeof(p_delivery->'directory')<>'string' OR (p_delivery->>'directory') !~ '^/' OR
    (p_delivery->>'directory') ~ '[[:cntrl:]]' OR length(p_delivery->>'directory')>4096 OR
    (p_delivery->>'directory') !~ ('^/.*/job-'||p_id::text||'-'||p_token::text||'/[a-f0-9]{64}$') OR
    jsonb_typeof(p_delivery->'receiptSha256')<>'string' OR (p_delivery->>'receiptSha256') !~ '^[a-f0-9]{64}$' OR
    r IS NULL OR jsonb_typeof(r)<>'object' OR r->'schema' IS DISTINCT FROM '1'::jsonb OR r->>'state' IS DISTINCT FROM 'ready' OR
    r->'publishAllowed' IS DISTINCT FROM 'false'::jsonb OR r->'keepOriginal' IS DISTINCT FROM 'true'::jsonb OR
    r->'source'->>'bucket' IS DISTINCT FROM j.payload->>'bucket' OR
    r->'source'->>'key' IS DISTINCT FROM j.payload->>'key' OR
    r->'source'->>'sha256' IS DISTINCT FROM j.payload->>'sourceSha256' OR
    jsonb_typeof(r->'outputs') IS DISTINCT FROM 'array' OR jsonb_array_length(r->'outputs')<>2 OR
    octet_length(p_delivery::text)>32768 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid transcode receipt';
 END IF;
 FOR o IN SELECT value FROM jsonb_array_elements(r->'outputs') LOOP
  IF jsonb_typeof(o) IS DISTINCT FROM 'object' OR jsonb_typeof(o->'sha256') IS DISTINCT FROM 'string' OR (o->>'sha256') !~ '^[a-f0-9]{64}$' OR
     jsonb_typeof(o->'bytes') IS DISTINCT FROM 'number' OR (o->>'bytes') !~ '^[1-9][0-9]*$' THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid transcode output';
  END IF;
 END LOOP;
 IF r->'outputs'->0->>'file' IS DISTINCT FROM 'audio.m4a' OR r->'outputs'->0->>'codec' IS DISTINCT FROM 'aac' OR
    r->'outputs'->0->>'contentType' IS DISTINCT FROM 'audio/mp4' OR
    r->'outputs'->0->>'key' IS DISTINCT FROM regexp_replace(j.payload->>'key','\.[Ww][Aa][Vv]$','.m4a') OR
    r->'outputs'->1->>'file' IS DISTINCT FROM 'audio.opus' OR r->'outputs'->1->>'codec' IS DISTINCT FROM 'opus' OR
    r->'outputs'->1->>'contentType' IS DISTINCT FROM 'audio/ogg' OR
    r->'outputs'->1->>'key' IS DISTINCT FROM regexp_replace(j.payload->>'key','\.[Ww][Aa][Vv]$','.opus') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='incomplete transcode output pair';
 END IF;
 UPDATE platform_jobs.queue SET status='done',delivery=p_delivery,lease_owner=NULL,lease_until=NULL,last_error=NULL,updated_at=clock_timestamp()
 WHERE id=p_id AND status='running' AND lease_token=p_token AND lease_until>clock_timestamp();
 RETURN FOUND;
END $$;

CREATE FUNCTION platform_jobs.fail_transcode(p_id bigint,p_token uuid,p_error text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_error IS NULL OR p_error !~ '^[a-z][a-z0-9-]{0,79}$' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid transcode error code';
 END IF;
 UPDATE platform_jobs.queue SET status=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'queued' END,
  run_after=clock_timestamp()+make_interval(secs=>least(3600,30*attempts)),
  lease_token=NULL,lease_owner=NULL,lease_until=NULL,last_error=p_error,updated_at=clock_timestamp()
 WHERE id=p_id AND media_identity IS NOT NULL AND status='running' AND lease_token=p_token AND lease_until>clock_timestamp();
 RETURN FOUND;
END $$;

CREATE FUNCTION platform_jobs.transcode_status(p_id bigint)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',id::text,'status',status,'attempts',attempts,'maxAttempts',max_attempts,
  'lastError',last_error,'delivery',CASE WHEN status='done' THEN delivery ELSE NULL END)
 FROM platform_jobs.queue WHERE id=p_id AND media_identity IS NOT NULL;
$$;

-- Preserve old job kinds and legacy transcode rows, but generic operations cannot
-- steal, acknowledge or modify lease-protected transcode jobs.
CREATE OR REPLACE FUNCTION platform_jobs.claim(p_kind text,p_worker text,p_lease_seconds integer DEFAULT 300)
 RETURNS platform_jobs.queue LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j platform_jobs.queue%ROWTYPE;
BEGIN
 IF p_kind NOT IN ('reindex','transcode','notify-deliver','geo-import','backup-verify') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid job kind';
 END IF;
 IF p_lease_seconds NOT BETWEEN 30 AND 3600 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='lease out of range'; END IF;
 SELECT * INTO j FROM platform_jobs.queue WHERE kind=p_kind AND media_identity IS NULL AND status='queued' AND run_after<=clock_timestamp()
 ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE platform_jobs.queue SET status='running',attempts=attempts+1,updated_at=clock_timestamp() WHERE id=j.id RETURNING * INTO j;
 RETURN j;
END $$;
CREATE OR REPLACE FUNCTION platform_jobs.complete(p_id bigint) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 UPDATE platform_jobs.queue SET status='done',updated_at=clock_timestamp() WHERE id=$1 AND media_identity IS NULL AND status='running' RETURNING true;
$$;
CREATE OR REPLACE FUNCTION platform_jobs.fail(p_id bigint,p_error text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r platform_jobs.queue%ROWTYPE;
BEGIN
 SELECT * INTO r FROM platform_jobs.queue WHERE id=$1 AND media_identity IS NULL AND status='running' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE platform_jobs.queue SET status=CASE WHEN r.attempts>=r.max_attempts THEN 'failed' ELSE 'queued' END,
 last_error=left(COALESCE($2,'unknown'),500),run_after=clock_timestamp()+interval '30 seconds'*r.attempts,updated_at=clock_timestamp() WHERE id=$1;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION platform_jobs.enqueue(p_kind text,p_payload jsonb) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result bigint;
BEGIN
 IF p_kind='transcode' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='use scoped transcode enqueue'; END IF;
 INSERT INTO platform_jobs.queue(kind,payload) VALUES(p_kind,p_payload) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION platform_jobs.claim(text,text,integer),platform_jobs.complete(bigint),platform_jobs.fail(bigint,text),
 platform_jobs.enqueue(text,jsonb),platform_jobs.stats() FROM PUBLIC;
REVOKE ALL ON FUNCTION platform_jobs.enqueue_transcode(jsonb,integer),platform_jobs.claim_transcode(text,integer),
 platform_jobs.heartbeat_transcode(bigint,uuid,integer),platform_jobs.complete_transcode(bigint,uuid,jsonb),
 platform_jobs.fail_transcode(bigint,uuid,text),platform_jobs.transcode_status(bigint) FROM PUBLIC,pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_jobs.enqueue_transcode(jsonb,integer),platform_jobs.transcode_status(bigint) TO pinu_media_producer;
GRANT EXECUTE ON FUNCTION platform_jobs.claim_transcode(text,integer),platform_jobs.heartbeat_transcode(bigint,uuid,integer),
 platform_jobs.complete_transcode(bigint,uuid,jsonb),platform_jobs.fail_transcode(bigint,uuid,text) TO pinu_media_worker;
COMMIT;
