-- 025-identity-registration.sql — 正式會員註冊與 Email OTP（eng-14-02）
-- 保留既有隔離語義：validation 帳號必須 .invalid 網域；正式帳號（validation_only=false）
-- 必須使用真實網域。真實網域帳號在本世代以 validation_only=true 建立，登入可用，
-- 正式權限提升留待正式切換輪次（eng-27-03）。
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';

ALTER TABLE identity.accounts DROP CONSTRAINT accounts_identifier_check;
ALTER TABLE identity.accounts ADD CONSTRAINT accounts_identifier_check CHECK(
 identifier=lower(identifier)
 AND identifier ~ '^[a-z0-9][a-z0-9._+-]*@[a-z0-9.-]+\.[a-z]{2,}$'
);
ALTER TABLE identity.accounts DROP CONSTRAINT accounts_validation_only_check;
ALTER TABLE identity.accounts ADD CONSTRAINT accounts_validation_only_check CHECK(
 validation_only=true OR identifier NOT LIKE '%.invalid'
);

CREATE TABLE identity.pending_registrations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 identifier text UNIQUE NOT NULL CHECK(identifier=lower(identifier) AND identifier ~ '^[a-z0-9][a-z0-9._+-]*@[a-z0-9.-]+\.[a-z]{2,}$'),
 display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80),
 password_hash text NOT NULL CHECK(password_hash LIKE 'scrypt-v1$%'),
 otp_hash text NOT NULL CHECK(otp_hash ~ '^[a-f0-9]{64}$'),
 otp_expires_at timestamptz NOT NULL,
 otp_attempts integer NOT NULL DEFAULT 0 CHECK(otp_attempts>=0),
 resend_count integer NOT NULL DEFAULT 0 CHECK(resend_count>=0),
 last_resend_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 request_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz,
 completed_account uuid REFERENCES identity.accounts(id),
 revoked_at timestamptz,
 CHECK(completed_at IS NULL OR completed_account IS NOT NULL),
 CHECK(completed_at IS NULL OR completed_at>=created_at)
);
CREATE INDEX pending_registrations_pending ON identity.pending_registrations(identifier) WHERE completed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE identity.mail_deliveries(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 purpose text NOT NULL CHECK(purpose IN ('register-otp','register-welcome','recovery-otp','sensitive-verify')),
 recipient_hash text NOT NULL CHECK(recipient_hash ~ '^[a-f0-9]{64}$'),
 recipient_domain text NOT NULL CHECK(recipient_domain ~ '^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'),
 provider text NOT NULL CHECK(provider IN ('graph','brevo','mailjet','resend','log')),
 status text NOT NULL CHECK(status IN ('accepted','rejected','failed','skipped')),
 message_id text,
 error_code text,
 request_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX mail_deliveries_recent ON identity.mail_deliveries(created_at DESC);

ALTER TABLE identity.audit DROP CONSTRAINT audit_event_check;
ALTER TABLE identity.audit ADD CONSTRAINT audit_event_check CHECK(event IN (
 'login_success','login_denied','logout','session_revoked',
 'register_started','register_verified','register_denied','register_conflict',
 'otp_issued','otp_resent','otp_verified','otp_locked','mail_delivery_failed'));

REVOKE ALL ON identity.pending_registrations,identity.mail_deliveries FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON identity.pending_registrations TO pinu_identity_runtime;
GRANT SELECT,INSERT ON identity.mail_deliveries TO pinu_identity_runtime;

COMMIT;
