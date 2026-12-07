BEGIN;
CREATE SCHEMA platform_home;
REVOKE ALL ON SCHEMA platform_home FROM PUBLIC;
CREATE TABLE platform_home.revisions(
 revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object' AND octet_length(config::text)<=16000),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 previous_revision bigint REFERENCES platform_home.revisions(revision),
 reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 200)
);
CREATE TRIGGER immutable_home_revision BEFORE UPDATE OR DELETE ON platform_home.revisions FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE TABLE platform_home.active_revision(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),revision bigint NOT NULL REFERENCES platform_home.revisions(revision));
CREATE TABLE platform_home.hero_assets(
 asset_id text PRIMARY KEY CHECK(asset_id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
 alt text NOT NULL CHECK(length(alt) BETWEEN 1 AND 240),
 credit text NOT NULL CHECK(length(credit) BETWEEN 1 AND 300),
 mime text NOT NULL DEFAULT 'image/webp' CHECK(mime='image/webp'),
 visibility text NOT NULL CHECK(visibility IN ('private-preview','public','private')),
 rights_status text NOT NULL CHECK(rights_status IN ('pending','approved','denied')),
 culture_status text NOT NULL CHECK(culture_status IN ('pending','approved','denied')),
 rights_evidence text,
 culture_evidence text,
 delivery_verified boolean NOT NULL DEFAULT false,
 position integer NOT NULL CHECK(position BETWEEN 0 AND 1000),
 published_at timestamptz,
 withdrawn_at timestamptz,
 CHECK(withdrawn_at IS NULL OR published_at IS NOT NULL AND withdrawn_at>published_at),
 CHECK(visibility<>'public' OR (rights_status='approved' AND culture_status='approved' AND rights_evidence IS NOT NULL AND length(rights_evidence)>0 AND culture_evidence IS NOT NULL AND length(culture_evidence)>0 AND delivery_verified AND published_at IS NOT NULL))
);
CREATE VIEW platform_home.public_active AS SELECT r.revision,r.config,r.published_at FROM platform_home.revisions r JOIN platform_home.active_revision a ON a.revision=r.revision WHERE a.singleton;
CREATE VIEW platform_home.public_hero_assets AS SELECT asset_id AS id,title,alt,credit,sha256,mime,position FROM platform_home.hero_assets WHERE visibility='public' AND rights_status='approved' AND culture_status='approved' AND delivery_verified AND published_at<=statement_timestamp() AND (withdrawn_at IS NULL OR withdrawn_at>statement_timestamp());
REVOKE ALL ON ALL TABLES IN SCHEMA platform_home FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_home TO status_reader_writer;
GRANT SELECT ON platform_home.public_active,platform_home.public_hero_assets TO status_reader_writer;
COMMIT;
