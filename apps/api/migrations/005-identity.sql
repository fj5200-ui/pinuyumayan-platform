\getenv identity_password PINU_IDENTITY_DB_PASSWORD
BEGIN;
CREATE ROLE pinu_identity_runtime LOGIN PASSWORD :'identity_password' NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION;
GRANT CONNECT ON DATABASE pinu_status TO pinu_identity_runtime;
CREATE SCHEMA identity;
REVOKE ALL ON SCHEMA identity FROM PUBLIC;
CREATE TABLE identity.accounts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 identifier text UNIQUE NOT NULL CHECK(identifier=lower(identifier) AND identifier ~ '^[a-z0-9][a-z0-9._+-]*@[a-z0-9.-]+\.invalid$'),
 display_name text NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80),
 password_hash text NOT NULL CHECK(length(password_hash)<256),
 totp_cipher text,
 last_totp_step bigint NOT NULL DEFAULT -1,
 active boolean NOT NULL DEFAULT true,
 validation_only boolean NOT NULL DEFAULT true CHECK(validation_only),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE identity.grants(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 role text NOT NULL,
 scope text NOT NULL,
 expires_at timestamptz,
 revoked_at timestamptz,
 CHECK((role='member' AND scope='self') OR (role IN ('content-editor','content-reviewer') AND scope='home') OR (role='system-operator' AND scope='system')),
 UNIQUE(account_id,role,scope)
);
CREATE TABLE identity.sessions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 token_hash text UNIQUE NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 level text NOT NULL CHECK(level IN ('password','totp','passkey')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '8 hours',
 revoked_at timestamptz,
 CHECK(expires_at>created_at)
);
CREATE INDEX session_account_active ON identity.sessions(account_id,created_at DESC) WHERE revoked_at IS NULL;
CREATE TABLE identity.attempt_buckets(bucket_key text NOT NULL,bucket bigint NOT NULL,count integer NOT NULL CHECK(count>0),PRIMARY KEY(bucket_key,bucket));
CREATE TABLE identity.audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event text NOT NULL CHECK(event IN ('login_success','login_denied','logout','session_revoked')),
 account_id uuid REFERENCES identity.accounts(id),
 session_id uuid REFERENCES identity.sessions(id),
 request_id text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA identity FROM PUBLIC;
GRANT USAGE ON SCHEMA identity TO pinu_identity_runtime;
GRANT SELECT ON identity.accounts,identity.grants,identity.sessions TO pinu_identity_runtime;
GRANT UPDATE(last_totp_step) ON identity.accounts TO pinu_identity_runtime;
GRANT INSERT(account_id,token_hash,level) ON identity.sessions TO pinu_identity_runtime;
GRANT UPDATE(last_seen_at,revoked_at) ON identity.sessions TO pinu_identity_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON identity.attempt_buckets TO pinu_identity_runtime;
GRANT INSERT(event,account_id,session_id,request_id) ON identity.audit TO pinu_identity_runtime;
GRANT USAGE ON SEQUENCE identity.audit_id_seq TO pinu_identity_runtime;
COMMIT;
