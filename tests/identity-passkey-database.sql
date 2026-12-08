-- eng-14-03 收尾資料庫驗證（部署後執行）：以 DO block 斷言結構與白名單
DO $$
DECLARE def text;
BEGIN
 IF to_regclass('identity.passkey_credentials') IS NULL THEN RAISE EXCEPTION 'missing identity.passkey_credentials'; END IF;
 IF to_regclass('identity.passkey_challenges') IS NULL THEN RAISE EXCEPTION 'missing identity.passkey_challenges'; END IF;
 IF to_regclass('identity.device_requests') IS NULL THEN RAISE EXCEPTION 'missing identity.device_requests'; END IF;
 SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
  WHERE conrelid='identity.audit'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%event%' LIMIT 1;
 IF def IS NULL THEN RAISE EXCEPTION 'missing audit event constraint'; END IF;
 IF position('passkey_registered' in def)=0 OR position('device_approved' in def)=0 OR position('passkey_removed' in def)=0
  OR position('device_requested' in def)=0 THEN RAISE EXCEPTION 'audit whitelist missing passkey/device events: %',def; END IF;
 IF position('register' in def)>0 AND position('passkey_registered' in def)=0 THEN RAISE EXCEPTION 'constraint rebuild lost prior events'; END IF;
END $$;
