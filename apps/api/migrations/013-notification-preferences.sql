BEGIN;
CREATE TABLE platform_notifications.preferences(
 account_id uuid PRIMARY KEY REFERENCES identity.accounts(id),
 editorial_attention boolean NOT NULL DEFAULT true,
 quiet_enabled boolean NOT NULL DEFAULT false,
 quiet_start text,quiet_end text,
 version integer NOT NULL CHECK(version>0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((quiet_start IS NULL AND quiet_end IS NULL AND NOT quiet_enabled) OR
 (quiet_start IS NOT NULL AND quiet_end IS NOT NULL AND quiet_start~'^([01][0-9]|2[0-3]):[0-5][0-9]$' AND quiet_end~'^([01][0-9]|2[0-3]):[0-5][0-9]$' AND quiet_start<>quiet_end))
);
CREATE FUNCTION platform_notifications.preference_snapshot(a uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('schemaVersion','1.0.0','generation','rebuild-20261206-1820','scope','self','version',coalesce(p.version,0),'preferences',
 jsonb_build_object('editorialAttention',coalesce(p.editorial_attention,true),'quietEnabled',coalesce(p.quiet_enabled,false),'quietStart',p.quiet_start,'quietEnd',p.quiet_end))
 FROM (SELECT a AS account_id) x LEFT JOIN platform_notifications.preferences p ON p.account_id=x.account_id
$$;
CREATE FUNCTION platform_notifications.get_preferences(a uuid,s uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM platform_member.require_self(a,s);
 RETURN platform_notifications.preference_snapshot(a);
END$$;
CREATE FUNCTION platform_notifications.save_preferences(a uuid,s uuid,expected integer,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_version integer; q boolean; start_time text; end_time text;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF expected IS NULL OR expected<0 OR expected=2147483647 OR p IS NULL OR NOT platform_content.keys(p,ARRAY['editorialAttention','quietEnabled','quietStart','quietEnd']) OR jsonb_typeof(p->'editorialAttention')<>'boolean' OR jsonb_typeof(p->'quietEnabled')<>'boolean' OR jsonb_typeof(p->'quietStart') NOT IN ('string','null') OR jsonb_typeof(p->'quietEnd') NOT IN ('string','null') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid notification preferences'; END IF;
 q:=(p->>'quietEnabled')::boolean;start_time:=p->>'quietStart';end_time:=p->>'quietEnd';
 IF NOT coalesce((start_time IS NULL AND end_time IS NULL AND NOT q) OR (start_time~'^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time~'^([01][0-9]|2[0-3]):[0-5][0-9]$' AND start_time<>end_time),false) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid quiet period'; END IF;
 SELECT version INTO current_version FROM platform_notifications.preferences WHERE account_id=a;
 IF coalesce(current_version,0)<>expected THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='notification preferences changed';END IF;
 INSERT INTO platform_notifications.preferences(account_id,editorial_attention,quiet_enabled,quiet_start,quiet_end,version)
 VALUES(a,(p->>'editorialAttention')::boolean,q,start_time,end_time,1)
 ON CONFLICT(account_id) DO UPDATE SET editorial_attention=EXCLUDED.editorial_attention,quiet_enabled=EXCLUDED.quiet_enabled,quiet_start=EXCLUDED.quiet_start,quiet_end=EXCLUDED.quiet_end,version=platform_notifications.preferences.version+1,updated_at=clock_timestamp();
 RETURN platform_notifications.preference_snapshot(a);
END$$;
REVOKE ALL ON platform_notifications.preferences FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON FUNCTION platform_notifications.preference_snapshot(uuid),platform_notifications.get_preferences(uuid,uuid),platform_notifications.save_preferences(uuid,uuid,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_notifications.get_preferences(uuid,uuid),platform_notifications.save_preferences(uuid,uuid,integer,jsonb) TO pinu_identity_runtime;
COMMIT;
