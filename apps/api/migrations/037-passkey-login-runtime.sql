-- Forward-only migration; isolated candidate. No production DB application in MAIN review.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
-- Only the trusted identity runtime may read login options and issue bounded challenge records.
-- Registration/revocation mutations remain closed pending their separate transaction review.
GRANT SELECT(account_id,challenge,kind,created_at,expires_at),
      INSERT(challenge,account_id,kind) ON identity.passkey_challenges TO pinu_identity_runtime;
GRANT SELECT(id,account_id,credential_id,public_key,sign_count,transports,device_label,created_at,last_used_at)
 ON identity.passkey_credentials TO pinu_identity_runtime;
CREATE FUNCTION identity.complete_passkey_login(p_account uuid,p_credential bigint,p_prev bigint,p_new bigint,p_challenge text,p_token_hash text)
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
 INSERT INTO identity.sessions(account_id,token_hash,level)
 VALUES(p_account,p_token_hash,'passkey') RETURNING id,expires_at INTO sid,expiry;
 RETURN jsonb_build_object('ok',true,'sessionId',sid,'expiresAt',expiry);
END$$;
REVOKE ALL ON FUNCTION identity.complete_passkey_login(uuid,bigint,bigint,bigint,text,text)
 FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_passkey_login(uuid,bigint,bigint,bigint,text,text) TO pinu_identity_runtime;
COMMIT;
