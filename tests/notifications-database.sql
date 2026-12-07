BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE
 a uuid; b uuid; reviewer uuid; sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid(); weak uuid:=gen_random_uuid();
 doc uuid:=gen_random_uuid(); t timestamptz:=date_trunc('milliseconds',clock_timestamp());
 e1 text;e2 text;e3 text;other text;newer text;editorial text;watermark text;
 j jsonb;j2 jsonb;denied boolean;baseline_a integer;baseline_b integer;payload jsonb;
BEGIN
 SELECT id INTO STRICT a FROM identity.accounts WHERE identifier='reader@validation.invalid' AND validation_only;
 SELECT id INTO STRICT b FROM identity.accounts WHERE identifier='editor@validation.invalid' AND validation_only;
 SELECT id INTO STRICT reviewer FROM identity.accounts WHERE identifier='reviewer@validation.invalid' AND validation_only;
 IF (SELECT count(*) FROM platform_notifications.events)<>8 OR EXISTS(SELECT 1 FROM platform_notifications.state) THEN RAISE EXCEPTION 'unexpected baseline';END IF;
 RAISE NOTICE 'PASS actual historical audit projection: seven login, one revocation, no synthetic persistent notifications';
 denied:=false;
 BEGIN PERFORM platform_notifications.inbox(a,gen_random_uuid(),'all',20,NULL,NULL);EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'missing session accepted';END IF;
 RAISE NOTICE 'PASS missing session rejected';
 -- Inaccessible rollback-only fixture sessions, no token or actual login created.
 INSERT INTO identity.sessions(id,account_id,token_hash,level) VALUES
 (sa,a,md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text),'password'),
 (sb,b,md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text),'totp'),
 (weak,b,md5(gen_random_uuid()::text)||md5(gen_random_uuid()::text),'password');
 SELECT count(*) INTO baseline_a FROM platform_notifications.events WHERE account_id=a;
 SELECT count(*) INTO baseline_b FROM platform_notifications.events WHERE account_id=b;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',a,sa,'r14-rollback-only',t-interval '3 seconds') RETURNING 's:'||id::text INTO e1;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',a,sa,'r14-rollback-only',t-interval '2 seconds') RETURNING 's:'||id::text INTO e2;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('session_revoked',a,sa,'r14-rollback-only',t-interval '1 second') RETURNING 's:'||id::text INTO e3;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',b,sb,'r14-rollback-only',t-interval '1 second') RETURNING 's:'||id::text INTO other;
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_denied',a,NULL,'r14-rollback-only',t);
 j:=platform_notifications.inbox(a,sa,'all',2,NULL,NULL);
 IF (j->>'total')::int<>baseline_a+3 OR jsonb_array_length(j->'items')<>2 OR j->'items'->0->>'id'<>e3 OR j->'items'->1->>'id'<>e2 OR j->>'nextCursor' IS NULL THEN RAISE EXCEPTION 'list pagination or actual event filter mismatch';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') x WHERE x?'sessionId' OR x?'accountId' OR x?'requestId' OR x?'actorId' OR x->>'id'=other) THEN RAISE EXCEPTION 'private identity fields leaked';END IF;
 j2:=platform_notifications.inbox(a,sa,'all',2,split_part(j->>'nextCursor','~',1)::timestamptz,split_part(j->>'nextCursor','~',2));
 IF j2->'items'->0->>'id'<>e1 OR EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') x JOIN jsonb_array_elements(j2->'items') y ON x->>'id'=y->>'id') THEN RAISE EXCEPTION 'cursor overlap';END IF;
 RAISE NOTICE 'PASS actual source filtering, exact private projection, counts and keyset pagination';
 denied:=false;BEGIN PERFORM platform_notifications.inbox(a,sb,'all',20,NULL,NULL);EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'foreign session accepted';END IF;
 denied:=false;BEGIN PERFORM platform_notifications.mutate(a,sa,jsonb_build_object('action','read','ids',jsonb_build_array(e1,other)));EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied OR EXISTS(SELECT 1 FROM platform_notifications.state WHERE account_id=a) THEN RAISE EXCEPTION 'mixed-account batch partially changed';END IF;
 RAISE NOTICE 'PASS foreign session and mixed-account mutation rejected atomically';
 IF (platform_notifications.mutate(a,sa,jsonb_build_object('action','read','ids',jsonb_build_array(e1)))->>'changed')::int<>1
 OR (platform_notifications.mutate(a,sa,jsonb_build_object('action','read','ids',jsonb_build_array(e1)))->>'changed')::int<>0
 OR (platform_notifications.inbox(a,sa,'unread',20,NULL,NULL)->>'total')::int<>baseline_a+2 THEN RAISE EXCEPTION 'idempotent read failed';END IF;
 IF (platform_notifications.mutate(a,sa,jsonb_build_object('action','unread','ids',jsonb_build_array(e1)))->>'changed')::int<>1 THEN RAISE EXCEPTION 'unread failed';END IF;
 RAISE NOTICE 'PASS read/unread state is persisted per account and idempotent';
 denied:=false;BEGIN PERFORM platform_notifications.mutate(a,sa,jsonb_build_object('action','hide','ids',jsonb_build_array(e1)));EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'important security notice hidden';END IF;
 RAISE NOTICE 'PASS important security notification cannot be hidden';
 watermark:=platform_notifications.inbox(a,sa,'all',20,NULL,NULL)->>'latest';
 INSERT INTO identity.audit(event,account_id,session_id,request_id,occurred_at) VALUES('login_success',a,sa,'r14-rollback-only',t+interval '1 second') RETURNING 's:'||id::text INTO newer;
 j:=platform_notifications.mutate(a,sa,jsonb_build_object('action','readAll','through',watermark));
 IF (j->>'changed')::int<>baseline_a+3 OR (platform_notifications.inbox(a,sa,'unread',20,NULL,NULL)->>'total')::int<>1 OR platform_notifications.inbox(a,sa,'unread',20,NULL,NULL)->'items'->0->>'id'<>newer THEN RAISE EXCEPTION 'readAll consumed newer unseen event';END IF;
 RAISE NOTICE 'PASS read-all snapshot watermark preserves a newer unseen event';
 -- Owner-created editorial rollback fixture tests source and permission projection, not a real reviewed publication.
 INSERT INTO identity.grants(account_id,role,scope) VALUES(b,'content-editor','news') ON CONFLICT(account_id,role,scope) DO NOTHING;
 payload:=jsonb_build_object('title','隔離測試通知','indigenousTitle','','summary','交易測試限定','blocks',jsonb_build_array(jsonb_build_object('type','paragraph','text','fixture only')),'category','platform','publisher','fixture','villageLabel','','tags','[]'::jsonb,'sourceName','fixture','sourceUrl',NULL,'license','fixture only','featured',NULL,'announcement',NULL,'event',NULL,'relatedEventId',NULL);
 INSERT INTO platform_content.documents(id,kind,slug,owner_id,reviewer_id,state,version,revision) VALUES(doc,'news','r14-rollback-only',b,reviewer,'approved',2,1);
 INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(doc,'news',1,payload,b);
 INSERT INTO platform_content.audit(document_id,actor_id,action,version,revision,note,request_id,occurred_at) VALUES(doc,reviewer,'approve',2,1,'fixture only','r14-rollback-only',t) RETURNING 'c:'||id::text INTO editorial;
 INSERT INTO platform_content.audit(document_id,actor_id,action,version,revision,note,request_id,occurred_at) VALUES(doc,b,'submit',1,1,'fixture only','r14-rollback-only',t-interval '1 minute');
 j:=platform_notifications.inbox(b,sb,'system',20,NULL,NULL);
 IF (j->>'total')::int<>1 OR j->'items'->0->>'id'<>editorial OR j->'items'->0->'target'->>'id'<>doc::text OR (platform_notifications.inbox(b,weak,'system',20,NULL,NULL)->>'total')::int<>0 THEN RAISE EXCEPTION 'editorial role or session-level mismatch';END IF;
 RAISE NOTICE 'PASS editorial events require the current owner scope and a strong session';
 IF (platform_notifications.mutate(b,sb,jsonb_build_object('action','hide','ids',jsonb_build_array(editorial)))->>'changed')::int<>1
 OR (platform_notifications.inbox(b,sb,'system',20,NULL,NULL)->>'total')::int<>0
 OR (platform_notifications.inbox(b,sb,'hidden',20,NULL,NULL)->>'total')::int<>1 THEN RAISE EXCEPTION 'hide failed';END IF;
 IF (platform_notifications.mutate(b,sb,jsonb_build_object('action','restore','ids',jsonb_build_array(editorial)))->>'changed')::int<>1
 OR (platform_notifications.inbox(b,sb,'system',20,NULL,NULL)->>'total')::int<>1 THEN RAISE EXCEPTION 'restore failed';END IF;
 RAISE NOTICE 'PASS nonessential notification hide and restore';
 UPDATE identity.grants SET revoked_at=clock_timestamp() WHERE account_id=b AND role='content-editor' AND scope='news';
 IF (platform_notifications.inbox(b,sb,'system',20,NULL,NULL)->>'total')::int<>0 THEN RAISE EXCEPTION 'revoked editorial grant leaks';END IF;
 denied:=false;BEGIN PERFORM platform_notifications.mutate(b,sb,jsonb_build_object('action','read','ids',jsonb_build_array(editorial)));EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'revoked editorial mutation accepted';END IF;
 RAISE NOTICE 'PASS grant revocation removes editorial target and mutation access immediately';
 IF has_table_privilege('status_reader_writer','platform_notifications.events','SELECT') OR has_table_privilege('pinu_identity_runtime','platform_notifications.state','UPDATE') OR has_function_privilege('status_reader_writer','platform_notifications.inbox(uuid,uuid,text,integer,timestamptz,text)','EXECUTE') OR NOT has_function_privilege('pinu_identity_runtime','platform_notifications.mutate(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'least privilege failed';END IF;
 RAISE NOTICE 'PASS procedure-only authenticated notification access; no public read/direct write';
 PERFORM set_config('pinu.r14_actor',a::text,true);PERFORM set_config('pinu.r14_session',sa::text,true);
END$$;
SET LOCAL ROLE pinu_identity_runtime;
DO $$BEGIN IF (platform_notifications.inbox(current_setting('pinu.r14_actor')::uuid,current_setting('pinu.r14_session')::uuid,'unread',20,NULL,NULL)->>'total')::int<>1 THEN RAISE EXCEPTION 'runtime role read mismatch';END IF;RAISE NOTICE 'PASS actual identity DB role executes inbox procedure';END$$;
RESET ROLE;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN IF (SELECT count(*) FROM platform_notifications.events)<>8 OR EXISTS(SELECT 1 FROM platform_notifications.state) OR EXISTS(SELECT 1 FROM identity.audit WHERE request_id='r14-rollback-only') OR EXISTS(SELECT 1 FROM platform_content.documents WHERE slug='r14-rollback-only') THEN RAISE EXCEPTION 'fixture leaked';END IF;RAISE NOTICE 'PASS all test sessions, source events, grants and state rolled back';END$$;
ROLLBACK;