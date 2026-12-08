-- eng-17-01 站內通知、即時事件、已讀及推播（收尾）
-- 即時事件輪詢游標、未讀計數，與 FCM 推播權杖註冊／撤銷／清單。
-- 權杖只存 SHA-256 雜湊，原始 token 不落地；每帳號活躍權杖上限 8。
BEGIN;

CREATE TABLE IF NOT EXISTS identity.push_tokens(
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 platform text NOT NULL CHECK(platform IN ('android','ios','web')),
 device_label text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,
 CHECK(device_label IS NULL OR (length(device_label) BETWEEN 1 AND 40))
);
CREATE INDEX IF NOT EXISTS push_tokens_account ON identity.push_tokens(account_id) WHERE revoked_at IS NULL;

-- 即時事件輪詢：新於游標之事件（升冪）＋未讀計數＋最新游標。游標沿用 inbox 的 utc~event_id 格式。
CREATE OR REPLACE FUNCTION platform_notifications.poll(a uuid,s uuid,after_at timestamptz,after_id text,n integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF n IS NULL OR n NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid poll limit'; END IF;
 IF (after_at IS NULL)<>(after_id IS NULL)
  OR (after_id IS NOT NULL AND (after_id!~'^[sc]:[1-9][0-9]{0,18}$' OR after_id!~'^[sc]:' OR NOT isfinite(after_at) OR date_trunc('milliseconds',after_at)<>after_at))
  OR (after_id IS NOT NULL AND after_id!~'^[sc]:[1-9][0-9]{0,18}$') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid poll cursor'; END IF;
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

-- 推播權杖註冊（冪等：同雜湊重新註冊即復活並更新平台／標籤）
CREATE OR REPLACE FUNCTION platform_notifications.push_register(a uuid,s uuid,p_token_hash text,plat text,label text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF p_token_hash IS NULL OR p_token_hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid push token'; END IF;
 IF plat NOT IN ('android','ios','web') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid push platform'; END IF;
 INSERT INTO identity.push_tokens(account_id,token_hash,platform,device_label)
 VALUES(a,p_token_hash,plat,label)
 ON CONFLICT(token_hash) DO UPDATE SET revoked_at=NULL,platform=EXCLUDED.platform,device_label=EXCLUDED.device_label,last_seen_at=clock_timestamp();
 WITH active AS (SELECT token_hash,row_number() OVER(ORDER BY last_seen_at DESC,x.created_at DESC) rn FROM identity.push_tokens x WHERE account_id=a AND revoked_at IS NULL)
 UPDATE identity.push_tokens t SET revoked_at=clock_timestamp() FROM active x WHERE t.token_hash=x.token_hash AND x.rn>8 AND t.revoked_at IS NULL;
 SELECT jsonb_build_object('registered',(SELECT count(*)::int FROM identity.push_tokens WHERE account_id=a AND revoked_at IS NULL)) INTO result;
 RETURN result;
END$$;

-- 推播權杖撤銷（由原始 token 之雜湊定位）
CREATE OR REPLACE FUNCTION platform_notifications.push_revoke(a uuid,s uuid,p_token_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb; r integer;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF p_token_hash IS NULL OR p_token_hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid push token'; END IF;
 UPDATE identity.push_tokens SET revoked_at=clock_timestamp() WHERE account_id=a AND token_hash=p_token_hash AND revoked_at IS NULL;
 GET DIAGNOSTICS r=ROW_COUNT;
 result:=jsonb_build_object('revoked',r::int);
 RETURN result;
END$$;

-- 已註冊推播裝置清單（雜湊僅回前 16 碼供對照，完整雜湊不外洩）
CREATE OR REPLACE FUNCTION platform_notifications.push_list(a uuid,s uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('devices',COALESCE(jsonb_agg(jsonb_build_object(
   'platform',t.platform,'label',t.device_label,'tokenHash',left(t.token_hash,16),
   'registeredAt',platform_content.utc(t.created_at),
   'lastSeenAt',platform_content.utc(t.last_seen_at)) ORDER BY t.created_at DESC),'[]'::jsonb))
 FROM identity.push_tokens t WHERE t.account_id=$1 AND t.revoked_at IS NULL;
$$;

REVOKE ALL ON identity.push_tokens FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON identity.push_tokens TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_notifications.poll(uuid,uuid,timestamptz,text,integer),
 platform_notifications.push_register(uuid,uuid,text,text,text),
 platform_notifications.push_revoke(uuid,uuid,text),
 platform_notifications.push_list(uuid,uuid) TO pinu_identity_runtime;

COMMIT;
