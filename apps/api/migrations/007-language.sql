BEGIN;
CREATE SCHEMA platform_language;
REVOKE ALL ON SCHEMA platform_language FROM PUBLIC;
CREATE TABLE platform_language.sources(
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{64}$'),
 kind text NOT NULL CHECK(kind IN ('ilrdf','epark')),
 dialect text NOT NULL CHECK(dialect IN ('Nanwang','Zhiben','Jianhe','Xiqun')),
 path text NOT NULL,
 source_commit text NOT NULL CHECK(source_commit ~ '^[a-f0-9]{40}$'),
 sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 declared_license text NOT NULL CHECK((kind='ilrdf' AND declared_license='CC BY-NC 4.0') OR (kind='epark' AND declared_license='CC BY-NC-SA 4.0')),
 citation text NOT NULL CHECK(length(citation)>0),
 source_record_count integer NOT NULL CHECK(source_record_count>0),
 UNIQUE(path,source_commit)
);
CREATE TABLE platform_language.entries(
 id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{64}$'),
 source_id text NOT NULL REFERENCES platform_language.sources(id),
 source_record_id text NOT NULL CHECK(length(source_record_id)>0),
 original text NOT NULL CHECK(length(original)>0),
 standard text NOT NULL CHECK(length(standard)>0),
 original_phonetic text,
 standard_phonetic text,
 zh jsonb NOT NULL CHECK(jsonb_typeof(zh)='array' AND jsonb_array_length(zh)>0),
 en jsonb NOT NULL CHECK(jsonb_typeof(en)='array'),
 audio_refs jsonb NOT NULL CHECK(jsonb_typeof(audio_refs)='array'),
 search_text text NOT NULL,
 source_rights text NOT NULL DEFAULT 'review-required' CHECK(source_rights IN ('review-required','approved','denied')),
 culture_state text NOT NULL DEFAULT 'pending' CHECK(culture_state IN ('pending','approved','denied')),
 rights_evidence text,
 culture_evidence text,
 published_at timestamptz,
 withdrawn_at timestamptz,
 UNIQUE(source_id,source_record_id),
 CHECK(published_at IS NULL OR (source_rights='approved' AND culture_state='approved' AND rights_evidence IS NOT NULL AND length(btrim(rights_evidence))>0 AND culture_evidence IS NOT NULL AND length(btrim(culture_evidence))>0)),
 CHECK(withdrawn_at IS NULL OR (published_at IS NOT NULL AND withdrawn_at>published_at))
);
CREATE INDEX language_source ON platform_language.entries(source_id,id);
CREATE VIEW platform_language.validation_entries AS SELECT e.id,s.dialect,s.kind AS source,e.source_record_id AS "sourceRecordId",s.path AS "sourcePath",s.sha256 AS "sourceSha256",s.source_commit AS "sourceCommit",e.original,e.standard,e.original_phonetic AS "originalPhonetic",e.standard_phonetic AS "standardPhonetic",e.zh,e.en,s.citation,s.declared_license AS "declaredLicense",e.source_rights AS "sourceRights",e.culture_state AS "cultureState",jsonb_array_length(e.audio_refs) AS "audioReferences",e.search_text FROM platform_language.entries e JOIN platform_language.sources s ON s.id=e.source_id WHERE e.source_rights IN ('review-required','approved') AND e.culture_state IN ('pending','approved');
CREATE VIEW platform_language.public_entries AS SELECT v.* FROM platform_language.validation_entries v JOIN platform_language.entries e ON e.id=v.id WHERE e.source_rights='approved' AND e.culture_state='approved' AND e.published_at<=statement_timestamp() AND (e.withdrawn_at IS NULL OR e.withdrawn_at>statement_timestamp());
REVOKE ALL ON ALL TABLES IN SCHEMA platform_language FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_language TO status_reader_writer;
GRANT SELECT ON platform_language.validation_entries,platform_language.public_entries TO status_reader_writer;
COMMIT;
