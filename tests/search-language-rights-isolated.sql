-- Fresh isolated database only. Synthetic language rows never published to a real service.
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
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
  FOR i IN 1..4 LOOP
    d:=dialects[i]; eid:=repeat((i+4)::text,64);
    j:=platform_search.lookup(ARRAY['隔離語詞','english'], 'language',d,'relevance',1,20);
    IF (j->>'total')::int<>1 OR j->'items'->0->>'id'<>eid OR j->'items'->0->>'dialect'<>d OR jsonb_array_length(j->'facets')<>6 THEN RAISE EXCEPTION 'dialect and multilingual intersection: %',d; END IF;
    j:=platform_search.lookup(ARRAY['é-fixture',label[i]],'all',d,'relevance',1,20);
    IF (j->>'total')::int<>1 OR j->'items'->0->>'title'<>U&'e\0301-fixture-'||i THEN RAISE EXCEPTION 'NFC/original mismatch: %',d; END IF;
    j:=platform_search.lookup(ARRAY['standard-fixture-'||i],'language',d,'relevance',1,20);
    IF (j->>'total')::int<>1 THEN RAISE EXCEPTION 'standard spelling mismatch: %',d; END IF;
    RAISE NOTICE 'PASS multilingual, NFC original, standard spelling and dialect %',d;
  END LOOP;
  IF (platform_search.lookup(ARRAY['隔離禁止'],'all','all','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'pending language leakage'; END IF;
  RAISE NOTICE 'PASS pending entries excluded';
  eid:=repeat('5',64);
  INSERT INTO platform_search.reviewed_aliases(kind,record_id,alias,state,evidence,approved_at)
  VALUES ('language',eid,'approved-fixture','approved','fixture only',t-interval '1 minute'),
         ('language',eid,'pending-alias','pending',NULL,NULL),
         ('language',md5('Nanwangpending')||md5('Nanwangpending'),'private-alias','approved','fixture only',t-interval '1 minute');
  IF (platform_search.lookup(ARRAY['approved-fixture'],'language','Nanwang','relevance',1,20)->>'total')::int<>1
    OR (platform_search.lookup(ARRAY['pending-alias'],'all','all','relevance',1,20)->>'total')::int<>0
    OR (platform_search.lookup(ARRAY['private-alias'],'all','all','relevance',1,20)->>'total')::int<>0
    OR (platform_search.lookup(ARRAY['approved-fixture'],'language','Zhiben','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'alias scope mismatch'; END IF;
  RAISE NOTICE 'PASS approved alias, pending/private alias exclusion and dialect scope';
  UPDATE platform_search.reviewed_aliases SET revoked_at=t WHERE kind='language' AND record_id=eid AND alias='approved-fixture';
  IF (platform_search.lookup(ARRAY['approved-fixture'],'all','all','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'revoked alias visible'; END IF;
  UPDATE platform_language.entries SET withdrawn_at=t WHERE id=eid;
  IF (platform_search.lookup(ARRAY['隔離語詞'],'language','Nanwang','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'withdrawn entry visible'; END IF;
  RAISE NOTICE 'PASS alias revocation and entry withdrawal';
END$$;
SET LOCAL ROLE status_reader_writer;
DO $$BEGIN
  IF (platform_search.lookup(ARRAY['隔離語詞'],'language','all','relevance',1,20)->>'total')::int<>3
    OR has_table_privilege(current_user,'platform_search.reviewed_aliases','SELECT')
    OR has_table_privilege(current_user,'platform_language.entries','SELECT')
    OR has_table_privilege(current_user,'platform_search.documents','SELECT') THEN RAISE EXCEPTION 'runtime role boundary'; END IF;
  RAISE NOTICE 'PASS runtime role procedure-only access';
END$$;
RESET ROLE;
ROLLBACK;
DO $$BEGIN
  IF EXISTS(SELECT 1 FROM platform_language.entries) OR EXISTS(SELECT 1 FROM platform_search.reviewed_aliases) THEN RAISE EXCEPTION 'fixture leakage'; END IF;
  RAISE NOTICE 'PASS rollback removes fixtures';
END$$;
