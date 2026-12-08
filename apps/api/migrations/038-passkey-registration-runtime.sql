-- Atomic registration with narrow runtime privilege; no deployed migration rewritten.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
CREATE FUNCTION identity.complete_passkey_registration(
 p_account uuid,p_session uuid,p_challenge text,p_credential text,p_public_key text,
 p_transports text[],p_counter bigint,p_label text,p_backup_eligible boolean,
 p_backup_state boolean,p_request_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE stored_id bigint;
BEGIN
 IF p_challenge IS NULL OR length(p_challenge) NOT BETWEEN 32 AND 256 OR p_challenge!~'^[A-Za-z0-9_-]+$'
 OR p_credential IS NULL OR length(p_credential) NOT BETWEEN 32 AND 1024 OR p_credential!~'^[A-Za-z0-9_-]+$'
 OR p_public_key IS NULL OR length(p_public_key) NOT BETWEEN 64 AND 4096
 OR p_counter IS NULL OR p_counter NOT BETWEEN 0 AND 4294967295
 OR p_transports IS NULL OR cardinality(p_transports)>16
 OR (p_label IS NOT NULL AND length(p_label) NOT BETWEEN 1 AND 120)
 OR p_backup_eligible IS NULL OR p_backup_state IS NULL OR (p_backup_state AND NOT p_backup_eligible)
 OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid passkey registration input';
 END IF;
 PERFORM 1 FROM identity.accounts a WHERE a.id=p_account AND a.active AND a.validation_only FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM identity.sessions s WHERE s.id=p_session AND s.account_id=p_account
  AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
  AND s.last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM identity.grants g WHERE g.account_id=p_account AND g.role='member' AND g.scope='self'
  AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM identity.passkey_challenges c WHERE c.challenge=p_challenge
  AND c.kind='register' AND c.account_id=p_account AND c.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO identity.passkey_credentials(account_id,credential_id,public_key,transports,sign_count,device_label,backup_eligible,backup_state)
 VALUES(p_account,p_credential,p_public_key,p_transports,p_counter,p_label,p_backup_eligible,p_backup_state)
 ON CONFLICT(credential_id) DO NOTHING RETURNING id INTO stored_id;
 IF stored_id IS NULL THEN RETURN false; END IF;
 DELETE FROM identity.passkey_challenges c WHERE c.challenge=p_challenge AND c.kind='register'
  AND c.account_id=p_account AND c.expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'registration challenge expired during completion'; END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id)
 VALUES('passkey_registered',p_account,p_session,p_request_id);
 RETURN true;
END$$;
REVOKE ALL ON FUNCTION identity.complete_passkey_registration(uuid,uuid,text,text,text,text[],bigint,text,boolean,boolean,text)
 FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION identity.complete_passkey_registration(uuid,uuid,text,text,text,text[],bigint,text,boolean,boolean,text)
 TO pinu_identity_runtime;
COMMIT;
