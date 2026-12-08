-- Disposable migrated database only. Verify registration completion with actual Runtime Role.
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
INSERT INTO identity.accounts(id,identifier,display_name,password_hash,active) VALUES
 ('6d210000-0000-4000-8000-000000000001','r61-registration-a@example.invalid','fixture','scrypt-v1$00$'||repeat('0',128),true),
 ('6d210000-0000-4000-8000-000000000002','r61-registration-b@example.invalid','fixture','scrypt-v1$00$'||repeat('0',128),true);
INSERT INTO identity.grants(account_id,role,scope) VALUES
 ('6d210000-0000-4000-8000-000000000001','member','self'),
 ('6d210000-0000-4000-8000-000000000002','member','self');
INSERT INTO identity.sessions(id,account_id,token_hash,level,revoked_at) VALUES
 ('6d210000-0000-4000-8000-000000000011','6d210000-0000-4000-8000-000000000001',repeat('a',64),'password',NULL),
 ('6d210000-0000-4000-8000-000000000012','6d210000-0000-4000-8000-000000000001',repeat('b',64),'password',clock_timestamp()),
 ('6d210000-0000-4000-8000-000000000013','6d210000-0000-4000-8000-000000000002',repeat('c',64),'password',NULL);
INSERT INTO identity.passkey_challenges(challenge,account_id,kind) VALUES
 (repeat('a',43),'6d210000-0000-4000-8000-000000000001','register'),
 (repeat('b',43),'6d210000-0000-4000-8000-000000000001','register'),
 (repeat('c',43),'6d210000-0000-4000-8000-000000000001','login'),
 (repeat('d',43),'6d210000-0000-4000-8000-000000000002','register');
INSERT INTO identity.passkey_challenges(challenge,account_id,kind,created_at,expires_at)
 VALUES(repeat('e',43),'6d210000-0000-4000-8000-000000000001','register',clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '5 minutes');
SET LOCAL ROLE pinu_identity_runtime;
DO $$
DECLARE a uuid:='6d210000-0000-4000-8000-000000000001';
 s uuid:='6d210000-0000-4000-8000-000000000011';
 revoked uuid:='6d210000-0000-4000-8000-000000000012';
 foreign_session uuid:='6d210000-0000-4000-8000-000000000013'; completed boolean;
BEGIN
 IF NOT has_function_privilege(current_user,'identity.complete_passkey_registration(uuid,uuid,text,text,text,text[],bigint,text,boolean,boolean,text)','EXECUTE')
 OR has_function_privilege('status_reader_writer','identity.complete_passkey_registration(uuid,uuid,text,text,text,text[],bigint,text,boolean,boolean,text)','EXECUTE')
 OR has_table_privilege(current_user,'identity.passkey_credentials','INSERT')
 OR has_table_privilege(current_user,'identity.passkey_challenges','DELETE') THEN RAISE EXCEPTION 'registration privilege boundary wrong';END IF;
 RAISE NOTICE 'PASS only narrow registration function is granted';
 IF identity.complete_passkey_registration(a,revoked,repeat('a',43),repeat('k',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-revoked')
 OR identity.complete_passkey_registration(a,foreign_session,repeat('a',43),repeat('k',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-foreign')
 OR identity.complete_passkey_registration(a,s,repeat('c',43),repeat('k',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-kind')
 OR identity.complete_passkey_registration(a,s,repeat('d',43),repeat('k',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-account')
 OR identity.complete_passkey_registration(a,s,repeat('e',43),repeat('k',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-expired')
 THEN RAISE EXCEPTION 'invalid registration accepted'; END IF;
 IF NOT EXISTS(SELECT 1 FROM identity.passkey_challenges WHERE challenge=repeat('a',43)) THEN RAISE EXCEPTION 'invalid registration consumed challenge';END IF;
 RAISE NOTICE 'PASS revoked/foreign session and wrong-kind/foreign/expired challenge denied';
 completed:=identity.complete_passkey_registration(a,s,repeat('a',43),repeat('k',43),repeat('A',88),ARRAY['internal'],0,'fixture',false,false,'r61-success');
 IF NOT completed OR EXISTS(SELECT 1 FROM identity.passkey_challenges WHERE challenge=repeat('a',43))
 OR (SELECT count(*) FROM identity.passkey_credentials WHERE account_id=a AND credential_id=repeat('k',43))<>1 THEN RAISE EXCEPTION 'registration completion wrong';END IF;
 RAISE NOTICE 'PASS valid registration consumes challenge exactly once';
 IF identity.complete_passkey_registration(a,s,repeat('a',43),repeat('l',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-replay')
 OR identity.complete_passkey_registration(a,s,repeat('b',43),repeat('k',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-duplicate')
 OR NOT EXISTS(SELECT 1 FROM identity.passkey_challenges WHERE challenge=repeat('b',43)) THEN RAISE EXCEPTION 'replay or duplicate handling wrong'; END IF;
 RAISE NOTICE 'PASS replay/duplicate rejected without losing fresh challenge';
 IF NOT identity.complete_passkey_registration(a,s,repeat('b',43),repeat('l',43),repeat('A',88),ARRAY[]::text[],0,NULL,false,false,'r61-retry') THEN RAISE EXCEPTION 'fresh credential retry denied';END IF;
 RAISE NOTICE 'PASS valid retry after duplicate';
END$$;
RESET ROLE;
DO $$
BEGIN
 IF (SELECT count(*) FROM identity.audit WHERE event='passkey_registered' AND request_id IN ('r61-success','r61-retry'))<>2 THEN RAISE EXCEPTION 'audit count wrong';END IF;
 IF EXISTS(SELECT 1 FROM identity.audit WHERE request_id IN ('r61-revoked','r61-foreign','r61-kind','r61-account','r61-expired','r61-replay','r61-duplicate')) THEN RAISE EXCEPTION 'denied operation recorded successful audit';END IF;
 RAISE NOTICE 'PASS atomic audit on successful completion only';
END$$;
ROLLBACK;
