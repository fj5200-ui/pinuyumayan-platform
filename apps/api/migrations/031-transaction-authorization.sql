-- MAIN R57: transaction-local authorization for admin and push registry.
-- Additive follow-up; retain the committed migration history.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
CREATE FUNCTION platform_identity_admin.require_admin(a uuid,s uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM identity.accounts WHERE id=a AND active AND validation_only FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
 PERFORM 1 FROM identity.sessions WHERE id=s AND account_id=a AND level IN ('totp','passkey')
  AND revoked_at IS NULL AND expires_at>clock_timestamp()
  AND last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='system-operator' AND scope='system'
  AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
END$$;
CREATE OR REPLACE FUNCTION platform_identity_admin.list_members(a uuid,s uuid,q text,role_filter text,active_filter boolean,n integer,after_at timestamptz,after_id uuid,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE out jsonb; arr jsonb; cnt integer; last_at timestamptz; last_id uuid; m record; masked text;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF n<1 OR n>50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='limit out of range'; END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('member_list_viewed',a,s,req);
 arr:='[]'::jsonb; cnt:=0;
 FOR m IN
  SELECT x.id,x.identifier,x.display_name,x.active,x.created_at
  FROM identity.accounts x
  WHERE x.validation_only
    AND (active_filter IS NULL OR x.active=active_filter)
    AND (q IS NULL OR x.identifier LIKE '%'||q||'%' OR x.display_name LIKE '%'||q||'%')
    AND (role_filter IS NULL OR EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=x.id AND g.role=role_filter AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())))
    AND (after_at IS NULL OR (x.created_at,x.id)<(after_at,after_id))
  ORDER BY x.created_at DESC,x.id DESC
  LIMIT n
 LOOP
  cnt:=cnt+1;
  masked:=left(m.identifier,2)||'***'||substring(m.identifier FROM COALESCE(NULLIF(position('@' IN m.identifier),0),length(m.identifier)+1));
  arr:=arr||jsonb_build_object(
    'id',m.id,
    'identifier',masked,
    'displayName',m.display_name,
    'active',m.active,
    'createdAt',to_char(m.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'roles',platform_identity_admin.member_grants(m.id));
  last_at:=m.created_at; last_id:=m.id;
 END LOOP;
 out:=jsonb_build_object(
   'members',arr,
   'nextAt',CASE WHEN cnt=n THEN to_char(last_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END,
   'nextId',CASE WHEN cnt=n THEN last_id END);
 RETURN out;
END $$;

-- 單一成員完整檢視（完整識別碼、有效授權、活躍會話數、近期稽核）
CREATE OR REPLACE FUNCTION platform_identity_admin.get_member_detail(a uuid,s uuid,member uuid,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE out jsonb; m record; audits jsonb; sessions integer;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 SELECT * INTO m FROM identity.accounts x WHERE x.id=member AND x.validation_only;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member required'; END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('member_viewed',a,s,req);
 SELECT COALESCE(jsonb_agg(jsonb_build_object('event',v.event,'at',to_char(v.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY v.occurred_at DESC),'[]'::jsonb)
  INTO audits FROM (SELECT event,occurred_at FROM identity.audit WHERE account_id=member ORDER BY occurred_at DESC LIMIT 12) v;
 SELECT count(*) INTO sessions FROM identity.sessions WHERE account_id=member AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes';
 out:=jsonb_build_object(
  'member',jsonb_build_object(
    'id',m.id,'identifier',m.identifier,'displayName',m.display_name,'active',m.active,
    'createdAt',to_char(m.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'activeSessions',sessions,'roles',platform_identity_admin.member_grants(m.id)),
  'recentAudit',audits);
 RETURN out;
END $$;

-- 停權／復權（停權同時撤銷全部活躍會話；禁止自我修改避免管理斷頭）
CREATE OR REPLACE FUNCTION platform_identity_admin.set_member_active(a uuid,s uuid,member uuid,active_param boolean,reason text,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r integer;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF member=a THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='self modification denied'; END IF;
 IF NOT platform_identity_admin.member_exists(member) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member required'; END IF;
 IF length(reason)<1 OR length(reason)>200 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='reason out of range'; END IF;
 UPDATE identity.accounts SET active=active_param WHERE id=member AND validation_only;
 GET DIAGNOSTICS r=ROW_COUNT;
 IF r<>1 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member required'; END IF;
 IF NOT active_param THEN
  UPDATE identity.sessions SET revoked_at=clock_timestamp() WHERE account_id=member AND revoked_at IS NULL;
 END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES(CASE WHEN active_param THEN 'member_restored' ELSE 'member_suspended' END,member,s,req);
 RETURN jsonb_build_object('ok',true,'active',active_param);
END $$;

-- 指派角色與資源範圍（組合驗證、去重、可選期限；禁止自我指派）
CREATE OR REPLACE FUNCTION platform_identity_admin.assign_role(a uuid,s uuid,member uuid,r text,k text,expires_days integer,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF member=a THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='self modification denied'; END IF;
 IF NOT platform_identity_admin.live_target(member) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member required'; END IF;
 IF NOT platform_identity_admin.valid_role_scope(r,k) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='role scope mismatch'; END IF;
 IF expires_days IS NOT NULL AND (expires_days<1 OR expires_days>3650) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='expires out of range'; END IF;
 IF EXISTS(SELECT 1 FROM identity.grants WHERE account_id=member AND role=r AND scope=k AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())) THEN
  RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='duplicate grant';
 END IF;
 INSERT INTO identity.grants(account_id,role,scope,expires_at)
 VALUES(member,r,k,CASE WHEN expires_days IS NULL THEN NULL ELSE clock_timestamp()+expires_days*interval '1 day' END);
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('role_assigned',member,s,req);
 RETURN jsonb_build_object('ok',true,'grant',jsonb_build_object('role',r,'scope',k));
END $$;

-- 撤銷授權（基礎會員授權不可撤；禁止自我撤銷）
CREATE OR REPLACE FUNCTION platform_identity_admin.revoke_role(a uuid,s uuid,member uuid,gid bigint,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g record;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF member=a THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='self modification denied'; END IF;
 SELECT * INTO g FROM identity.grants WHERE id=gid AND account_id=member AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='grant required'; END IF;
 IF g.role='member' THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='base membership immutable'; END IF;
 UPDATE identity.grants SET revoked_at=clock_timestamp() WHERE id=gid;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('role_revoked',member,s,req);
 RETURN jsonb_build_object('ok',true);
END $$;

-- 稽核讀取（id 前進 keyset；事件與成員可過濾）
CREATE OR REPLACE FUNCTION platform_identity_admin.admin_audit(a uuid,s uuid,event_filter text,member_filter uuid,n integer,after_id bigint,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE out jsonb; arr jsonb; cnt integer; last_id bigint; v record;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF n<1 OR n>100 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='limit out of range'; END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('admin_audit_viewed',a,s,req);
 arr:='[]'::jsonb; cnt:=0;
 FOR v IN
  SELECT id,event,account_id,session_id,request_id,occurred_at
  FROM identity.audit
  WHERE (event_filter IS NULL OR event=event_filter)
    AND (member_filter IS NULL OR account_id=member_filter)
    AND (after_id IS NULL OR id<after_id)
  ORDER BY id DESC LIMIT n
 LOOP
  cnt:=cnt+1;
  arr:=arr||jsonb_build_object('id',v.id,'event',v.event,'accountId',v.account_id,'sessionId',v.session_id,'requestId',v.request_id,
    'at',to_char(v.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  last_id:=v.id;
 END LOOP;
 out:=jsonb_build_object('entries',arr,'nextId',CASE WHEN cnt=n THEN last_id END);
 RETURN out;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_identity_admin FROM PUBLIC,pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION
 platform_identity_admin.list_members(uuid,uuid,text,text,boolean,integer,timestamptz,uuid,text),
 platform_identity_admin.get_member_detail(uuid,uuid,uuid,text),
 platform_identity_admin.set_member_active(uuid,uuid,uuid,boolean,text,text),
 platform_identity_admin.assign_role(uuid,uuid,uuid,text,text,integer,text),
 platform_identity_admin.revoke_role(uuid,uuid,uuid,bigint,text),
 platform_identity_admin.admin_audit(uuid,uuid,text,uuid,integer,bigint,text)
 TO pinu_identity_runtime;
CREATE OR REPLACE FUNCTION platform_notifications.push_register(a uuid,s uuid,p_token_hash text,plat text,label text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF p_token_hash IS NULL OR p_token_hash!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid push token'; END IF;
 IF plat IS NULL OR plat NOT IN ('android','ios','web') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid push platform'; END IF;
 INSERT INTO identity.push_tokens(account_id,token_hash,platform,device_label)
 VALUES(a,p_token_hash,plat,label)
 ON CONFLICT(token_hash) DO UPDATE SET revoked_at=NULL,platform=EXCLUDED.platform,device_label=EXCLUDED.device_label,last_seen_at=clock_timestamp()
 WHERE identity.push_tokens.account_id=a;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='push token unavailable'; END IF;
 WITH active AS (SELECT token_hash,row_number() OVER(ORDER BY last_seen_at DESC,x.created_at DESC) rn FROM identity.push_tokens x WHERE account_id=a AND revoked_at IS NULL)
 UPDATE identity.push_tokens t SET revoked_at=clock_timestamp() FROM active x WHERE t.token_hash=x.token_hash AND x.rn>8 AND t.revoked_at IS NULL;
 SELECT jsonb_build_object('registered',(SELECT count(*)::int FROM identity.push_tokens WHERE account_id=a AND revoked_at IS NULL)) INTO result;
 RETURN result;
END$$;

CREATE OR REPLACE FUNCTION platform_notifications.push_list(a uuid,s uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 SELECT jsonb_build_object('devices',COALESCE(jsonb_agg(jsonb_build_object(
   'platform',t.platform,'label',t.device_label,'tokenHash',left(t.token_hash,16),
   'registeredAt',platform_content.utc(t.created_at),
   'lastSeenAt',platform_content.utc(t.last_seen_at)) ORDER BY t.created_at DESC),'[]'::jsonb))
 INTO result FROM identity.push_tokens t WHERE t.account_id=a AND t.revoked_at IS NULL;
 RETURN result;
END
$$;

REVOKE ALL ON identity.push_tokens FROM PUBLIC,pinu_identity_runtime;
REVOKE ALL ON FUNCTION platform_notifications.poll(uuid,uuid,timestamptz,text,integer),
 platform_notifications.push_register(uuid,uuid,text,text,text),
 platform_notifications.push_revoke(uuid,uuid,text),
 platform_notifications.push_list(uuid,uuid) FROM PUBLIC;
COMMIT;
