-- Use only with the internal disposable search browser runner.
\if :{?pinu_disposable_search_fixture}
BEGIN;
\else
\quit 3
\endif
DO $$
DECLARE
  d text; sid text; eid text; j jsonb; i int:=0;
  dialects text[]:=ARRAY['Nanwang','Zhiben','Jianhe','Xiqun'];
  label text[]:=ARRAY['南王','知本','建和','西群'];
  t timestamptz:=statement_timestamp();
BEGIN
  IF EXISTS(SELECT 1 FROM platform_language.entries) OR EXISTS(SELECT 1 FROM platform_search.documents) THEN
    RAISE EXCEPTION 'requires disposable empty fixture database';
  END IF;
  FOREACH d IN ARRAY dialects LOOP
    i:=i+1; sid:=repeat(i::text,64); eid:=repeat((i+4)::text,64);
    INSERT INTO platform_language.sources(id,kind,dialect,path,source_commit,sha256,declared_license,citation,source_record_count)
    VALUES(sid,'epark',d,'r34-fixture-'||d,repeat('a',40),repeat('b',64),'CC BY-NC-SA 4.0','Synthetic rollback-only fixture',2);
    INSERT INTO platform_language.entries(id,source_id,source_record_id,original,standard,zh,en,audio_refs,search_text,source_rights,culture_state,rights_evidence,culture_evidence,published_at)
    VALUES(eid,sid,'visible',U&'e\0301-fixture-'||i,'standard-fixture-'||i,'["隔離語詞"]','["english fixture"]','[]','fixture','approved','approved','fixture only','fixture only',t-interval '1 hour'),
    (md5(d||'pending')||md5(d||'pending'),sid,'pending','private-fixture-'||i,'private-fixture','["隔離禁止"]','[]','[]','pending','review-required','pending',NULL,NULL,NULL);
  END LOOP;
END$$;
DO $$ DECLARE eid text; t timestamptz:=statement_timestamp(); BEGIN
  eid:=repeat('5',64);
  INSERT INTO platform_search.reviewed_aliases(kind,record_id,alias,state,evidence,approved_at)
  VALUES ('language',eid,'approved-fixture','approved','fixture only',t-interval '1 minute'),
         ('language',eid,'pending-alias','pending',NULL,NULL),
         ('language',md5('Nanwangpending')||md5('Nanwangpending'),'private-alias','approved','fixture only',t-interval '1 minute');
END$$;
COMMIT;
