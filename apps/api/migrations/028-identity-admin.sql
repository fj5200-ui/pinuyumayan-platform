-- eng-14-04 完整角色、資源範圍及會員管理
-- 管理端成員目錄、角色指派/撤銷、停權復權與稽核讀取。
-- 全部以 SECURITY DEFINER 函數提供；runtime 帳號 pinu_identity_runtime 僅取得 EXECUTE，
-- 不直接取得 identity.accounts／identity.grants／identity.audit 的寫權，維持既有安全模型。
BEGIN;

CREATE SCHEMA IF NOT EXISTS platform_identity_admin;

REVOKE ALL ON SCHEMA platform_identity_admin FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_identity_admin TO pinu_identity_runtime;

-- 管理者資格：活躍正式帳號 + system-operator(system) 有效授權
CREATE OR REPLACE FUNCTION platform_identity_admin.live_admin(a uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM identity.accounts x
  WHERE x.id=$1 AND x.active AND x.validation_only
    AND EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=$1 AND g.role='system-operator' AND g.scope='system' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()))
 );
$$;

-- 目標成員資格：活躍正式帳號
CREATE OR REPLACE FUNCTION platform_identity_admin.live_target(a uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM identity.accounts x WHERE x.id=$1 AND x.active AND x.validation_only);
$$;

-- 目標成員存在（不限活躍）：供停權／復權與檢視使用，否則無法復權已停權帳號
CREATE OR REPLACE FUNCTION platform_identity_admin.member_exists(a uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM identity.accounts x WHERE x.id=$1 AND x.validation_only);
$$;

-- 成員有效授權清單（含基礎會員授權）
CREATE OR REPLACE FUNCTION platform_identity_admin.member_grants(a uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE(jsonb_agg(jsonb_build_object('role',role,'scope',scope) ORDER BY role,scope),'[]'::jsonb)
 FROM identity.grants WHERE account_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp());
$$;

-- 角色與資源範圍組合驗證（與 identity.grants 的 grants_check 同步）
CREATE OR REPLACE FUNCTION platform_identity_admin.valid_role_scope(r text,k text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT ($1<>'member' AND $2<>'self') AND (
   ($1 IN ('content-editor','content-reviewer','content-publisher') AND $2 IN ('home','news','events','knowledge'))
   OR ($1='content-reviewer' AND $2='social')
   OR ($1='system-operator' AND $2='system')
   OR ($1='support-agent' AND $2='support')
 );
$$;

-- 成員目錄（keyset 分頁；清單層識別碼遮罩，完整位址僅於單一成員檢視提供）
CREATE OR REPLACE FUNCTION platform_identity_admin.list_members(a uuid,s uuid,q text,role_filter text,active_filter boolean,n integer,after_at timestamptz,after_id uuid,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE out jsonb; arr jsonb; cnt integer; last_at timestamptz; last_id uuid; m record; masked text;
BEGIN
 IF NOT platform_identity_admin.live_admin(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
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
 IF NOT platform_identity_admin.live_admin(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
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
 IF NOT platform_identity_admin.live_admin(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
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
 IF NOT platform_identity_admin.live_admin(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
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
 IF NOT platform_identity_admin.live_admin(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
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
 IF NOT platform_identity_admin.live_admin(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='admin required'; END IF;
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

-- 稽核事件白名單擴充（沿用 027 的動態合併模式）
DO $$
DECLARE cons record; base text; evs text[]; addl text[]:=ARRAY['member_list_viewed','member_viewed','member_suspended','member_restored','role_assigned','role_revoked','admin_audit_viewed'];
BEGIN
 SELECT conname, pg_get_constraintdef(oid) AS def INTO cons
  FROM pg_constraint
  WHERE conrelid='identity.audit'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%event%'
  LIMIT 1;
 IF cons.conname IS NULL THEN RAISE EXCEPTION 'identity.audit event constraint not found'; END IF;
 base := COALESCE(substring(cons.def from 'IN \((.*)\)'), substring(cons.def from 'ARRAY\[(.*)\]'));
 IF base IS NULL THEN RAISE EXCEPTION 'unexpected constraint shape: %', cons.def; END IF;
 evs := ARRAY(SELECT btrim(split_part(btrim(v), '::', 1), chr(39)) FROM unnest(string_to_array(base, ',')) v WHERE length(btrim(v))>0);
 evs := (SELECT array_agg(DISTINCT v) FROM unnest(evs || addl) AS v);
 EXECUTE format('ALTER TABLE identity.audit DROP CONSTRAINT %I', cons.conname);
 EXECUTE format('ALTER TABLE identity.audit ADD CHECK(event IN (%s))',
   (SELECT string_agg(quote_literal(v), ',') FROM unnest(evs) v));
END $$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA platform_identity_admin TO pinu_identity_runtime;

COMMIT;
