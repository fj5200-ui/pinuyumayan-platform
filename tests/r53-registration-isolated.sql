BEGIN;
SET LOCAL statement_timeout='15s';
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts) OR EXISTS(SELECT 1 FROM identity.pending_registrations) THEN RAISE EXCEPTION 'requires empty disposable fixture'; END IF;
 IF has_table_privilege('pinu_identity_runtime','identity.accounts','INSERT') OR has_table_privilege('pinu_identity_runtime','identity.grants','INSERT') THEN RAISE EXCEPTION 'broad identity insert privilege'; END IF;
 BEGIN INSERT INTO identity.accounts(identifier,display_name,password_hash,validation_only) VALUES('fixture@example.com','Fixture','not-used',false); RAISE EXCEPTION 'generation barrier weakened'; EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS validation-only barrier and no broad insert permission';
END$$;
SET LOCAL ROLE pinu_identity_runtime;
DO $$DECLARE p uuid;a uuid;BEGIN
 INSERT INTO identity.pending_registrations(identifier,display_name,password_hash,otp_hash,otp_expires_at,request_id) VALUES('fixture@example.invalid','Fixture','scrypt-v1$'||repeat('0',32)||'$'||repeat('0',128),repeat('a',64),clock_timestamp()+interval '10 minutes','r53-fixture') RETURNING id INTO p;
 BEGIN PERFORM identity.complete_registration(p,repeat('b',64)); RAISE EXCEPTION 'wrong hash accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS wrong OTP hash denied';
 a:=identity.complete_registration(p,repeat('a',64));
 IF a IS NULL OR NOT EXISTS(SELECT 1 FROM identity.accounts WHERE id=a AND validation_only) OR (SELECT count(*) FROM identity.grants WHERE account_id=a)<>1 OR NOT EXISTS(SELECT 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self') THEN RAISE EXCEPTION 'completion privilege boundary'; END IF;
 RAISE NOTICE 'PASS actual runtime role creates validation-only member/self only';
 BEGIN PERFORM identity.complete_registration(p,repeat('a',64)); RAISE EXCEPTION 'replay accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 RAISE NOTICE 'PASS completed OTP cannot replay';
END$$;
RESET ROLE;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN IF EXISTS(SELECT 1 FROM identity.accounts) OR EXISTS(SELECT 1 FROM identity.pending_registrations) THEN RAISE EXCEPTION 'fixture leak'; END IF; RAISE NOTICE 'PASS rollback leaves zero registration fixtures'; END$$;
ROLLBACK;
