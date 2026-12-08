-- eng-14-04 角色與會員管理資料庫驗證（以 pinu_owner 於開發資料庫執行）
-- 驗證：管理門檻（system-operator）、自我保護、角色組合驗證、去重、停權撤會話、稽核讀取
-- 檔末顯式清理，非破壞。
BEGIN;
SET LOCAL statement_timeout='12s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE admin_id uuid;member_id uuid;grant_id bigint;v jsonb;denied boolean;n integer;sess uuid;admin_sess uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts WHERE identifier LIKE 'eng1404-%') THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('eng1404-admin@example.invalid','管理測試','scrypt-v1$00$'||repeat('0',128)) RETURNING id INTO admin_id;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(admin_id,'system-operator','system');
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(admin_id,repeat('c',64),'totp') RETURNING id INTO admin_sess;
 INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('eng1404-member@example.invalid','成員測試','scrypt-v1$00$'||repeat('0',128)) RETURNING id INTO member_id;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(member_id,'member','self');
 RAISE NOTICE 'PASS baseline admin and member accounts created';

 -- 非管理者呼叫必須被拒
 denied:=false;
 BEGIN
  PERFORM platform_identity_admin.list_members(member_id,NULL,NULL,NULL,NULL,20,NULL,NULL,'eng1404-sql');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'non-admin call to list_members accepted';END IF;
 RAISE NOTICE 'PASS non-admin denied on list_members';

 denied:=false;
 BEGIN
  PERFORM platform_identity_admin.assign_role(member_id,NULL,admin_id,'content-editor','home',NULL,'eng1404-sql');
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'non-admin call to assign_role accepted';END IF;
 RAISE NOTICE 'PASS non-admin denied on assign_role';

 -- 成員目錄：遮罩識別碼
 v:=platform_identity_admin.list_members(admin_id,admin_sess,'eng1404',NULL,NULL,20,NULL,NULL,'eng1404-sql');
 IF jsonb_array_length(v->'members')<>2 THEN RAISE EXCEPTION 'member list count mismatch: %',v->'members';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v->'members') e WHERE e->>'identifier' NOT LIKE '%***@%') THEN RAISE EXCEPTION 'identifier not masked in list';END IF;
 RAISE NOTICE 'PASS member directory lists with masked identifiers';

 -- 單一成員檢視：完整識別碼與授權
 v:=platform_identity_admin.get_member_detail(admin_id,admin_sess,member_id,'eng1404-sql');
 IF v->'member'->>'identifier' <>'eng1404-member@example.invalid' THEN RAISE EXCEPTION 'detail identifier mismatch';END IF;
 IF (v->'member'->'roles')::text NOT LIKE '%member%' THEN RAISE EXCEPTION 'detail roles missing member grant';END IF;
 RAISE NOTICE 'PASS member detail exposes full identifier and grants';

 -- 角色指派：有效組合、重複拒絕、無效組合拒絕
 v:=platform_identity_admin.assign_role(admin_id,admin_sess,member_id,'content-editor','news',90,'eng1404-sql');
 IF v->>'ok' <> 'true' THEN RAISE EXCEPTION 'assign_role failed';END IF;
 denied:=false;
 BEGIN
  PERFORM platform_identity_admin.assign_role(admin_id,admin_sess,member_id,'content-editor','news',NULL,'eng1404-sql');
 EXCEPTION WHEN unique_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'duplicate grant accepted';END IF;
 RAISE NOTICE 'PASS role assignment with duplicate rejection';
 denied:=false;
 BEGIN
  PERFORM platform_identity_admin.assign_role(admin_id,admin_sess,member_id,'content-editor','system',NULL,'eng1404-sql');
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true;
 WHEN OTHERS THEN IF SQLERRM LIKE '%role scope mismatch%' THEN denied:=true; END IF;END;
 IF NOT denied THEN RAISE EXCEPTION 'invalid role scope pair accepted';END IF;
 RAISE NOTICE 'PASS invalid role scope pair rejected';

 -- 自我保護：管理者不可修改自己的角色與狀態
 denied:=false;
 BEGIN
  PERFORM platform_identity_admin.assign_role(admin_id,admin_sess,admin_id,'content-editor','home',NULL,'eng1404-sql');
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE '%self modification denied%' THEN denied:=true; END IF;END;
 IF NOT denied THEN RAISE EXCEPTION 'self role assignment accepted';END IF;
 denied:=false;
 BEGIN
  PERFORM platform_identity_admin.set_member_active(admin_id,admin_sess,admin_id,false,'自我停權','eng1404-sql');
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE '%self modification denied%' THEN denied:=true; END IF;END;
 IF NOT denied THEN RAISE EXCEPTION 'self suspension accepted';END IF;
 RAISE NOTICE 'PASS self modification protection';

 -- 撤銷角色：非基礎會員授權可撤、基礎會員授權不可撤
 SELECT g.id INTO grant_id FROM identity.grants g WHERE g.account_id=member_id AND g.role='content-editor' AND g.scope='news';
 v:=platform_identity_admin.revoke_role(admin_id,admin_sess,member_id,grant_id,'eng1404-sql');
 IF v->>'ok' <> 'true' THEN RAISE EXCEPTION 'revoke_role failed';END IF;
 denied:=false;
 BEGIN
  SELECT g.id INTO grant_id FROM identity.grants g WHERE g.account_id=member_id AND g.role='member' AND g.scope='self';
  PERFORM platform_identity_admin.revoke_role(admin_id,admin_sess,member_id,grant_id,'eng1404-sql');
 EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE '%base membership immutable%' THEN denied:=true; END IF;END;
 IF NOT denied THEN RAISE EXCEPTION 'base membership revocation accepted';END IF;
 RAISE NOTICE 'PASS role revocation with base membership protection';

 -- 停權撤銷全部活躍會話，復權後帳號回可用
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(member_id,repeat('a',64),'password') RETURNING id INTO sess;
 v:=platform_identity_admin.set_member_active(admin_id,admin_sess,member_id,false,'違規停權','eng1404-sql');
 IF v->>'active' = 'true' OR v->>'ok' <> 'true' THEN RAISE EXCEPTION 'suspend result mismatch';END IF;
 IF (SELECT revoked_at IS NULL FROM identity.sessions WHERE id=sess) THEN RAISE EXCEPTION 'suspension left session live';END IF;
 IF (SELECT active FROM identity.accounts WHERE id=member_id) THEN RAISE EXCEPTION 'suspension did not deactivate account';END IF;
 v:=platform_identity_admin.get_member_detail(admin_id,admin_sess,member_id,'eng1404-sql');
 IF (v->'member'->>'active') = 'true' THEN RAISE EXCEPTION 'suspended member detail shows active';END IF;
 v:=platform_identity_admin.set_member_active(admin_id,admin_sess,member_id,true,'復權','eng1404-sql');
 IF v->>'active' <> 'true' THEN RAISE EXCEPTION 'restore failed';END IF;
 IF NOT (SELECT active FROM identity.accounts WHERE id=member_id) THEN RAISE EXCEPTION 'restore did not activate account';END IF;
 RAISE NOTICE 'PASS suspension revokes sessions and restore reactivates';

 -- 稽核讀取：含本次角色與狀態事件
 v:=platform_identity_admin.admin_audit(admin_id,admin_sess,NULL,member_id,50,NULL,'eng1404-sql');
 n:=jsonb_array_length(v->'entries');
 IF n<3 THEN RAISE EXCEPTION 'audit entries missing: %',v->'entries';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'entries') e WHERE e->>'event' IN ('role_assigned','member_suspended','member_restored')) THEN RAISE EXCEPTION 'expected audit events missing';END IF;
 v:=platform_identity_admin.admin_audit(admin_id,admin_sess,'role_assigned',NULL,50,NULL,'eng1404-sql');
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v->'entries') e WHERE e->>'event'='role_assigned') THEN RAISE EXCEPTION 'event filter failed';END IF;
 RAISE NOTICE 'PASS audit read with event and member filters';

 DELETE FROM identity.audit WHERE request_id='eng1404-sql' OR account_id IN (admin_id,member_id);
 DELETE FROM identity.sessions WHERE account_id IN (admin_id,member_id);
 DELETE FROM identity.grants WHERE account_id IN (admin_id,member_id);
 DELETE FROM identity.accounts WHERE id IN (admin_id,member_id);
END $$;
COMMIT;
