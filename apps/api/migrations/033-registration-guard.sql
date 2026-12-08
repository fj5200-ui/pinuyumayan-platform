-- R58: restore validation-only boundary and narrow registration finalization.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
ALTER TABLE identity.accounts DROP CONSTRAINT accounts_validation_only_check;
ALTER TABLE identity.accounts ADD CONSTRAINT accounts_validation_only_check CHECK(validation_only);
CREATE FUNCTION identity.complete_registration(p_id uuid,p_hash text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p identity.pending_registrations%ROWTYPE; a uuid;
BEGIN
 SELECT * INTO p FROM identity.pending_registrations
 WHERE id=p_id AND completed_at IS NULL AND revoked_at IS NULL
 AND otp_expires_at>clock_timestamp() AND otp_attempts<5
 AND otp_hash=p_hash FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='registration unavailable'; END IF;
 INSERT INTO identity.accounts(identifier,display_name,password_hash,validation_only)
 VALUES(p.identifier,p.display_name,p.password_hash,true) RETURNING id INTO a;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(a,'member','self');
 UPDATE identity.pending_registrations SET completed_at=clock_timestamp(),completed_account=a WHERE id=p.id;
 RETURN a;
END$$;
REVOKE ALL ON FUNCTION identity.complete_registration(uuid,text) FROM PUBLIC,status_reader_writer;
GRANT EXECUTE ON FUNCTION identity.complete_registration(uuid,text) TO pinu_identity_runtime;
COMMIT;
