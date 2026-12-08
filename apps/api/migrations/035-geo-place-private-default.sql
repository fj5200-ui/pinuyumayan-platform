-- New place candidates must not become public through an omitted visibility field.
-- Preserve existing rows and explicit publication semantics; publication approval
-- and provenance mapping remain separate acceptance requirements.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
ALTER TABLE platform_geo.places ALTER COLUMN visibility SET DEFAULT 'private';
REVOKE ALL ON platform_geo.places FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
COMMIT;
