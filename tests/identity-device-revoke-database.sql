-- eng-14-03 裝置決策資料庫驗證（R62 函式家族）：identity.decide_member_device 的
-- 兩段式步進驗證、UUID/憑證分流、核准/撤銷狀態機、跨帳號拒絕、單次稽核、非法輸入。
-- 檔末整體回滾，非破壞。
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE acc uuid;acc2 uuid;sess uuid;sess2 uuid;req uuid;cred text;step text;v jsonb;n int;denied boolean;st text;
BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts WHERE identifier LIKE 'eng-devdec-%')
  OR EXISTS(SELECT 1 FROM identity.audit WHERE request_id LIKE 'eng-devdec-%')
  OR EXISTS(SELECT 1 FROM identity.device_requests WHERE label LIKE 'eng-devdec%')
  THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 IF to_regprocedure('identity.decide_member_device(uuid,uuid,text,text,text,text)') IS NULL
  OR to_regprocedure('identity.device_actor_valid(uuid,uuid)') IS NULL
  THEN RAISE EXCEPTION 'migration 039 functions missing';END IF;
 RAISE NOTICE 'PASS migration 039 functions present';

 INSERT INTO identity.accounts(identifier,display_name,password_hash)
  VALUES('eng-devdec-owner@example.invalid','裝置決策擁有者','scrypt-v1$0123456789abcdef0123456789abcdef$'||repeat('0',128)) RETURNING id INTO acc;
 INSERT INTO identity.accounts(identifier,display_name,password_hash)
  VALUES('eng-devdec-other@example.invalid','裝置決策他人','scrypt-v1$0123456789abcdef0123456789abcdef$'||repeat('0',128)) RETURNING id INTO acc2;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(acc,'member','self');
 INSERT INTO identity.grants(account_id,role,scope) VALUES(acc2,'member','self');
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(acc,repeat('f',64),'totp') RETURNING id INTO sess;
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(acc2,repeat('e',64),'totp') RETURNING id INTO sess2;
 INSERT INTO identity.device_requests(account_id,device_hash,label) VALUES(acc,repeat('a',64),'eng-devdec-request') RETURNING id INTO req;
 cred=repeat('c',43);
 INSERT INTO identity.passkey_credentials(account_id,credential_id,public_key,transports,sign_count,device_label)
  VALUES(acc,cred,repeat('A',128),'{}',3,'eng-devdec-passkey');
 INSERT INTO identity.passkey_credentials(account_id,credential_id,public_key,transports,sign_count,device_label)
  VALUES(acc2,repeat('d',43),repeat('B',128),'{}',1,'eng-devdec-other');
 step=repeat('f',64);
 -- Cross-account target must be rejected, left untouched, and not consume step-up.
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at)
  VALUES(repeat('7',64),sess2,acc2,'device-approve',clock_timestamp()+interval '10 minutes');
 v:=identity.decide_member_device(acc2,sess2,cred,repeat('7',64),'revoked','eng-devdec-cross');
 IF v->>'ok'<>'false' OR v->>'reason'<>'device-not-found' THEN RAISE EXCEPTION 'cross-account credential accepted: %',v;END IF;
 IF NOT EXISTS(SELECT 1 FROM identity.passkey_credentials WHERE account_id=acc AND credential_id=cred) THEN RAISE EXCEPTION 'cross-account credential removed';END IF;
 IF EXISTS(SELECT 1 FROM identity.step_ups WHERE token_hash=repeat('7',64) AND consumed_at IS NOT NULL) THEN RAISE EXCEPTION 'denied cross-account action consumed step-up';END IF;
 IF EXISTS(SELECT 1 FROM identity.audit WHERE request_id='eng-devdec-cross') THEN RAISE EXCEPTION 'denied cross-account action wrote success audit';END IF;
 RAISE NOTICE 'PASS cross-account credential denied without mutation or success audit';


 -- 1) 核准 pending 裝置請求（先備妥未消費的步進驗證權杖）
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at)
  VALUES(step,sess,acc,'device-approve',clock_timestamp()+interval '10 minutes');
 v:=identity.decide_member_device(acc,sess,req::text,step,'approved','eng-devdec-sql');
 IF v->>'ok'<>'true' OR v->>'deviceId'<>req::text OR v->>'status'<>'approved' THEN RAISE EXCEPTION 'approve failed: %',v;END IF;
 RAISE NOTICE 'PASS approve pending device request';
 -- 步進驗證已消費：同 token 重複使用 → step-up-required
 v:=identity.decide_member_device(acc,sess,req::text,step,'revoked','eng-devdec-sql');
 IF v->>'ok'<>'false' OR v->>'reason'<>'step-up-required' THEN RAISE EXCEPTION 'step-up replay accepted: %',v;END IF;
 RAISE NOTICE 'PASS consumed step-up rejected';

 -- 2) 撤銷已核准請求（新步進驗證）
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at)
  VALUES(repeat('1',64),sess,acc,'device-approve',clock_timestamp()+interval '10 minutes');
 v:=identity.decide_member_device(acc,sess,req::text,repeat('1',64),'revoked','eng-devdec-sql');
 IF v->>'ok'<>'true' OR v->>'status'<>'revoked' THEN RAISE EXCEPTION 'revoke request failed: %',v;END IF;
 SELECT status INTO st FROM identity.device_requests WHERE id=req;
 IF st<>'revoked' THEN RAISE EXCEPTION 'request status not revoked';END IF;
 RAISE NOTICE 'PASS revoke device request transitions status';

 -- 3) 撤銷 Passkey 憑證（新步進驗證）
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at)
  VALUES(repeat('2',64),sess,acc,'device-approve',clock_timestamp()+interval '10 minutes');
 v:=identity.decide_member_device(acc,sess,cred,repeat('2',64),'revoked','eng-devdec-sql');
 IF v->>'ok'<>'true' OR v->>'deviceId'<>cred THEN RAISE EXCEPTION 'credential revoke failed: %',v;END IF;
 SELECT count(*) INTO n FROM identity.passkey_credentials WHERE credential_id=cred;
 IF n<>0 THEN RAISE EXCEPTION 'credential still present';END IF;
 RAISE NOTICE 'PASS passkey credential revoked via function';

 -- 4) 稽核次數：device_approved=1、device_revoked=1、passkey_removed=1（皆 request_id 帶標）
 SELECT count(*) INTO n FROM identity.audit WHERE request_id='eng-devdec-sql' AND event='device_approved';
 IF n<>1 THEN RAISE EXCEPTION 'device_approved audit %',n;END IF;
 SELECT count(*) INTO n FROM identity.audit WHERE request_id='eng-devdec-sql' AND event='device_revoked';
 IF n<>1 THEN RAISE EXCEPTION 'device_revoked audit %',n;END IF;
 SELECT count(*) INTO n FROM identity.audit WHERE request_id='eng-devdec-sql' AND event='passkey_removed';
 IF n<>1 THEN RAISE EXCEPTION 'passkey_removed audit %',n;END IF;
 RAISE NOTICE 'PASS single audit per decision event';

 -- 5) 不存在裝置：新步進驗證下 device-not-found 且不稽核
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at)
  VALUES(repeat('3',64),sess,acc,'device-approve',clock_timestamp()+interval '10 minutes');
 v:=identity.decide_member_device(acc,sess,repeat('9',43),repeat('3',64),'revoked','eng-devdec-sql');
 IF v->>'ok'<>'false' OR v->>'reason'<>'device-not-found' THEN RAISE EXCEPTION 'missing device must be not-found: %',v;END IF;
 RAISE NOTICE 'PASS missing device not-found';

 -- 6) 跨帳號：acc2 的 session 對 acc 的憑證 → 函式以 (account,credential) 查找，不得命中
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at)
  VALUES(repeat('4',64),sess2,acc2,'device-approve',clock_timestamp()+interval '10 minutes');
 v:=identity.decide_member_device(acc2,sess2,repeat('d',43),repeat('4',64),'revoked','eng-devdec-sql');
 IF v->>'ok'<>'true' THEN RAISE EXCEPTION 'own-credential revoke should succeed: %',v;END IF;
 SELECT count(*) INTO n FROM identity.audit WHERE request_id='eng-devdec-sql' AND account_id=acc;
 IF n<>3 THEN RAISE EXCEPTION 'cross-account audit pollution: %',n;END IF;
 RAISE NOTICE 'PASS cross-account isolation (own account only)';

 -- 7) actor 驗證：無 session 對應 → actor-denied
 v:=identity.decide_member_device(acc,'11111111-1111-1111-1111-111111111111',cred,repeat('5',64),'revoked','eng-devdec-sql');
 IF v->>'ok'<>'false' OR v->>'reason'<>'actor-denied' THEN RAISE EXCEPTION 'invalid actor accepted: %',v;END IF;
 RAISE NOTICE 'PASS invalid actor denied';

 -- 8) 非法輸入：step_hash 非 64hex、action 枚舉外 → 22023
 denied:=false;
 BEGIN
  PERFORM identity.decide_member_device(acc,sess,req::text,'not-hex','approved','eng-devdec-sql');
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'bad step hash accepted';END IF;
 denied:=false;
 BEGIN
  PERFORM identity.decide_member_device(acc,sess,req::text,repeat('6',64),'deleted','eng-devdec-sql');
 EXCEPTION WHEN invalid_parameter_value THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'bad action accepted';END IF;
 RAISE NOTICE 'PASS invalid step hash and action rejected';
END $$;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts WHERE identifier LIKE 'eng-devdec-%')
  OR EXISTS(SELECT 1 FROM identity.audit WHERE request_id LIKE 'eng-devdec-%')
  OR EXISTS(SELECT 1 FROM identity.device_requests WHERE label LIKE 'eng-devdec%')
  THEN RAISE EXCEPTION 'fixture leaked';END IF;
 RAISE NOTICE 'PASS rollback removes all eng-devdec fixtures';
END$$;
ROLLBACK;
