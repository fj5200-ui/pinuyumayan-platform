BEGIN;
CREATE SCHEMA platform_config;
REVOKE ALL ON SCHEMA platform_config FROM PUBLIC;
CREATE TABLE platform_config.versions(
 revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object' AND octet_length(config::text)<=16000),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 200),
 previous_revision bigint REFERENCES platform_config.versions(revision)
);
CREATE TABLE platform_config.active_revision(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 revision bigint NOT NULL REFERENCES platform_config.versions(revision)
);
CREATE FUNCTION platform_config.reject_version_change() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RAISE EXCEPTION 'published configuration is immutable'; END$$;
CREATE TRIGGER immutable_configuration BEFORE UPDATE OR DELETE ON platform_config.versions FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE VIEW platform_config.public_active AS SELECT v.revision,v.config,v.published_at FROM platform_config.versions v JOIN platform_config.active_revision a ON a.revision=v.revision WHERE a.singleton;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_config FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_config TO status_reader_writer;
GRANT SELECT ON platform_config.public_active TO status_reader_writer;
COMMIT;
