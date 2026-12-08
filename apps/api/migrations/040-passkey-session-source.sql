-- eng-14-03: bind newly issued Passkey sessions to their credential.
-- Forward-only; existing unbound sessions are not attributed to guessed credentials.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
ALTER TABLE identity.passkey_credentials ADD CONSTRAINT passkey_credential_account_key UNIQUE(id,account_id);
ALTER TABLE identity.sessions ADD COLUMN passkey_credential_id bigint;
ALTER TABLE identity.sessions ADD CONSTRAINT passkey_session_source_level
 CHECK(passkey_credential_id IS NULL OR level='passkey');
ALTER TABLE identity.sessions ADD CONSTRAINT passkey_session_source_account
 FOREIGN KEY(passkey_credential_id,account_id) REFERENCES identity.passkey_credentials(id,account_id)
 ON DELETE SET NULL (passkey_credential_id);
CREATE INDEX passkey_session_source_active ON identity.sessions(account_id,passkey_credential_id)
 WHERE level='passkey' AND revoked_at IS NULL;

-- Do not allow new unbound Passkey sessions (legacy rows may remain until expiry/revocation).
CREATE FUNCTION identity.require_passkey_session_source()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.level='passkey' AND NEW.passkey_credential_id IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='passkey session requires credential source';
 END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER passkey_session_source_required BEFORE INSERT ON identity.sessions
 FOR EACH ROW EXECUTE FUNCTION identity.require_passkey_session_source();
REVOKE ALL ON FUNCTION identity.require_passkey_session_source() FROM PUBLIC,status_reader_writer,pinu_identity_runtime;

-- Credential deletion and session revocation share one transaction, including rollback.
-- Legacy unbound Passkey sessions cannot be attributed reliably; conservatively revoke
-- those of the affected account only. Other credentials' bound sessions are unaffected.
CREATE FUNCTION identity.revoke_sessions_for_removed_passkey()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE identity.sessions s SET revoked_at=clock_timestamp()
 WHERE s.account_id=OLD.account_id AND s.level='passkey' AND s.revoked_at IS NULL
  AND (s.passkey_credential_id=OLD.id OR s.passkey_credential_id IS NULL);
 RETURN OLD;
END$$;
CREATE TRIGGER passkey_credential_revoke_sessions BEFORE DELETE ON identity.passkey_credentials
 FOR EACH ROW EXECUTE FUNCTION identity.revoke_sessions_for_removed_passkey();
REVOKE ALL ON FUNCTION identity.revoke_sessions_for_removed_passkey() FROM PUBLIC,status_reader_writer,pinu_identity_runtime;

CREATE OR REPLACE FUNCTION identity.complete_passkey_login(p_account uuid,p_credential bigint,p_prev bigint,p_new bigint,p_challenge text,p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actual_counter bigint; sid uuid; expiry timestamptz;
BEGIN
 IF p_prev IS NULL OR p_new IS NULL OR p_prev NOT BETWEEN 0 AND 4294967295 OR p_new NOT BETWEEN 0 AND 4294967295
 OR NOT ((p_prev=0 AND p_new=0) OR p_new>p_prev) THEN
  RETURN jsonb_build_object('ok',false,'reason','counter-not-advancing');
 END IF;
 IF p_challenge IS NULL OR length(p_challenge) NOT BETWEEN 32 AND 256 OR p_challenge!~'^[A-Za-z0-9_-]+$' OR p_token_hash IS NULL OR p_token_hash!~'^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid passkey completion input';
 END IF;
 -- Match existing account-lock ordering used by account administration.
 PERFORM 1 FROM identity.accounts a WHERE a.id=p_account AND a.active AND a.validation_only FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','account-inactive'); END IF;
 PERFORM 1 FROM identity.passkey_challenges c WHERE c.challenge=p_challenge AND c.kind='login'
  AND c.account_id=p_account AND c.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','challenge-missing-or-expired'); END IF;
 SELECT c.sign_count INTO actual_counter FROM identity.passkey_credentials c
 WHERE c.id=p_credential AND c.account_id=p_account FOR UPDATE;
 IF NOT FOUND OR actual_counter<>p_prev THEN RETURN jsonb_build_object('ok',false,'reason','counter-race'); END IF;
 DELETE FROM identity.passkey_challenges c WHERE c.challenge=p_challenge AND c.account_id=p_account
  AND c.kind='login' AND c.expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','challenge-missing-or-expired'); END IF;
 UPDATE identity.passkey_credentials c SET sign_count=p_new,last_used_at=clock_timestamp()
 WHERE c.id=p_credential AND c.account_id=p_account AND c.sign_count=p_prev;
 IF NOT FOUND THEN RAISE EXCEPTION 'passkey counter changed during completion'; END IF;
 INSERT INTO identity.sessions(account_id,token_hash,level,passkey_credential_id)
 VALUES(p_account,p_token_hash,'passkey',p_credential) RETURNING id,expires_at INTO sid,expiry;
 RETURN jsonb_build_object('ok',true,'sessionId',sid,'expiresAt',expiry);
END$$;
-- Existing function signature/permissions stay unchanged; no runtime INSERT grant on source column.
COMMIT;
