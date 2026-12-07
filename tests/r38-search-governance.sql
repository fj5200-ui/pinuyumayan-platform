\if :{?pinu_disposable_search_fixture}
BEGIN;
\else
\quit 3
\endif
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF (SELECT count(*) FROM platform_search.documents)<>8 OR NOT EXISTS(SELECT 1 FROM platform_content.documents WHERE slug='r10-transaction-news') THEN RAISE EXCEPTION 'requires seeded disposable R37 fixture';END IF;
END$$;
INSERT INTO identity.accounts(id,identifier,display_name,password_hash) VALUES
 ('8f000000-0000-4000-8000-000000000001','r38-system@validation.invalid','R38 system','unusable-fixture'),
 ('8f000000-0000-4000-8000-000000000002','r38-member@validation.invalid','R38 member','unusable-fixture');
INSERT INTO identity.grants(account_id,role,scope) VALUES
 ('8f000000-0000-4000-8000-000000000001','member','self'),
 ('8f000000-0000-4000-8000-000000000001','system-operator','system'),
 ('8f000000-0000-4000-8000-000000000002','member','self');
INSERT INTO identity.sessions(id,account_id,token_hash,level) VALUES
 ('8f000000-0000-4000-8000-000000000011','8f000000-0000-4000-8000-000000000001',repeat('1',64),'totp'),
 ('8f000000-0000-4000-8000-000000000012','8f000000-0000-4000-8000-000000000001',repeat('2',64),'password'),
 ('8f000000-0000-4000-8000-000000000013','8f000000-0000-4000-8000-000000000002',repeat('3',64),'totp');
INSERT INTO platform_search.reviewed_aliases(kind,record_id,alias,state,evidence,approved_at,revoked_at) VALUES
 ('culture',repeat('c',64),'r38-active','approved','synthetic fixture',statement_timestamp()-interval '1 hour',NULL),
 ('culture',repeat('c',64),'r38-pending','pending',NULL,NULL,NULL),
 ('culture',repeat('c',64),'r38-revoked','approved','synthetic fixture',statement_timestamp()-interval '1 hour',statement_timestamp()),
 ('places',repeat('e',64),'r38-private','approved','synthetic fixture',statement_timestamp()-interval '1 hour',NULL),
 ('culture',repeat('c',64),'r38-future','approved','synthetic fixture',statement_timestamp()+interval '1 hour',NULL);
DO $$BEGIN
 IF has_function_privilege('status_reader_writer','platform_search.governance_summary(uuid,uuid)','EXECUTE') OR has_table_privilege('pinu_identity_runtime','platform_search.documents','SELECT') OR has_table_privilege('pinu_identity_runtime','platform_search.reviewed_aliases','SELECT') OR NOT has_function_privilege('pinu_identity_runtime','platform_search.governance_summary(uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'privilege boundary';END IF;
 RAISE NOTICE 'PASS restricted procedure execution without raw table access';
END$$;
SET LOCAL ROLE pinu_identity_runtime;
DO $$
DECLARE j jsonb; c jsonb; p jsonb; denied boolean; s uuid;
BEGIN
 j:=platform_search.governance_summary('8f000000-0000-4000-8000-000000000001','8f000000-0000-4000-8000-000000000011');
 SELECT x INTO c FROM jsonb_array_elements(j->'kinds') x WHERE x->>'kind'='culture';
 SELECT x INTO p FROM jsonb_array_elements(j->'kinds') x WHERE x->>'kind'='places';
 IF jsonb_array_length(j->'kinds')<>6 OR (SELECT sum((x->>'publicCount')::int) FROM jsonb_array_elements(j->'kinds') x)<>8 OR (c->>'effectiveAliases')::int<>1 OR (c->>'pendingAliases')::int<>1 OR (c->>'deniedOrRevokedAliases')::int<>1 OR (p->>'effectiveAliases')::int<>0 THEN RAISE EXCEPTION 'aggregate mismatch: %',j;END IF;
 RAISE NOTICE 'PASS actual six-source counts, pending/effective/revoked, excludes private and future aliases';
 IF j::text LIKE '%r38-%' OR j::text LIKE '%synthetic fixture%' OR j::text LIKE '%8f000000%' THEN RAISE EXCEPTION 'private evidence leaked';END IF;
 RAISE NOTICE 'PASS no alias, evidence or account detail disclosed';
 FOREACH s IN ARRAY ARRAY['8f000000-0000-4000-8000-000000000012'::uuid,'8f000000-0000-4000-8000-000000000013'::uuid] LOOP
  denied:=false;BEGIN PERFORM platform_search.governance_summary('8f000000-0000-4000-8000-000000000001',s);EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
  IF NOT denied THEN RAISE EXCEPTION 'weak or foreign session accepted';END IF;
 END LOOP;
 denied:=false;BEGIN PERFORM platform_search.governance_summary('8f000000-0000-4000-8000-000000000002','8f000000-0000-4000-8000-000000000013');EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'member accepted';END IF;
 RAISE NOTICE 'PASS rejects password, foreign session and member without system scope';
END$$;
RESET ROLE;
UPDATE platform_heritage.rights_records SET culture_state='denied' WHERE id=repeat('b',64);
SET LOCAL ROLE pinu_identity_runtime;
DO $$DECLARE j jsonb;c jsonb;BEGIN
 j:=platform_search.governance_summary('8f000000-0000-4000-8000-000000000001','8f000000-0000-4000-8000-000000000011');
 SELECT x INTO c FROM jsonb_array_elements(j->'kinds') x WHERE x->>'kind'='culture';
 IF (c->>'publicCount')::int<>0 OR (c->>'effectiveAliases')::int<>0 THEN RAISE EXCEPTION 'withdrawal not reflected';END IF;
 RAISE NOTICE 'PASS live rights withdrawal removes source and effective alias counts';
END$$;
RESET ROLE;
UPDATE identity.grants SET revoked_at=clock_timestamp() WHERE account_id='8f000000-0000-4000-8000-000000000001' AND role='system-operator';
SET LOCAL ROLE pinu_identity_runtime;
DO $$DECLARE denied boolean:=false;BEGIN
 BEGIN PERFORM platform_search.governance_summary('8f000000-0000-4000-8000-000000000001','8f000000-0000-4000-8000-000000000011');EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked grant accepted';END IF;
 RAISE NOTICE 'PASS role revocation takes effect on next query';
END$$;
RESET ROLE;
ROLLBACK;
