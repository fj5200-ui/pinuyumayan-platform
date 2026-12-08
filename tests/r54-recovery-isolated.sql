BEGIN;
SET LOCAL statement_timeout='15s';
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts) THEN RAISE EXCEPTION 'requires empty fixture'; END IF;
 IF has_table_privilege('pinu_identity_runtime','identity.accounts','INSERT') OR has_table_privilege('pinu_identity_runtime','identity.grants','INSERT') THEN RAISE EXCEPTION 'broad identity insert privilege'; END IF;
END$$;
SET LOCAL ROLE pinu_identity_runtime;
DO $$DECLARE p uuid; a uuid; sid uuid; token text; n integer; cid bigint;BEGIN
 INSERT INTO identity.pending_registrations(identifier,display_name,password_hash,otp_hash,otp_expires_at,request_id)
 VALUES('r54-recovery@example.invalid','Recovery Fixture','scrypt-v1$'||repeat('0',32)||'$'||repeat('0',128),repeat('a',64),clock_timestamp()+interval '10 minutes','r54-fixture') RETURNING id INTO p;
 a:=identity.complete_registration(p,repeat('a',64));
 INSERT INTO identity.sessions(account_id,token_hash,level) VALUES(a,repeat('b',64),'password') RETURNING id INTO sid;
 PERFORM id FROM identity.accounts WHERE id=a AND active AND validation_only FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'account lock failed'; END IF;
 PERFORM id FROM identity.sessions WHERE id=sid AND account_id=a AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'session lock failed'; END IF;
 RAISE NOTICE 'PASS runtime account and session transaction locks';
 INSERT INTO identity.step_ups(token_hash,session_id,account_id,purpose,expires_at) VALUES(repeat('c',64),sid,a,'recovery-view',clock_timestamp()+interval '5 minutes');
 UPDATE identity.step_ups SET consumed_at=clock_timestamp() WHERE token_hash=repeat('c',64) AND account_id=a AND session_id=sid AND purpose='profile-privacy' AND consumed_at IS NULL RETURNING token_hash INTO token;
 IF FOUND THEN RAISE EXCEPTION 'wrong purpose accepted'; END IF;
 UPDATE identity.step_ups SET consumed_at=clock_timestamp() WHERE token_hash=repeat('c',64) AND account_id=a AND session_id=sid AND purpose='recovery-view' AND consumed_at IS NULL AND expires_at>clock_timestamp() RETURNING token_hash INTO token;
 IF token IS DISTINCT FROM repeat('c',64) THEN RAISE EXCEPTION 'step-up failed'; END IF;
 UPDATE identity.step_ups SET consumed_at=clock_timestamp() WHERE token_hash=repeat('c',64) AND consumed_at IS NULL RETURNING token_hash INTO token;
 IF FOUND THEN RAISE EXCEPTION 'step-up replay'; END IF;
 RAISE NOTICE 'PASS purpose binding, token primary key and single-use step-up';
 INSERT INTO identity.recovery_codes(account_id,code_hash) VALUES(a,repeat('d',64)) RETURNING id INTO cid;
 UPDATE identity.recovery_codes SET used_at=clock_timestamp() WHERE account_id=a AND code_hash=repeat('d',64) AND used_at IS NULL RETURNING id INTO cid;
 IF NOT FOUND THEN RAISE EXCEPTION 'recovery consumption failed'; END IF;
 UPDATE identity.recovery_codes SET used_at=clock_timestamp() WHERE account_id=a AND code_hash=repeat('d',64) AND used_at IS NULL RETURNING id INTO cid;
 IF FOUND THEN RAISE EXCEPTION 'recovery replay'; END IF;
 RAISE NOTICE 'PASS recovery code consumes once';
 INSERT INTO identity.recovery_codes(account_id,code_hash) SELECT a,lpad(to_hex(i),64,'0') FROM generate_series(1,10) i;
 UPDATE identity.recovery_codes SET used_at=clock_timestamp() WHERE account_id=a AND used_at IS NULL;
 INSERT INTO identity.recovery_codes(account_id,code_hash) SELECT a,lpad(to_hex(i),64,'0') FROM generate_series(11,20) i;
 SELECT count(*) INTO n FROM identity.recovery_codes WHERE account_id=a AND used_at IS NULL;
 IF n<>10 THEN RAISE EXCEPTION 'replacement count mismatch'; END IF;
 UPDATE identity.sessions SET device_label='Fixture device' WHERE id=sid AND account_id=a;
 IF NOT EXISTS(SELECT 1 FROM identity.sessions WHERE id=sid AND device_label='Fixture device') THEN RAISE EXCEPTION 'label mismatch'; END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('recovery_generated',a,sid,'r54-fixture');
 RAISE NOTICE 'PASS replacement count, device label and audit event';
END$$;
RESET ROLE;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts) OR EXISTS(SELECT 1 FROM identity.recovery_codes) OR EXISTS(SELECT 1 FROM identity.step_ups) THEN RAISE EXCEPTION 'fixture leak'; END IF;
 RAISE NOTICE 'PASS fixture rollback';
END$$;
ROLLBACK;
