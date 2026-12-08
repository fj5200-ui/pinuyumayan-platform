-- eng-30-03 官方標章與跨來源索引資料庫驗證（以套用遷移之資料庫擁有者角色執行）
-- 驗證：標章授予 fail-closed 閘門（權利+文化+標籤+查證證據齊備且未下架）、管理門檻
-- （system-operator、totp/passkey、交易內 require_admin）、重複授予拒絕、撤權立即失效、
-- 公開索引僅含核准項目與其生效標章、keyset 分頁、稽核白名單、角色邊界。
-- 檔末整體回滾，非破壞。
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE admin_id uuid;member_id uuid;admin_sess uuid;member_sess uuid;
 batch_id text;sid text;rid text;rid_pending text;pub1 text;pub2 text;
 badge uuid;badge2 uuid;grant_id uuid;v jsonb;denied boolean;items jsonb;cur text;curjson jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM platform_heritage.official_badges WHERE code LIKE 'eng0303%')
  OR EXISTS(SELECT 1 FROM identity.accounts WHERE identifier LIKE 'eng0303-%')
  OR EXISTS(SELECT 1 FROM platform_heritage.source_records WHERE source_key LIKE 'eng0303%') THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 IF to_regprocedure('platform_heritage.public_index(jsonb)') IS NULL OR to_regprocedure('platform_heritage.public_badges(text)') IS NULL
  OR to_regprocedure('platform_heritage.create_badge(uuid,uuid,text,text,text,text)') IS NULL
  OR to_regprocedure('platform_heritage.grant_badge(uuid,uuid,uuid,text,text,text)') IS NULL
  OR to_regprocedure('platform_heritage.revoke_badge(uuid,uuid,uuid,text,text)') IS NULL
  OR to_regprocedure('platform_heritage.list_badges(uuid,uuid,boolean,integer,timestamptz,uuid,text)') IS NULL
  OR to_regclass('platform_heritage.official_badges') IS NULL OR to_regclass('platform_heritage.badge_grants') IS NULL
  THEN RAISE EXCEPTION 'migration 036 objects missing';END IF;
 RAISE NOTICE 'PASS migration 036 objects present';

 -- 管理者與一般成員 fixtures（沿用 identity-admin-database.sql 模式）
 INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('eng0303-admin@example.invalid','標章管理測試','scrypt-v1$00$'||repeat('0',128)) RETURNING id INTO admin_id;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(admin_id,'system-operator','system');
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(admin_id,repeat('c',64),'totp') RETURNING id INTO admin_sess;
 INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('eng0303-member@example.invalid','標章成員測試','scrypt-v1$00$'||repeat('0',128)) RETURNING id INTO member_id;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(member_id,'member','self');
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(member_id,repeat('d',64),'password') RETURNING id INTO member_sess;

 -- 跨來源來源記錄與權利記錄（一份權利文化核定未齊、一份全齊）
 batch_id:=repeat('1',40);
 INSERT INTO platform_heritage.research_batches(id,source_commit,source_sha256,receipt)
  VALUES(batch_id,batch_id,repeat('2',64),'{"fixture":"eng0303"}'::jsonb);
 sid:=repeat('3',64);
 INSERT INTO platform_heritage.source_records(id,batch_id,domain,source_key,title,provider,source_payload)
  VALUES(sid,batch_id,'culture','eng0303-source','驗證來源','fixture-provider','{}'::jsonb);
 rid:=repeat('4',64);
 INSERT INTO platform_heritage.rights_records(id,source_id,record_key,unit,label_raw,license_code,label_state,
  location_rights,content_rights,media_rights,culture_conditions,spatial_quality,upstream_decision,upstream_payload,
  rights_state,culture_state,source_checked,conditions_checked,rights_evidence,culture_evidence,notice)
  VALUES(rid,sid,'eng0303-rec','item','CC BY 4.0','CC-BY-4.0','verified','open','open','open','無額外限制','n/a','kept','{}'::jsonb,
  'approved','approved',true,true,'eng0303 權利查證證據','eng0303 文化核定證據',
  jsonb_build_object('code','CC-BY-4.0','rawLabel','CC BY 4.0','version','4.0','officialUri','https://creativecommons.org/licenses/by/4.0/','labelState','verified','sourceTitle','驗證來源','sourceUri','fixture://eng0303/source','provider','fixture-provider','creator','fixture-creator','rightsHolder','fixture-holder','attribution','fixture-provider / fixture-creator','sourceVersion','1','adaptation','none','modificationNote','','rightsState','approved','cultureState','approved','sourceChecked',true,'conditionsChecked',true,'markerVerified',true));
 rid_pending:=repeat('5',64);
 INSERT INTO platform_heritage.rights_records(id,source_id,record_key,unit,label_raw,license_code,label_state,
  location_rights,content_rights,media_rights,culture_conditions,spatial_quality,upstream_decision,upstream_payload,
  rights_state,culture_state,source_checked,conditions_checked,rights_evidence,culture_evidence,notice)
  VALUES(rid_pending,sid,'eng0303-rec-pending','item','未核定','CC-BY-4.0','reported','open','open','open','待查','n/a','kept','{}'::jsonb,
  'pending','pending',false,false,NULL,NULL,NULL);
 RAISE NOTICE 'PASS heritage fixtures created';

 -- 出版版本：pub1 全齊、pub2 全齊（分頁用）
 pub1:=repeat('6',64);
 INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,effective_at)
  VALUES(pub1,1,rid,'culture','驗證文化版本一','祭儀','eng0303 索引驗證版本一','content',clock_timestamp()-interval '2 hours');
 pub2:=repeat('7',64);
 INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,effective_at)
  VALUES(pub2,1,rid,'culture','驗證文化版本二','祭儀','eng0303 索引驗證版本二','content',clock_timestamp()-interval '1 hour');
 -- 未下架前 pub1/pub2 均應出現在 public_items（權利已全齊）
 IF (SELECT count(*) FROM platform_heritage.public_items WHERE id IN (pub1,pub2))<>2 THEN RAISE EXCEPTION 'public_items baseline mismatch';END IF;
 RAISE NOTICE 'PASS approved publications enter public_items';

 -- 非管理者呼叫一律拒絕
 denied:=false;
 BEGIN PERFORM platform_heritage.create_badge(member_id,member_sess,'eng0303-badge','x','','eng0303-sql');EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'non-admin create_badge accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_heritage.grant_badge(member_id,member_sess,gen_random_uuid(),pub1,NULL,'eng0303-sql');EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'non-admin grant_badge accepted';END IF;
 RAISE NOTICE 'PASS non-admin denied on badge administration';

 -- 建立標章：代碼重複拒絕；標籤/描述邊界
 v:=platform_heritage.create_badge(admin_id,admin_sess,'eng0303-badge','官方核定文化標章','eng0303 驗證標章','eng0303-sql');
 badge:=(v->>'id')::uuid;
 IF v->>'ok'<>'true' THEN RAISE EXCEPTION 'create_badge failed';END IF;
 denied:=false;
 BEGIN PERFORM platform_heritage.create_badge(admin_id,admin_sess,'eng0303-badge','重複','','eng0303-sql');EXCEPTION WHEN unique_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'duplicate badge code accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_heritage.create_badge(admin_id,admin_sess,'Bad Code','x','','eng0303-sql');EXCEPTION WHEN invalid_parameter_value THEN denied:=true;WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'invalid badge code accepted';END IF;
 RAISE NOTICE 'PASS badge registry creation and uniqueness';

 -- fail-closed 閘門：未核定權利的出版版本不得授予標章
 denied:=false;
 BEGIN PERFORM platform_heritage.grant_badge(admin_id,admin_sess,badge,repeat('9',64),NULL,'eng0303-sql');EXCEPTION WHEN check_violation THEN denied:=true;WHEN foreign_key_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'grant on nonexistent publication accepted';END IF;
 RAISE NOTICE 'PASS grant on nonexistent publication rejected';
 -- 對 pending 權利建立出版版本並驗證閘門拒絕
 INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,effective_at)
  VALUES(repeat('8',64),1,rid_pending,'culture','未核定版本','祭儀','eng0303 未核定','content',clock_timestamp()-interval '3 hours');
 denied:=false;
 BEGIN PERFORM platform_heritage.grant_badge(admin_id,admin_sess,badge,repeat('8',64),NULL,'eng0303-sql');EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'grant on unapproved publication accepted';END IF;
 RAISE NOTICE 'PASS fail-closed gate rejects unapproved publication';

 -- 生效授予與重複拒絕
 v:=platform_heritage.grant_badge(admin_id,admin_sess,badge,pub1,'首次核定','eng0303-sql');
 grant_id:=(v->>'grantId')::uuid;
 denied:=false;
 BEGIN PERFORM platform_heritage.grant_badge(admin_id,admin_sess,badge,pub1,NULL,'eng0303-sql');EXCEPTION WHEN unique_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'duplicate live grant accepted';END IF;
 RAISE NOTICE 'PASS grant recorded and duplicate rejected';

 -- 公開標章與索引
 v:=platform_heritage.public_badges(pub1);
 IF v->'badges'->0->>'code'<>'eng0303-badge' THEN RAISE EXCEPTION 'public badges mismatch: %',v;END IF;
 v:=platform_heritage.public_badges(repeat('8',64));
 IF v->>'badges'::text<>'[]' THEN RAISE EXCEPTION 'unapproved publication leaked badges';END IF;
 v:=platform_heritage.public_badges('short');
 IF v->>'badges'::text<>'[]' THEN RAISE EXCEPTION 'malformed id leaked badges';END IF;
 items:=platform_heritage.public_index(jsonb_build_object('limit',10));
 IF (items->>'total')::integer<2 THEN RAISE EXCEPTION 'index total mismatch';END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(items->'items') e WHERE e->>'publicationId'=pub1 AND jsonb_array_length(e->'badges')=1) THEN RAISE EXCEPTION 'index missing badge on pub1';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(items->'items') e WHERE e->>'publicationId'=repeat('8',64)) THEN RAISE EXCEPTION 'unapproved publication in index';END IF;
 items:=platform_heritage.public_index(jsonb_build_object('kind','places'));
 IF (items->>'total')::integer<>0 THEN RAISE EXCEPTION 'kind filter mismatch';END IF;
 items:=platform_heritage.public_index(jsonb_build_object('category','不存在'));
 IF (items->>'total')::integer<>0 THEN RAISE EXCEPTION 'category filter mismatch';END IF;
 RAISE NOTICE 'PASS public badges and index honor approvals and filters';

 -- keyset 分頁
 items:=platform_heritage.public_index(jsonb_build_object('limit',1));
 IF jsonb_array_length(items->'items')<>1 THEN RAISE EXCEPTION 'page size mismatch';END IF;
 cur:=items->>'nextCursor';
 IF cur IS NULL THEN RAISE EXCEPTION 'nextCursor missing';END IF;
 curjson:=(convert_from(decode(translate(cur,'-_','+/') || repeat('=',(4-length(cur)%4)%4),'base64'),'UTF8'))::jsonb;
 IF curjson->>'id' IS NULL OR curjson->>'at' IS NULL THEN RAISE EXCEPTION 'cursor shape mismatch';END IF;
 items:=platform_heritage.public_index(jsonb_build_object('limit',1,'afterAt',curjson->>'at','afterId',curjson->>'id'));
 IF jsonb_array_length(items->'items')<>1 THEN RAISE EXCEPTION 'second page size mismatch';END IF;
 IF (items->'items'->0->>'publicationId')=curjson->>'id' THEN RAISE EXCEPTION 'second page repeats first item';END IF;
 RAISE NOTICE 'PASS keyset pagination advances without repeats';

 -- 撤權立即失效；下架後不得重新授予
 v:=platform_heritage.revoke_badge(admin_id,admin_sess,grant_id,'eng0303 撤權驗證','eng0303-sql');
 denied:=false;
 BEGIN PERFORM platform_heritage.revoke_badge(admin_id,admin_sess,grant_id,'再次','eng0303-sql');EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'double revoke accepted';END IF;
 v:=platform_heritage.public_badges(pub1);
 IF jsonb_array_length(v->'badges')<>0 THEN RAISE EXCEPTION 'revoked badge still public';END IF;
 v:=platform_heritage.grant_badge(admin_id,admin_sess,badge,pub1,'重新核定','eng0303-sql');
 grant_id:=(v->>'grantId')::uuid;
 UPDATE platform_heritage.official_badges SET active=false WHERE id=badge;
 IF jsonb_array_length(platform_heritage.public_badges(pub1)->'badges')<>0 THEN RAISE EXCEPTION 'inactive badge still public';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(platform_heritage.public_index(jsonb_build_object('limit',10))->'items') e WHERE e->>'publicationId'=pub1 AND jsonb_array_length(e->'badges')<>0) THEN RAISE EXCEPTION 'inactive badge still indexed';END IF;
 RAISE NOTICE 'PASS inactive badge excluded from both public endpoints';
 UPDATE platform_heritage.official_badges SET active=true WHERE id=badge;
 PERFORM platform_heritage.revoke_badge(admin_id,admin_sess,grant_id,'withdrawal regression','eng0303-sql');
 UPDATE platform_heritage.publication_versions SET withdrawn_at=clock_timestamp() WHERE id=pub1 AND revision=1;
 denied:=false;
 BEGIN PERFORM platform_heritage.grant_badge(admin_id,admin_sess,badge,pub1,NULL,'eng0303-sql');EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'grant on withdrawn publication accepted';END IF;
 IF EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=pub1) THEN RAISE EXCEPTION 'withdrawn publication still indexed';END IF;
 RAISE NOTICE 'PASS revocation immediate, withdrawal blocks regrant and hides index';

 -- 停用標章後不得授予
 UPDATE platform_heritage.official_badges SET active=false WHERE id=badge;
 denied:=false;
 BEGIN PERFORM platform_heritage.grant_badge(admin_id,admin_sess,badge,pub2,NULL,'eng0303-sql');EXCEPTION WHEN check_violation THEN denied:=true;WHEN foreign_key_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'grant on inactive badge accepted';END IF;
 UPDATE platform_heritage.official_badges SET active=true WHERE id=badge;
 RAISE NOTICE 'PASS inactive badge cannot be granted';

 -- 清冊與稽核
 v:=platform_heritage.list_badges(admin_id,admin_sess,NULL,20,NULL,NULL,'eng0303-sql');
 IF (v->'badges')::text NOT LIKE '%eng0303-badge%' THEN RAISE EXCEPTION 'badge list missing fixture';END IF;
 IF (SELECT count(*) FROM identity.audit WHERE request_id='eng0303-sql' AND event IN ('badge_created','badge_list_viewed','badge_granted','badge_revoked'))<4 THEN RAISE EXCEPTION 'badge audit trail incomplete';END IF;
 RAISE NOTICE 'PASS badge list and audit trail recorded';

 -- 角色邊界：兩角色皆不得直接讀寫標章資料表；應用角色僅可執行函式
 IF NOT has_schema_privilege('pinu_identity_runtime','platform_heritage','USAGE')
  OR has_table_privilege('status_reader_writer','platform_heritage.official_badges','SELECT')
  OR has_table_privilege('status_reader_writer','platform_heritage.badge_grants','SELECT')
  OR has_table_privilege('pinu_identity_runtime','platform_heritage.official_badges','INSERT')
  OR has_table_privilege('pinu_identity_runtime','platform_heritage.badge_grants','UPDATE')
  OR NOT has_function_privilege('pinu_identity_runtime','platform_heritage.create_badge(uuid,uuid,text,text,text,text)','EXECUTE')
  OR NOT has_function_privilege('status_reader_writer','platform_heritage.public_index(jsonb)','EXECUTE')
  THEN RAISE EXCEPTION 'badge role boundary mismatch';END IF;
 RAISE NOTICE 'PASS least privilege on badge tables and functions';
END$$;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM platform_heritage.official_badges WHERE code LIKE 'eng0303%')
  OR EXISTS(SELECT 1 FROM identity.accounts WHERE identifier LIKE 'eng0303-%')
  OR EXISTS(SELECT 1 FROM platform_heritage.publication_versions WHERE id=repeat('6',64))
  THEN RAISE EXCEPTION 'fixture leaked';END IF;
 IF EXISTS(SELECT 1 FROM identity.audit WHERE request_id='eng0303-sql') THEN RAISE EXCEPTION 'audit fixture leaked';END IF;
 RAISE NOTICE 'PASS rollback removes all eng0303 fixtures';
END$$;
ROLLBACK;
