-- 027-identity-passkey-devices.sql — Passkey 憑證、待審挑戰與裝置核准流程（eng-14-03 收尾）
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';

-- WebAuthn 公開金鑰憑證：credential_id 為 base64url、public_key 為 SPKI/COSE 的 base64 暫存
CREATE TABLE identity.passkey_credentials(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 credential_id text NOT NULL UNIQUE CHECK(length(credential_id) BETWEEN 32 AND 1024),
 public_key text NOT NULL CHECK(length(public_key) BETWEEN 64 AND 4096),
 transports text[] NOT NULL DEFAULT '{}',
 sign_count bigint NOT NULL DEFAULT 0 CHECK(sign_count>=0),
 device_label text CHECK(device_label IS NULL OR length(device_label) BETWEEN 1 AND 120),
 backup_eligible boolean NOT NULL DEFAULT false,
 backup_state boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_used_at timestamptz,
 CHECK(last_used_at IS NULL OR last_used_at>=created_at)
);
CREATE INDEX passkey_credentials_account ON identity.passkey_credentials(account_id);

-- 註冊/登入挑戰：一次性、短時效、綁定帳號
CREATE TABLE identity.passkey_challenges(
 challenge text PRIMARY KEY CHECK(length(challenge) BETWEEN 32 AND 256),
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 kind text NOT NULL CHECK(kind IN ('register','login')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',
 CHECK(expires_at>created_at)
);
CREATE INDEX passkey_challenges_account_window ON identity.passkey_challenges(account_id,created_at);

-- 裝置核准請求：pending → approved/denied/revoked，決策須留 decided_by
CREATE TABLE identity.device_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 device_hash text NOT NULL CHECK(device_hash ~ '^[a-f0-9]{64}$'),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied','revoked')),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decided_at timestamptz,
 decided_by uuid REFERENCES identity.accounts(id),
 CHECK(decided_at IS NULL OR decided_at>=requested_at),
 CHECK(status IN ('pending','denied') OR decided_at IS NOT NULL)
);
CREATE UNIQUE INDEX device_requests_one_pending_per_account_device
 ON identity.device_requests(account_id,device_hash) WHERE status='pending';

-- 審計事件白名單動態擴充：保留現行值，加入 passkey/device 事件
DO $$
DECLARE cons record; base text; evs text[]; addl text[] :=
 ARRAY['passkey_registered','passkey_login_success','passkey_login_denied','passkey_removed',
       'device_requested','device_approved','device_denied','device_revoked'];
BEGIN
 SELECT conname, pg_get_constraintdef(oid) AS def INTO cons
  FROM pg_constraint
  WHERE conrelid='identity.audit'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%event%'
  LIMIT 1;
 IF cons.conname IS NULL THEN RAISE EXCEPTION 'identity.audit event constraint not found'; END IF;
 base := COALESCE(substring(cons.def from 'IN \((.*)\)'), substring(cons.def from 'ARRAY\[(.*)\]'));
 IF base IS NULL THEN RAISE EXCEPTION 'unexpected constraint shape: %', cons.def; END IF;
 evs := ARRAY(SELECT btrim(split_part(btrim(v), '::', 1), chr(39)) FROM unnest(string_to_array(base, ',')) v WHERE length(btrim(v))>0);
 evs := (SELECT array_agg(DISTINCT v) FROM unnest(evs || addl) AS v);
 EXECUTE format('ALTER TABLE identity.audit DROP CONSTRAINT %I', cons.conname);
 EXECUTE format('ALTER TABLE identity.audit ADD CHECK(event IN (%s))',
   (SELECT string_agg(quote_literal(v), ',') FROM unnest(evs) v));
END $$;

COMMIT;
