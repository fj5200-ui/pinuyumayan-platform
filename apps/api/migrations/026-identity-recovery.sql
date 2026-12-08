-- 026-identity-recovery.sql — 帳號復原碼、敏感重新驗證、裝置標記（eng-14-03）
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';

-- 帳號復原碼：一次性、雜湊儲存、用後即焚
CREATE TABLE identity.recovery_codes(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 code_hash text NOT NULL CHECK(code_hash ~ '^[a-f0-9]{64}$'),
 used_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(used_at IS NULL OR used_at>=created_at)
);
CREATE UNIQUE INDEX recovery_codes_unused_per_account ON identity.recovery_codes(account_id,code_hash) WHERE used_at IS NULL;

-- 敏感操作重新驗證：短時效權杖，綁定 session 與用途，一次性消費
CREATE TABLE identity.step_ups(
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 session_id uuid NOT NULL REFERENCES identity.sessions(id),
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 purpose text NOT NULL CHECK(purpose IN ('device-approve','profile-privacy','passkey-manage','recovery-view')),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(expires_at>created_at),
 CHECK(consumed_at IS NULL OR consumed_at>=created_at)
);
CREATE INDEX step_ups_session_active ON identity.step_ups(session_id) WHERE consumed_at IS NULL;

-- 裝置標記：session 命名（裝置核准清單基礎）
ALTER TABLE identity.sessions ADD COLUMN device_label text CHECK(device_label IS NULL OR (length(device_label) BETWEEN 1 AND 40));

-- 審計事件擴充
ALTER TABLE identity.audit DROP CONSTRAINT audit_event_check;
ALTER TABLE identity.audit ADD CONSTRAINT audit_event_check CHECK(event IN (
 'login_success','login_denied','logout','session_revoked',
 'register_started','register_verified','register_denied','register_conflict',
 'otp_issued','otp_resent','otp_verified','otp_locked','mail_delivery_failed',
 'recovery_generated','recovery_replaced','recovery_used','recovery_denied',
 'step_up_issued','step_up_failed','step_up_verified','device_labeled'));

REVOKE ALL ON identity.recovery_codes,identity.step_ups FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON identity.recovery_codes TO pinu_identity_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON identity.step_ups TO pinu_identity_runtime;
GRANT UPDATE(device_label) ON identity.sessions TO pinu_identity_runtime;

COMMIT;
