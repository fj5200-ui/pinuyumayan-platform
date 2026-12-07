BEGIN;
CREATE SCHEMA platform_notifications;
REVOKE ALL ON SCHEMA platform_notifications FROM PUBLIC;
-- Existing authoritative audit records only. No new source events, credentials or duplicate message delivery.
CREATE INDEX identity_notification_audit ON identity.audit(account_id,occurred_at DESC,id DESC) WHERE event IN ('login_success','session_revoked');
CREATE INDEX content_notification_audit ON platform_content.audit(document_id,occurred_at DESC,id DESC) WHERE action IN ('return','approve','publish','schedule','withdraw','cancelSchedule');
CREATE TABLE platform_notifications.state(
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 event_id text NOT NULL CHECK(event_id~'^[sc]:[1-9][0-9]{0,18}$'),
 read_at timestamptz,hidden_at timestamptz,
 PRIMARY KEY(account_id,event_id),
 CHECK(event_id NOT LIKE 's:%' OR hidden_at IS NULL)
);
CREATE VIEW platform_notifications.events WITH (security_barrier=true) AS
 SELECT a.account_id,'s:'||a.id::text AS event_id,a.event AS event_type,'security'::text AS category,
 date_trunc('milliseconds',a.occurred_at) AS at,'devices'::text AS target_kind,NULL::uuid AS target_id
 FROM identity.audit a JOIN identity.sessions s ON s.id=a.session_id AND s.account_id=a.account_id
 WHERE a.event IN ('login_success','session_revoked') AND a.account_id IS NOT NULL
 UNION ALL
 SELECT d.owner_id,'c:'||a.id::text,a.action,'system'::text,
 date_trunc('milliseconds',a.occurred_at),d.kind,d.id
 FROM platform_content.audit a JOIN platform_content.documents d ON d.id=a.document_id
 WHERE a.actor_id<>d.owner_id AND a.action IN ('return','approve','publish','schedule','withdraw','cancelSchedule');
-- Editorial target is exposed only to an owner who still has the matching editor grant and a strong session.
CREATE FUNCTION platform_notifications.eligible(a uuid,s uuid) RETURNS TABLE(event_id text,event_type text,category text,at timestamptz,target_kind text,target_id uuid,read_at timestamptz,hidden_at timestamptz)
 LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT e.event_id,e.event_type,e.category,e.at,e.target_kind,e.target_id,x.read_at,x.hidden_at
 FROM platform_notifications.events e LEFT JOIN platform_notifications.state x ON x.account_id=a AND x.event_id=e.event_id
 WHERE e.account_id=a AND (e.category='security' OR (
 EXISTS(SELECT 1 FROM identity.sessions ss WHERE ss.id=s AND ss.account_id=a AND ss.level IN ('totp','passkey') AND ss.revoked_at IS NULL AND ss.expires_at>statement_timestamp() AND ss.last_seen_at>statement_timestamp()-interval '30 minutes')
 AND EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=a AND g.role='content-editor' AND g.scope=e.target_kind AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp()))
 ))
$$;
CREATE FUNCTION platform_notifications.inbox(a uuid,s uuid,f text,n integer,after_at timestamptz,after_id text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF f IS NULL OR f NOT IN ('all','unread','security','system','hidden') OR n IS NULL OR n NOT BETWEEN 1 AND 50 OR ((after_at IS NULL)<>(after_id IS NULL))
 OR (after_id IS NOT NULL AND (after_id!~'^[sc]:[1-9][0-9]{0,18}$' OR NOT isfinite(after_at) OR date_trunc('milliseconds',after_at)<>after_at)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox query'; END IF;
 WITH eligible AS MATERIALIZED(SELECT * FROM platform_notifications.eligible(a,s)),
 scoped AS MATERIALIZED(SELECT * FROM eligible WHERE (f='hidden' AND hidden_at IS NOT NULL) OR (f<>'hidden' AND hidden_at IS NULL AND (f='all' OR f='unread' AND read_at IS NULL OR f=category))),
 ordered AS (SELECT *,row_number() OVER(ORDER BY at DESC,event_id COLLATE "C" DESC) seq FROM scoped
 WHERE after_at IS NULL OR (at,event_id COLLATE "C")<(after_at,after_id COLLATE "C")),
 page AS MATERIALIZED(SELECT * FROM ordered ORDER BY seq LIMIT n+1)
 SELECT jsonb_build_object('total',(SELECT count(*)::int FROM scoped),
 'unread',(SELECT count(*)::int FROM eligible WHERE read_at IS NULL AND hidden_at IS NULL),
 'latest',(SELECT platform_content.utc(at)||'~'||event_id FROM eligible WHERE hidden_at IS NULL ORDER BY at DESC,event_id COLLATE "C" DESC LIMIT 1),
 'nextCursor',CASE WHEN (SELECT count(*) FROM page)>n THEN (SELECT platform_content.utc(at)||'~'||event_id FROM page WHERE seq=n) END,
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',event_id,'event',event_type,'category',category,'occurredAt',platform_content.utc(at),'read',read_at IS NOT NULL,'hidden',hidden_at IS NOT NULL,'target',jsonb_build_object('kind',target_kind,'id',target_id)) ORDER BY seq) FROM page WHERE seq<=n),'[]'::jsonb))
 INTO result;
 RETURN result;
END$$;
CREATE FUNCTION platform_notifications.mutate(a uuid,s uuid,b jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE act text; through_at timestamptz; through_id text; ids text[]; affected integer:=0; stamp timestamptz:=clock_timestamp();
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF b IS NULL OR octet_length(b::text)>8192 OR jsonb_typeof(b)<>'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification action';END IF;
 act:=b->>'action';
 IF act='readAll' THEN
  IF NOT platform_content.keys(b,ARRAY['action','through']) OR jsonb_typeof(b->'through')<>'string' OR (b->>'through')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[sc]:[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid read watermark';END IF;
  through_at:=split_part(b->>'through','~',1)::timestamptz;through_id:=split_part(b->>'through','~',2);
  IF NOT EXISTS(SELECT 1 FROM platform_notifications.eligible(a,s) e WHERE e.event_id=through_id AND e.at=through_at AND e.hidden_at IS NULL) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='notification watermark changed';END IF;
  INSERT INTO platform_notifications.state(account_id,event_id,read_at)
  SELECT a,e.event_id,stamp FROM platform_notifications.eligible(a,s) e
  WHERE e.hidden_at IS NULL AND e.read_at IS NULL AND (e.at,e.event_id COLLATE "C")<=(through_at,through_id COLLATE "C")
  ON CONFLICT(account_id,event_id) DO UPDATE SET read_at=EXCLUDED.read_at WHERE platform_notifications.state.read_at IS NULL AND platform_notifications.state.hidden_at IS NULL;
  GET DIAGNOSTICS affected=ROW_COUNT;
 ELSIF act IN ('read','unread','hide','restore') THEN
  IF NOT platform_content.keys(b,ARRAY['action','ids']) OR jsonb_typeof(b->'ids')<>'array' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification ids';END IF;
  IF jsonb_array_length(b->'ids') NOT BETWEEN 1 AND 50 OR EXISTS(SELECT 1 FROM jsonb_array_elements(b->'ids') x WHERE jsonb_typeof(x)<>'string' OR (x#>>'{}')!~'^[sc]:[1-9][0-9]{0,18}$') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification ids';END IF;
  SELECT array_agg(x) INTO ids FROM jsonb_array_elements_text(b->'ids') x;
  IF cardinality(ids)<>(SELECT count(DISTINCT x) FROM unnest(ids) x) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='duplicate notification ids';END IF;
  IF (SELECT count(*) FROM platform_notifications.eligible(a,s) e WHERE e.event_id=ANY(ids))<>cardinality(ids) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='notification unavailable';END IF;
  IF act='hide' AND EXISTS(SELECT 1 FROM platform_notifications.eligible(a,s) e WHERE e.event_id=ANY(ids) AND e.category='security') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='important security notifications cannot be hidden';END IF;
  WITH changes AS (
   SELECT e.event_id,CASE WHEN act='read' THEN stamp WHEN act='unread' THEN NULL ELSE e.read_at END AS new_read,
    CASE WHEN act='hide' THEN stamp WHEN act='restore' THEN NULL ELSE e.hidden_at END AS new_hidden
   FROM platform_notifications.eligible(a,s) e WHERE e.event_id=ANY(ids)
   AND ((act='read' AND e.read_at IS NULL AND e.hidden_at IS NULL) OR (act='unread' AND e.read_at IS NOT NULL AND e.hidden_at IS NULL) OR (act='hide' AND e.hidden_at IS NULL) OR (act='restore' AND e.hidden_at IS NOT NULL))
  )
  INSERT INTO platform_notifications.state(account_id,event_id,read_at,hidden_at)
  SELECT a,event_id,new_read,new_hidden FROM changes
  ON CONFLICT(account_id,event_id) DO UPDATE SET read_at=EXCLUDED.read_at,hidden_at=EXCLUDED.hidden_at;
  GET DIAGNOSTICS affected=ROW_COUNT;
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification action';END IF;
 RETURN jsonb_build_object('changed',affected);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_notifications FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_notifications FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_notifications TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_notifications.inbox(uuid,uuid,text,integer,timestamptz,text),platform_notifications.mutate(uuid,uuid,jsonb) TO pinu_identity_runtime;
COMMIT;
