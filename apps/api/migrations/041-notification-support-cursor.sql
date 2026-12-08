BEGIN;
-- Reuse existing support-aware cursor validation from 019; retain procedure-only access.
CREATE OR REPLACE FUNCTION platform_notifications.poll(a uuid,s uuid,after_at timestamptz,after_id text,n integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF n IS NULL OR n NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid poll limit'; END IF;
 IF (after_at IS NULL)<>(after_id IS NULL)
 OR (after_id IS NOT NULL AND (NOT platform_notifications.valid_id(after_id) OR NOT isfinite(after_at) OR date_trunc('milliseconds',after_at)<>after_at))
 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid poll cursor'; END IF;
 WITH eligible AS MATERIALIZED(SELECT * FROM platform_notifications.eligible(a,s)),
 fresh AS (SELECT * FROM eligible WHERE hidden_at IS NULL AND (after_at IS NULL OR (at,event_id COLLATE "C")>(after_at,after_id COLLATE "C")) ORDER BY at ASC,event_id COLLATE "C" ASC LIMIT n)
 SELECT jsonb_build_object(
  'unread',(SELECT count(*)::int FROM eligible WHERE read_at IS NULL AND hidden_at IS NULL),
  'latest',(SELECT platform_content.utc(at)||'~'||event_id FROM eligible WHERE hidden_at IS NULL ORDER BY at DESC,event_id COLLATE "C" DESC LIMIT 1),
  'events',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',event_id,'event',event_type,'category',category,'occurredAt',platform_content.utc(at),'read',read_at IS NOT NULL,'hidden',hidden_at IS NOT NULL,'target',jsonb_build_object('kind',target_kind,'id',target_id)) ORDER BY at ASC,event_id COLLATE "C" ASC) FROM fresh),'[]'::jsonb),
  'nextCursor',(SELECT platform_content.utc(at)||'~'||event_id FROM fresh ORDER BY at DESC,event_id COLLATE "C" DESC LIMIT 1))
 INTO result;
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION platform_notifications.poll(uuid,uuid,timestamptz,text,integer) FROM PUBLIC;
COMMIT;
