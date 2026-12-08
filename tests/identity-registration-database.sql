BEGIN;
SET LOCAL statement_timeout='12s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE acc uuid;pending uuid;denied boolean;dup uuid;
BEGIN
 IF EXISTS(SELECT 1 FROM identity.accounts WHERE identifier='r02-register@example.com') OR EXISTS(SELECT 1 FROM identity.pending_registrations) THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 INSERT INTO identity.pending_registrations(identifier,display_name,password_hash,otp_hash,otp_expires_at,request_id)
  VALUES('r02-register@example.com','註冊驗證','scrypt-v1$0123456789abcdef0123456789abcdef$'||repeat('0',128),encode(sha256('register-otp|r02-register@example.com|123456'::bytea),'hex'),clock_timestamp()+interval '10 minutes','r02-sql-test')
  RETURNING id INTO pending;
 RAISE NOTICE 'PASS pending registration accepts real-email identifier and scrypt password shape';
 denied:=false;
 BEGIN
  INSERT INTO identity.pending_registrations(identifier,display_name,password_hash,otp_hash,otp_expires_at,request_id)
   VALUES('r02-register@example.com','重複','scrypt-v1$00$'||repeat('0',128),encode(sha256('x'::bytea),'hex'),clock_timestamp()+interval '10 minutes','r02-sql-test');
 EXCEPTION WHEN unique_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'duplicate pending identifier accepted';END IF;
 RAISE NOTICE 'PASS pending registration identifier uniqueness';
 denied:=false;
 BEGIN
  INSERT INTO identity.pending_registrations(identifier,display_name,password_hash,otp_hash,otp_expires_at,request_id)
   VALUES('R02-UPPER@example.com','大寫','scrypt-v1$00$'||repeat('0',128),encode(sha256('x'::bytea),'hex'),clock_timestamp()+interval '10 minutes','r02-sql-test');
 EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'uppercase identifier accepted';END IF;
 RAISE NOTICE 'PASS lowercase identifier enforcement on pending registrations';
 UPDATE identity.pending_registrations SET otp_attempts=5 WHERE id=pending;
 INSERT INTO identity.accounts(identifier,display_name,password_hash) VALUES('r02-register@example.com','註冊驗證','scrypt-v1$0123456789abcdef0123456789abcdef$'||repeat('0',128)) RETURNING id INTO acc;
 UPDATE identity.pending_registrations SET completed_at=clock_timestamp(),completed_account=acc WHERE id=pending;
 INSERT INTO identity.grants(account_id,role,scope) VALUES(acc,'member','self');
 IF (SELECT count(*) FROM identity.grants WHERE account_id=acc AND role='member' AND scope='self')<>1 THEN RAISE EXCEPTION 'member grant missing';END IF;
 IF (SELECT validation_only FROM identity.accounts WHERE id=acc) IS NOT TRUE THEN RAISE EXCEPTION 'account must start validation-only';END IF;
 RAISE NOTICE 'PASS completed registration account starts validation-only with member/self grant';
 denied:=false;
 BEGIN
  INSERT INTO identity.accounts(identifier,display_name,password_hash,validation_only)
   VALUES('r02-fake.invalid-real@example.invalid','無效組合','scrypt-v1$00$'||repeat('0',128),false);
 EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'validation_only=false accepted with .invalid domain';END IF;
 RAISE NOTICE 'PASS production accounts cannot use .invalid domains';
 denied:=false;
 BEGIN
  INSERT INTO identity.accounts(identifier,display_name,password_hash,validation_only)
   VALUES('r02-real@example.com','正式帳號','scrypt-v1$00$'||repeat('0',128),false);
  denied:=true;
 EXCEPTION WHEN check_violation THEN denied:=false;END;
 IF NOT denied THEN RAISE EXCEPTION 'real-domain production account rejected';END IF;
 DELETE FROM identity.accounts WHERE identifier='r02-real@example.com';
 RAISE NOTICE 'PASS real-domain production account structurally allowed (cutover-ready)';
 INSERT INTO identity.mail_deliveries(purpose,recipient_hash,recipient_domain,provider,status,request_id)
  VALUES('register-otp',encode(sha256('pinu-mail-recipient-v1|r02-register@example.com'::bytea),'hex'),'example.com','log','accepted','r02-sql-test');
 IF EXISTS(SELECT 1 FROM identity.mail_deliveries WHERE recipient_hash !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'raw recipient stored';END IF;
 IF (SELECT count(*) FROM identity.mail_deliveries WHERE purpose='register-otp' AND status='accepted')<>1 THEN RAISE EXCEPTION 'delivery receipt missing';END IF;
 RAISE NOTICE 'PASS mail delivery receipt stores hash+domain only';
 denied:=false;
 BEGIN
  INSERT INTO identity.audit(event,request_id) VALUES('register_started','r02-sql-test');
  INSERT INTO identity.audit(event,request_id) VALUES('register_verified','r02-sql-test');
  INSERT INTO identity.audit(event,request_id) VALUES('otp_locked','r02-sql-test');
  INSERT INTO identity.audit(event,request_id) VALUES('mail_delivery_failed','r02-sql-test');
 EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF denied THEN RAISE EXCEPTION 'registration audit events rejected';END IF;
 RAISE NOTICE 'PASS registration audit events accepted';
 DELETE FROM identity.audit WHERE request_id='r02-sql-test';
 DELETE FROM identity.mail_deliveries WHERE request_id='r02-sql-test';
 DELETE FROM identity.grants WHERE account_id=acc;
 DELETE FROM identity.pending_registrations WHERE id=pending;
 DELETE FROM identity.accounts WHERE id=acc;
END $$;
COMMIT;
