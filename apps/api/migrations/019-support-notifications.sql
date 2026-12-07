BEGIN;
-- R24 extends the existing inbox. The immutable support history remains the only source of events.
-- No email, push delivery, case text, actor identity or internal note is copied into notifications.
CREATE FUNCTION platform_notifications.valid_id(v text) RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT CASE WHEN v~'^[sc]:[1-9][0-9]{0,18}$' THEN true
 WHEN v~'^h:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[1-9][0-9]{0,9}$'
 THEN split_part(v,':',3)::bigint BETWEEN 1 AND 2147483647 ELSE false END
$$;
ALTER TABLE platform_notifications.state DROP CONSTRAINT state_event_id_check;
ALTER TABLE platform_notifications.state ADD CONSTRAINT state_event_id_check CHECK(platform_notifications.valid_id(event_id));
CREATE OR REPLACE VIEW platform_notifications.events WITH (security_barrier=true) AS
 SELECT a.account_id,'s:'||a.id::text AS event_id,a.event AS event_type,'security'::text AS category,
 date_trunc('milliseconds',a.occurred_at) AS at,'devices'::text AS target_kind,NULL::uuid AS target_id
 FROM identity.audit a JOIN identity.sessions s ON s.id=a.session_id AND s.account_id=a.account_id
 WHERE a.event IN ('login_success','session_revoked') AND a.account_id IS NOT NULL
 UNION ALL
 SELECT d.owner_id,'c:'||a.id::text,a.action,'system'::text,
 date_trunc('milliseconds',a.occurred_at),d.kind,d.id
 FROM platform_content.audit a JOIN platform_content.documents d ON d.id=a.document_id
 WHERE a.actor_id<>d.owner_id AND a.action IN ('return','approve','publish','schedule','withdraw','cancelSchedule')
 UNION ALL
 SELECT c.owner_id,'h:'||h.case_id::text||':'||h.version::text,
 CASE WHEN h.action='close' THEN 'support_closed' WHEN h.state='waiting' THEN 'support_waiting' WHEN h.state='resolved' THEN 'support_resolved' ELSE 'support_reply' END,
 'support'::text,date_trunc('milliseconds',h.occurred_at),'support-case'::text,c.id
 FROM platform_support.history h JOIN platform_support.cases c ON c.id=h.case_id
 WHERE h.actor_kind='staff' AND h.actor_id<>c.owner_id AND NOT h.internal AND h.action IN ('reply','close')
 UNION ALL
 SELECT c.assigned_to,'h:'||h.case_id::text||':'||h.version::text,
 CASE h.action WHEN 'reply' THEN 'support_member_reply' WHEN 'close' THEN 'support_member_closed' WHEN 'reopen' THEN 'support_reopened' ELSE 'support_withdrawn' END,
 'support'::text,date_trunc('milliseconds',h.occurred_at),'support-queue'::text,c.id
 FROM platform_support.history h JOIN platform_support.cases c ON c.id=h.case_id
 WHERE h.actor_kind='member' AND h.actor_id=c.owner_id AND c.assigned_to IS NOT NULL AND c.assigned_to<>h.actor_id AND NOT h.internal
 AND h.action IN ('reply','close','reopen','withdraw')
 -- A newly assigned agent sees the case's current history, but receives inbox events only after the latest claim.
 AND h.version>coalesce((SELECT max(cl.version) FROM platform_support.history cl WHERE cl.case_id=c.id AND cl.action='claim'),0);
CREATE OR REPLACE FUNCTION platform_notifications.eligible(a uuid,s uuid) RETURNS TABLE(event_id text,event_type text,category text,at timestamptz,target_kind text,target_id uuid,read_at timestamptz,hidden_at timestamptz)
 LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT e.event_id,e.event_type,e.category,e.at,e.target_kind,e.target_id,x.read_at,x.hidden_at
 FROM platform_notifications.events e LEFT JOIN platform_notifications.state x ON x.account_id=a AND x.event_id=e.event_id
 WHERE e.account_id=a AND (
 e.category='security'
 OR e.category='system' AND
  EXISTS(SELECT 1 FROM identity.sessions ss WHERE ss.id=s AND ss.account_id=a AND ss.level IN ('totp','passkey') AND ss.revoked_at IS NULL AND ss.expires_at>statement_timestamp() AND ss.last_seen_at>statement_timestamp()-interval '30 minutes')
  AND EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=a AND g.role='content-editor' AND g.scope=e.target_kind AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp()))
 OR e.category='support' AND (
  e.target_kind='support-case' AND EXISTS(SELECT 1 FROM platform_support.cases c WHERE c.id=e.target_id AND c.owner_id=a)
  OR e.target_kind='support-queue' AND platform_support.live_agent(a)
   AND EXISTS(SELECT 1 FROM identity.sessions ss WHERE ss.id=s AND ss.account_id=a AND ss.level IN ('totp','passkey') AND ss.revoked_at IS NULL AND ss.expires_at>statement_timestamp() AND ss.last_seen_at>statement_timestamp()-interval '30 minutes')
   AND EXISTS(SELECT 1 FROM platform_support.cases c WHERE c.id=e.target_id AND c.assigned_to=a AND c.owner_id<>a)
 ))
$$;
CREATE OR REPLACE FUNCTION platform_notifications.inbox(a uuid,s uuid,f text,n integer,after_at timestamptz,after_id text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF f IS NULL OR f NOT IN ('all','unread','security','system','support','hidden') OR n IS NULL OR n NOT BETWEEN 1 AND 50 OR ((after_at IS NULL)<>(after_id IS NULL))
 OR (after_id IS NOT NULL AND (NOT platform_notifications.valid_id(after_id) OR NOT isfinite(after_at) OR date_trunc('milliseconds',after_at)<>after_at)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox query'; END IF;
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
CREATE OR REPLACE FUNCTION platform_notifications.mutate(a uuid,s uuid,b jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE act text; through_at timestamptz; through_id text; ids text[]; affected integer:=0; stamp timestamptz:=clock_timestamp();
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF b IS NULL OR octet_length(b::text)>8192 OR jsonb_typeof(b)<>'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification action';END IF;
 act:=b->>'action';
 IF act='readAll' THEN
  IF NOT platform_content.keys(b,ARRAY['action','through']) OR jsonb_typeof(b->'through')<>'string' OR (b->>'through')!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[^~]+$' OR NOT platform_notifications.valid_id(split_part(b->>'through','~',2)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid read watermark';END IF;
  through_at:=split_part(b->>'through','~',1)::timestamptz;through_id:=split_part(b->>'through','~',2);
  IF NOT EXISTS(SELECT 1 FROM platform_notifications.eligible(a,s) e WHERE e.event_id=through_id AND e.at=through_at AND e.hidden_at IS NULL) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='notification watermark changed';END IF;
  INSERT INTO platform_notifications.state(account_id,event_id,read_at)
  SELECT a,e.event_id,stamp FROM platform_notifications.eligible(a,s) e
  WHERE e.hidden_at IS NULL AND e.read_at IS NULL AND (e.at,e.event_id COLLATE "C")<=(through_at,through_id COLLATE "C")
  ON CONFLICT(account_id,event_id) DO UPDATE SET read_at=EXCLUDED.read_at WHERE platform_notifications.state.read_at IS NULL AND platform_notifications.state.hidden_at IS NULL;
  GET DIAGNOSTICS affected=ROW_COUNT;
 ELSIF act IN ('read','unread','hide','restore') THEN
  IF NOT platform_content.keys(b,ARRAY['action','ids']) OR jsonb_typeof(b->'ids')<>'array' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification ids';END IF;
  IF jsonb_array_length(b->'ids') NOT BETWEEN 1 AND 50 OR EXISTS(SELECT 1 FROM jsonb_array_elements(b->'ids') x WHERE jsonb_typeof(x)<>'string' OR NOT platform_notifications.valid_id(x#>>'{}')) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification ids';END IF;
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
-- Existing rows gain the new category preference without changing their prior choices or version.
ALTER TABLE platform_notifications.preferences ADD COLUMN support_attention boolean NOT NULL DEFAULT true;
CREATE OR REPLACE FUNCTION platform_notifications.preference_snapshot(a uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('schemaVersion','1.1.0','generation','rebuild-20261206-1820','scope','self','version',coalesce(p.version,0),'preferences',
 jsonb_build_object('editorialAttention',coalesce(p.editorial_attention,true),'supportAttention',coalesce(p.support_attention,true),'quietEnabled',coalesce(p.quiet_enabled,false),'quietStart',p.quiet_start,'quietEnd',p.quiet_end))
 FROM (SELECT a AS account_id) x LEFT JOIN platform_notifications.preferences p ON p.account_id=x.account_id
$$;
CREATE OR REPLACE FUNCTION platform_notifications.get_preferences(a uuid,s uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 -- require_self locks the member account FOR NO KEY UPDATE; compare-and-save is serialized per member.
 PERFORM platform_member.require_self(a,s);
 RETURN platform_notifications.preference_snapshot(a);
END$$;
CREATE OR REPLACE FUNCTION platform_notifications.save_preferences(a uuid,s uuid,expected integer,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_version integer; q boolean; start_time text; end_time text;
BEGIN
 -- require_self locks the member account FOR NO KEY UPDATE; compare-and-save is serialized per member.
 PERFORM platform_member.require_self(a,s);
 IF expected IS NULL OR expected<0 OR expected=2147483647 OR p IS NULL OR NOT platform_content.keys(p,ARRAY['editorialAttention','supportAttention','quietEnabled','quietStart','quietEnd']) OR jsonb_typeof(p->'editorialAttention')<>'boolean' OR jsonb_typeof(p->'supportAttention')<>'boolean' OR jsonb_typeof(p->'quietEnabled')<>'boolean' OR jsonb_typeof(p->'quietStart') NOT IN ('string','null') OR jsonb_typeof(p->'quietEnd') NOT IN ('string','null') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification preferences'; END IF;
 q:=(p->>'quietEnabled')::boolean;start_time:=p->>'quietStart';end_time:=p->>'quietEnd';
 IF NOT coalesce((start_time IS NULL AND end_time IS NULL AND NOT q) OR (start_time~'^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time~'^([01][0-9]|2[0-3]):[0-5][0-9]$' AND start_time<>end_time),false) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid quiet period'; END IF;
 SELECT version INTO current_version FROM platform_notifications.preferences WHERE account_id=a;
 IF coalesce(current_version,0)<>expected THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='notification preferences changed';END IF;
 INSERT INTO platform_notifications.preferences(account_id,editorial_attention,support_attention,quiet_enabled,quiet_start,quiet_end,version)
 VALUES(a,(p->>'editorialAttention')::boolean,(p->>'supportAttention')::boolean,q,start_time,end_time,1)
 ON CONFLICT(account_id) DO UPDATE SET editorial_attention=EXCLUDED.editorial_attention,support_attention=EXCLUDED.support_attention,quiet_enabled=EXCLUDED.quiet_enabled,quiet_start=EXCLUDED.quiet_start,quiet_end=EXCLUDED.quiet_end,version=platform_notifications.preferences.version+1,updated_at=clock_timestamp();
 RETURN platform_notifications.preference_snapshot(a);
END$$;

REVOKE ALL ON FUNCTION platform_notifications.valid_id(text) FROM PUBLIC;
-- Existing procedure grants and table revocations survive CREATE OR REPLACE.
COMMIT;
