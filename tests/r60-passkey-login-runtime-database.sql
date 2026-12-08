-- Isolated fixture, run as actual API runtime role. No real authenticator or production data.
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
INSERT INTO identity.accounts(id,identifier,display_name,password_hash,active) VALUES
 ('6d200000-0000-4000-8000-000000000001','r60-passkey-active@example.invalid','fixture','scrypt-v1$00$'||repeat('0',128),true),
 ('6d200000-0000-4000-8000-000000000002','r60-passkey-inactive@example.invalid','fixture','scrypt-v1$00$'||repeat('0',128),false);
INSERT INTO identity.passkey_credentials(account_id,credential_id,public_key,sign_count)
 VALUES('6d200000-0000-4000-8000-000000000001',repeat('k',43),repeat('A',88),5),
 ('6d200000-0000-4000-8000-000000000002',repeat('l',43),repeat('A',88),0);
INSERT INTO identity.passkey_challenges(challenge,account_id,kind) VALUES
 (repeat('a',43),'6d200000-0000-4000-8000-000000000001','login'),
 (repeat('b',43),'6d200000-0000-4000-8000-000000000001','login'),
 (repeat('c',43),'6d200000-0000-4000-8000-000000000001','register'),
 (repeat('d',43),'6d200000-0000-4000-8000-000000000002','login');
INSERT INTO identity.passkey_challenges(challenge,account_id,kind,created_at,expires_at)
 VALUES(repeat('e',43),'6d200000-0000-4000-8000-000000000001','login',clock_timestamp()-interval '10 minutes',clock_timestamp()-interval '5 minutes');
SET LOCAL ROLE pinu_identity_runtime;
DO $$
DECLARE a uuid:='6d200000-0000-4000-8000-000000000001';
 b uuid:='6d200000-0000-4000-8000-000000000002'; k bigint; l bigint; v jsonb; failed boolean;
BEGIN
 IF current_user<>'pinu_identity_runtime' THEN RAISE EXCEPTION 'wrong runtime role';END IF;
 SELECT id INTO k FROM identity.passkey_credentials WHERE account_id=a AND credential_id=repeat('k',43);
 SELECT id INTO l FROM identity.passkey_credentials WHERE account_id=b AND credential_id=repeat('l',43);
 IF k IS NULL OR l IS NULL THEN RAISE EXCEPTION 'runtime cannot read credential';END IF;
 IF NOT has_function_privilege(current_user,'identity.complete_passkey_login(uuid,bigint,bigint,bigint,text,text)','EXECUTE')
 OR has_function_privilege('status_reader_writer','identity.complete_passkey_login(uuid,bigint,bigint,bigint,text,text)','EXECUTE')
 OR has_column_privilege(current_user,'identity.passkey_credentials','sign_count','UPDATE')
 OR has_table_privilege(current_user,'identity.passkey_challenges','DELETE')
 OR has_table_privilege(current_user,'identity.passkey_credentials','DELETE') THEN RAISE EXCEPTION 'privilege boundary mismatch';END IF;
 INSERT INTO identity.passkey_challenges(challenge,account_id,kind) VALUES(repeat('f',43),a,'login');
 RAISE NOTICE 'PASS runtime can issue login options and execute only atomic completion';
 v:=identity.complete_passkey_login(a,k,5,5,repeat('a',43),repeat('a',64));
 IF v->>'reason'<>'counter-not-advancing' THEN RAISE EXCEPTION 'counter guard: %',v;END IF;
 v:=identity.complete_passkey_login(a,k,4,6,repeat('a',43),repeat('a',64));
 IF v->>'reason'<>'counter-race' OR NOT EXISTS(SELECT 1 FROM identity.passkey_challenges WHERE challenge=repeat('a',43)) THEN RAISE EXCEPTION 'counter race consumed challenge: %',v;END IF;
 RAISE NOTICE 'PASS counter monotonicity and optimistic conflict preserve challenge';
 v:=identity.complete_passkey_login(b,l,0,0,repeat('d',43),repeat('d',64));
 IF v->>'reason'<>'account-inactive' THEN RAISE EXCEPTION 'inactive account accepted: %',v;END IF;
 v:=identity.complete_passkey_login(a,k,5,6,repeat('e',43),repeat('e',64));
 IF v->>'reason'<>'challenge-missing-or-expired' THEN RAISE EXCEPTION 'expired challenge accepted';END IF;
 v:=identity.complete_passkey_login(a,k,5,6,repeat('c',43),repeat('c',64));
 IF v->>'reason'<>'challenge-missing-or-expired' THEN RAISE EXCEPTION 'register challenge accepted as login';END IF;
 v:=identity.complete_passkey_login(a,l,0,1,repeat('a',43),repeat('c',64));
 IF v->>'reason'<>'counter-race' THEN RAISE EXCEPTION 'cross-account credential accepted';END IF;
 RAISE NOTICE 'PASS inactive account, expired/wrong-kind challenge and cross-account credential denied';
 v:=identity.complete_passkey_login(a,k,5,6,repeat('a',43),repeat('a',64));
 IF v->>'ok'<>'true' OR v->>'sessionId' IS NULL OR (v->>'expiresAt')::timestamptz<=clock_timestamp() THEN RAISE EXCEPTION 'valid completion failed: %',v;END IF;
 IF EXISTS(SELECT 1 FROM identity.passkey_challenges WHERE challenge=repeat('a',43)) OR (SELECT sign_count FROM identity.passkey_credentials WHERE id=k)<>6
 OR (SELECT count(*) FROM identity.sessions WHERE account_id=a AND token_hash=repeat('a',64) AND level='passkey')<>1 THEN RAISE EXCEPTION 'atomic success state wrong';END IF;
 v:=identity.complete_passkey_login(a,k,6,7,repeat('a',43),repeat('b',64));
 IF v->>'reason'<>'challenge-missing-or-expired' THEN RAISE EXCEPTION 'challenge replay accepted';END IF;
 RAISE NOTICE 'PASS session, counter and challenge success with replay rejection';
 failed:=false;
 BEGIN
  PERFORM identity.complete_passkey_login(a,k,6,7,repeat('b',43),repeat('a',64));
 EXCEPTION WHEN unique_violation THEN failed:=true;END;
 IF NOT failed OR NOT EXISTS(SELECT 1 FROM identity.passkey_challenges WHERE challenge=repeat('b',43))
 OR (SELECT sign_count FROM identity.passkey_credentials WHERE id=k)<>6 THEN RAISE EXCEPTION 'session insert failure did not roll back';END IF;
 RAISE NOTICE 'PASS real session uniqueness failure rolls back challenge and counter';
 v:=identity.complete_passkey_login(a,k,6,7,repeat('b',43),repeat('b',64));
 IF v->>'ok'<>'true' OR (SELECT sign_count FROM identity.passkey_credentials WHERE id=k)<>7
 OR (SELECT count(*) FROM identity.sessions WHERE account_id=a AND level='passkey')<>2 THEN RAISE EXCEPTION 'retry failed: %',v;END IF;
 RAISE NOTICE 'PASS retry after rollback succeeds once';
END$$;
RESET ROLE;
ROLLBACK;
