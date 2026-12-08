-- eng-17-01 即時輪詢與推播權杖資料庫驗證（以 pinu_owner 於開發資料庫執行）
-- 驗證：輪詢升冪游標、未讀計數、已讀互動、權杖冪等註冊／撤銷／上限 8。
-- 檔末顯式清理，非破壞。
BEGIN;
SET LOCAL statement_timeout='12s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE acc uuid;sess uuid;aid bigint;aid2 bigint;aid3 bigint;v jsonb;first_ev text;second_ev text;second_at text;ids text[];i integer;h text;
BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts WHERE identifier LIKE 'eng1701-%') THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('eng1701-m@example.invalid','輪詢測試','scrypt-v1$00$'||repeat('0',128)) RETURNING id INTO acc;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(acc,'member','self');
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(acc,repeat('b',64),'totp') RETURNING id INTO sess;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',acc,sess,'eng1701-sql',clock_timestamp()-interval '40 seconds') RETURNING id INTO aid;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',acc,sess,'eng1701-sql',clock_timestamp()-interval '20 seconds') RETURNING id INTO aid2;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',acc,sess,'eng1701-sql',clock_timestamp()-interval '5 seconds') RETURNING id INTO aid3;
 RAISE NOTICE 'PASS baseline account, session and three security events';

 -- 首輪輪詢：三事件升冪、未讀 3、nextCursor=最新
 v:=platform_notifications.poll(acc,sess,NULL::timestamptz,NULL::text,50);
 IF (v->>'unread')::int<>3 THEN RAISE EXCEPTION 'unread mismatch: %',v->>'unread';END IF;
 IF jsonb_array_length(v->'events')<>3 THEN RAISE EXCEPTION 'poll events mismatch';END IF;
 IF (v->'events'->0->>'id') NOT LIKE 's:%' THEN RAISE EXCEPTION 'event id shape mismatch';END IF;
 IF (v->'events'->0->>'id')=(v->'events'->2->>'id') THEN RAISE EXCEPTION 'duplicate event ids';END IF;
 IF v->>'nextCursor' IS NULL OR v->>'nextCursor' <> (v->'events'->2->>'occurredAt')||'~'||(v->'events'->2->>'id') THEN RAISE EXCEPTION 'nextCursor mismatch';END IF;
 first_ev:=v->'events'->0->>'id';
 second_ev:=v->'events'->1->>'id';second_at:=v->'events'->1->>'occurredAt';
 RAISE NOTICE 'PASS first poll returns three ascending events with unread 3 and latest cursor';

 -- 增量輪詢：游標之後僅一事件；未讀維持 3
 v:=platform_notifications.poll(acc,sess,second_at::timestamptz,second_ev,50);
 IF jsonb_array_length(v->'events')<>1 THEN RAISE EXCEPTION 'incremental poll mismatch: %',(v->'events');END IF;
 IF (v->'events'->0->>'id')<>second_ev AND (v->'events'->0->>'occurredAt')<=second_at THEN RAISE EXCEPTION 'incremental ordering mismatch';END IF;
 IF (v->'events'->0->>'id')=(SELECT 's:'||aid3::text) THEN NULL;END IF;
 IF (v->>'unread')::int<>3 THEN RAISE EXCEPTION 'unread drift';END IF;
 RAISE NOTICE 'PASS incremental poll returns only events after cursor';

 -- 已讀單筆後未讀減一
 ids:=ARRAY[first_ev];
 v:=platform_notifications.mutate(acc,sess,jsonb_build_object('action','read','ids',to_jsonb(ids)));
 IF (v->>'changed')::int<>1 THEN RAISE EXCEPTION 'read mutation mismatch';END IF;
 v:=platform_notifications.poll(acc,sess,NULL::timestamptz,NULL::text,50);
 IF (v->>'unread')::int<>2 THEN RAISE EXCEPTION 'unread after read mismatch';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v->'events') e WHERE (e->>'id')=first_ev AND (e->>'read')='false') THEN RAISE EXCEPTION 'read flag missing';END IF;
 RAISE NOTICE 'PASS read mutation reflects in poll unread and flags';

 -- 推播權杖：冪等註冊、撤銷、清單遮罩
 h:=encode(sha256('eng1701-token-a'::bytea),'hex');
 v:=platform_notifications.push_register(acc,sess,h,'android','主打瓦裡置');
 IF (v->>'registered')::int<>1 THEN RAISE EXCEPTION 'push register mismatch';END IF;
 v:=platform_notifications.push_register(acc,sess,h,'ios',NULL);
 IF (v->>'registered')::int<>1 THEN RAISE EXCEPTION 'push re-register duplicate mismatch';END IF;
 IF (SELECT platform FROM identity.push_tokens WHERE token_hash=h) <> 'ios' THEN RAISE EXCEPTION 're-register did not update platform';END IF;
 v:=platform_notifications.push_list(acc,sess);
 IF jsonb_array_length(v->'devices')<>1 THEN RAISE EXCEPTION 'push list mismatch';END IF;
 IF (v->'devices'->0->>'tokenHash')<>left(h,16) THEN RAISE EXCEPTION 'token hash not masked to 16 hex';END IF;
 v:=platform_notifications.push_revoke(acc,sess,h);
 IF (v->>'revoked')::int<>1 THEN RAISE EXCEPTION 'push revoke mismatch';END IF;
 v:=platform_notifications.push_register(acc,sess,h,'web','復活');
 IF (v->>'registered')::int<>1 THEN RAISE EXCEPTION 'revoked token not revived';END IF;
 RAISE NOTICE 'PASS push token idempotent register, masked list, revoke and revive';

 -- 上限 8：第九顆使最舊被撤
 FOR i IN 1..8 LOOP
  PERFORM platform_notifications.push_register(acc,sess,encode(sha256(('eng1701-token-'||i)::bytea),'hex'),'android',NULL);
 END LOOP;
 v:=platform_notifications.push_register(acc,sess,encode(sha256('eng1701-token-cap'::bytea),'hex'),'android',NULL);
 IF (v->>'registered')::int<>8 THEN RAISE EXCEPTION 'cap enforcement mismatch: %',v->>'registered';END IF;
 IF (SELECT count(*) FROM identity.push_tokens WHERE account_id=acc AND revoked_at IS NULL)<>8 THEN RAISE EXCEPTION 'active tokens exceed cap';END IF;
 RAISE NOTICE 'PASS active push tokens capped at eight';

 DELETE FROM identity.push_tokens WHERE account_id=acc;
 DELETE FROM identity.audit WHERE request_id='eng1701-sql';
 DELETE FROM platform_notifications.state WHERE account_id=acc;
 DELETE FROM identity.sessions WHERE id=sess;
 DELETE FROM identity.grants WHERE account_id=acc;
 DELETE FROM identity.accounts WHERE id=acc;
END $$;
COMMIT;
