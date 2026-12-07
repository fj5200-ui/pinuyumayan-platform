BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE
 n uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); draft_id uuid:=gen_random_uuid(); future_id uuid:=gen_random_uuid();
 a uuid; reviewer uuid; publisher uuid; t timestamptz:=statement_timestamp();
 sid text:=repeat('a',64);rid text:=repeat('b',64);culture text:=repeat('c',64);place text:=repeat('d',64);private_place text:=repeat('e',64);
 ls1 text:=repeat('1',64);ls2 text:=repeat('2',64);l1 text:=repeat('3',64);l2 text:=repeat('4',64);lp text:=repeat('5',64);
 news jsonb; ev jsonb; notice jsonb; j jsonb; j2 jsonb; denied boolean;
BEGIN
 j:=platform_search.lookup(ARRAY['花朵'],'all','all','relevance',1,20);
 IF (j->>'total')::int<>0 OR (SELECT count(*) FROM platform_language.validation_entries)<>13000 OR (SELECT count(*) FROM platform_heritage.rights_records)<>3605 THEN RAISE EXCEPTION 'unexpected source baseline';END IF;
 RAISE NOTICE 'PASS actual pending dictionary and heritage intake excluded from search';
 SELECT id INTO STRICT a FROM identity.accounts WHERE identifier='editor@validation.invalid' AND validation_only;
 SELECT id INTO STRICT reviewer FROM identity.accounts WHERE identifier='reviewer@validation.invalid' AND validation_only;
 SELECT id INTO STRICT publisher FROM identity.accounts WHERE identifier='operator@validation.invalid' AND validation_only;
 news:=jsonb_build_object('title','隔離檢索詞','indigenousTitle','','summary','交易測試摘要','blocks',jsonb_build_array(jsonb_build_object('type','paragraph','text','正文唯一識別 %_ 以及多詞檢索測試')),'category','platform','publisher','隔離測試','villageLabel','','tags',jsonb_build_array('test'),'sourceName','交易測試','sourceUrl',NULL,'license','測試限定','featured',NULL,'announcement',NULL,'event',NULL,'relatedEventId',e::text);
 ev:=news||jsonb_build_object('title','隔離活動','summary','包含隔離檢索詞的測試摘要','category','culture','relatedEventId',NULL,'event',jsonb_build_object('dateState','pending','startsAt',NULL,'endsAt',NULL,'allDay',false,'override','none','organizer','交易測試','place',NULL,'locationVisibility','withheld','participation','public','participationNotes','','recordingNotes','','registrationMode','unconfigured','registrationUrl',NULL,'registrationOpensAt',NULL,'registrationClosesAt',NULL),'blocks',jsonb_build_array(jsonb_build_object('type','paragraph','text','交易測試活動正文')));
 INSERT INTO platform_content.documents(id,kind,slug,owner_id,state,version,revision,reviewer_id) VALUES(n,'news','r10-transaction-news',a,'published',1,1,reviewer),(e,'events','r10-transaction-event',a,'published',1,1,reviewer),(draft_id,'news','r10-transaction-draft',a,'draft',1,1,NULL),(future_id,'news','r10-transaction-future',a,'scheduled',1,1,reviewer);
 INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(n,'news',1,news,a),(e,'events',1,ev,a),(draft_id,'news',1,jsonb_set(news,'{title}','"禁止索引草稿"'),a),(future_id,'news',1,jsonb_set(news,'{title}','"禁止索引未到期排程"'),a);
 INSERT INTO platform_content.publications(document_id,revision,reviewer_id,publisher_id,rights_evidence,culture_evidence,effective_at) VALUES(n,1,reviewer,publisher,'fixture only','fixture only',t-interval '1 hour'),(e,1,reviewer,publisher,'fixture only','fixture only',t-interval '2 hours'),(future_id,1,reviewer,publisher,'fixture only','fixture only',t+interval '1 hour');
 INSERT INTO platform_heritage.research_batches(id,source_commit,source_sha256,receipt) VALUES('r10-rollback-fixture',repeat('a',40),repeat('b',64),'{"scope":"rollback-only"}');
 INSERT INTO platform_heritage.source_records(id,batch_id,domain,source_key,title,provider,source_uri,declared_license,declared_license_uri,source_payload) VALUES(sid,'r10-rollback-fixture','culture','fixture','Fixture','Fixture','https://example.com/source','OGDL-1.0','https://data.gov.tw/license','{}');
 notice:=jsonb_build_object('code','OGDL-1.0','rawLabel','OGDL-1.0','version','1.0','officialUri','https://data.gov.tw/license','labelState','verified','sourceTitle','Fixture','sourceUri','https://example.com/source','provider','Fixture','creator',NULL,'rightsHolder',NULL,'attribution','Fixture','sourceVersion','fixture-v1','adaptation','none','modificationNote',NULL,'rightsState','approved','cultureState','approved','sourceChecked',true,'conditionsChecked',true,'markerVerified',false);
 INSERT INTO platform_heritage.rights_records(id,source_id,record_key,unit,label_raw,license_code,label_state,location_rights,content_rights,media_rights,culture_conditions,spatial_quality,upstream_decision,upstream_payload,rights_state,culture_state,source_checked,conditions_checked,rights_evidence,culture_evidence,notice) VALUES(rid,sid,'fixture','fixture','OGDL-1.0','OGDL-1.0','verified','fixture','fixture','fixture','fixture','fixture','fixture','{}','approved','approved',true,true,'test only','test only',notice);
 INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,body,visibility,public_area,private_geom,effective_at) VALUES
 (culture,1,rid,'culture','隔離文化','history','交易測試文化摘要','["文化正文"]','content',NULL,NULL,t-interval '3 hours'),
 (place,1,rid,'places','隔離地點','facility','交易測試地點摘要','[]','approximate','測試概略區域',ST_SetSRID(ST_MakePoint(120,20),4326),t-interval '4 hours'),
 (private_place,1,rid,'places','禁止索引私有地點','facility','交易測試私有資料','["禁止索引私有文字"]','private','禁止索引私人區域',ST_SetSRID(ST_MakePoint(120,20),4326),t-interval '4 hours');
 INSERT INTO platform_language.sources(id,kind,dialect,path,source_commit,sha256,declared_license,citation,source_record_count) VALUES
 (ls1,'epark','Jianhe','r10-fixture-1.xml',repeat('c',40),repeat('d',64),'CC BY-NC-SA 4.0','Fixture only',2),
 (ls2,'epark','Zhiben','r10-fixture-2.xml',repeat('c',40),repeat('d',64),'CC BY-NC-SA 4.0','Fixture only',1);
 INSERT INTO platform_language.entries(id,source_id,source_record_id,original,standard,zh,en,audio_refs,search_text,source_rights,culture_state,rights_evidence,culture_evidence,published_at) VALUES
 (l1,ls1,'one',U&'e\0301-fixture','fixture','["測試語詞"]','[]','[]','fixture','approved','approved','test only','test only',t-interval '5 hours'),
 (l2,ls2,'one','fixture-zhiben','fixture','["測試語詞"]','[]','[]','fixture','approved','approved','test only','test only',t-interval '6 hours'),
 (lp,ls1,'pending','禁止索引待核詞','pending','["禁止索引待核詞"]','[]','[]','pending','review-required','pending',NULL,NULL,NULL);
 j:=platform_search.lookup(ARRAY[]::text[],'all','all','latest',1,20);
 IF (j->>'total')::int<>6 OR jsonb_array_length(j->'items')<>6 OR jsonb_array_length(j->'facets')<>5 OR (SELECT sum((f->>'count')::int) FROM jsonb_array_elements(j->'facets') f)<>6 OR j->'items'->0->>'id'<>n::text THEN RAISE EXCEPTION 'five source or recent order mismatch';END IF;
 RAISE NOTICE 'PASS five real source projections, six fixture results and accurate facets';
 j:=platform_search.lookup(ARRAY['禁止索引'],'all','all','relevance',1,20);
 IF (j->>'total')::int<>0 THEN RAISE EXCEPTION 'private or unpublished source leaked';END IF;
 RAISE NOTICE 'PASS drafts, future publication, restricted geography and pending language excluded';
 j:=platform_search.lookup(ARRAY['隔離檢索詞'],'all','all','relevance',1,20);
 IF (j->>'total')::int<>2 OR j->'items'->0->>'id'<>n::text OR (j->'items'->0->>'score')::int<=(j->'items'->1->>'score')::int THEN RAISE EXCEPTION 'exact title priority';END IF;
 RAISE NOTICE 'PASS exact name beats body or summary match';
 j:=platform_search.lookup(ARRAY['正文唯一識別','多詞檢索'],'all','all','relevance',1,20);
 IF (j->>'total')::int<>1 OR j->'items'->0->>'id'<>n::text OR strpos(j->'items'->0->>'excerpt','正文唯一識別')=0 THEN RAISE EXCEPTION 'AND and source excerpt mismatch';END IF;
 IF (platform_search.lookup(ARRAY['%_'],'all','all','relevance',1,20)->>'total')::int<>1 THEN RAISE EXCEPTION 'literal wildcard characters';END IF;
 IF (platform_search.lookup(ARRAY['正文唯一識別','missing-fixture'],'all','all','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'missing AND condition';END IF;
 RAISE NOTICE 'PASS literal multi-term intersection and actual body excerpt';
 j:=platform_search.lookup(ARRAY['é-fixture'],'language','Jianhe','relevance',1,20);
 IF (j->>'total')::int<>1 OR j->'items'->0->>'title'<>U&'e\0301-fixture' THEN RAISE EXCEPTION 'NFC matching altered original source';END IF;
 j:=platform_search.lookup(ARRAY['測試語詞'],'language','Zhiben','relevance',1,20);
 IF (j->>'total')::int<>1 OR j->'items'->0->>'id'<>l2 THEN RAISE EXCEPTION 'dialect filter mismatch';END IF;
 RAISE NOTICE 'PASS NFC matching preserves original spelling and dialect separation';
 j:=platform_search.lookup(ARRAY[]::text[],'all','all','name',1,3);
 j2:=platform_search.lookup(ARRAY[]::text[],'all','all','name',2,3);
 IF (j->>'total')::int<>6 OR (j2->>'total')::int<>6 OR jsonb_array_length(j->'items')<>3 OR jsonb_array_length(j2->'items')<>3 OR EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') x JOIN jsonb_array_elements(j2->'items') y ON x->>'kind'=y->>'kind' AND x->>'id'=y->>'id') THEN RAISE EXCEPTION 'pagination overlap';END IF;
 RAISE NOTICE 'PASS deterministic pagination with no overlapping records';
 INSERT INTO platform_search.reviewed_aliases(kind,record_id,alias,state,evidence,approved_at) VALUES
 ('culture',culture,'已核別名','approved','fixture only',t-interval '1 hour'),
 ('culture',culture,'未核別名','pending',NULL,NULL),
 ('places',private_place,'禁止索引私有別名','approved','fixture only',t-interval '1 hour');
 IF (platform_search.lookup(ARRAY['已核別名'],'all','all','relevance',1,20)->>'total')::int<>1 OR (platform_search.lookup(ARRAY['未核別名'],'all','all','relevance',1,20)->>'total')::int<>0 OR (platform_search.lookup(ARRAY['禁止索引私有別名'],'all','all','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'alias visibility mismatch';END IF;
 UPDATE platform_search.reviewed_aliases SET revoked_at=t WHERE kind='culture' AND record_id=culture AND alias='已核別名';
 IF (platform_search.lookup(ARRAY['已核別名'],'all','all','relevance',1,20)->>'total')::int<>0 THEN RAISE EXCEPTION 'revoked alias searchable';END IF;
 RAISE NOTICE 'PASS approved aliases only; revocation and private source gates immediate';
 INSERT INTO platform_search.reviewed_edges(from_kind,from_id,to_kind,to_id,state,evidence,approved_at) VALUES
 ('news',n::text,'culture',culture,'approved','fixture only',t-interval '1 hour'),
 ('news',n::text,'events',e::text,'approved','fixture only',t-interval '1 hour'),
 ('news',n::text,'places',place,'pending',NULL,NULL),
 ('news',n::text,'places',private_place,'approved','fixture only',t-interval '1 hour');
 j:=platform_search.related('news',n::text);
 IF jsonb_array_length(j->'items')<>2 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') x WHERE x->'item'->>'id'=e::text AND x->>'reason'='editorial-event') OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(j->'items') x WHERE x->'item'->>'id'=culture AND x->>'reason'='reviewed') OR platform_search.related('places',private_place) IS NOT NULL THEN RAISE EXCEPTION 'relation dedup/public boundary';END IF;
 j:=platform_search.related('culture',culture);
 IF jsonb_array_length(j->'items')<>1 OR j->'items'->0->'item'->>'id'<>n::text THEN RAISE EXCEPTION 'reverse reviewed relationship';END IF;
 RAISE NOTICE 'PASS reviewed and editorial relationships, reverse navigation and deduplication';
 UPDATE platform_content.publications SET withdrawn_at=t WHERE document_id=e;
 UPDATE platform_heritage.rights_records SET culture_state='denied' WHERE id=rid;
 UPDATE platform_language.entries SET withdrawn_at=t WHERE id=l1;
 IF (platform_search.lookup(ARRAY[]::text[],'all','all','latest',1,20)->>'total')::int<>2 OR jsonb_array_length(platform_search.related('news',n::text)->'items')<>0 OR platform_search.related('culture',culture) IS NOT NULL THEN RAISE EXCEPTION 'search or relation retained revoked content';END IF;
 RAISE NOTICE 'PASS content withdrawal, culture revocation and language withdrawal remove search and related results immediately';
 denied:=false;
 BEGIN PERFORM platform_search.lookup(ARRAY['a','b','c','d','e','f','g','h','i'],'all','all','relevance',1,20);EXCEPTION WHEN invalid_parameter_value THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'query complexity not bounded';END IF;
 IF has_table_privilege('status_reader_writer','platform_search.documents','SELECT') OR has_table_privilege('status_reader_writer','platform_search.reviewed_aliases','SELECT') OR has_table_privilege('pinu_identity_runtime','platform_search.reviewed_edges','UPDATE') OR NOT has_function_privilege('status_reader_writer','platform_search.lookup(text[],text,text,text,integer,integer)','EXECUTE') THEN RAISE EXCEPTION 'search role boundary';END IF;
 RAISE NOTICE 'PASS bounded database arguments and procedure-only read access';
END$$;
SET LOCAL ROLE status_reader_writer;
DO $$BEGIN
 IF (platform_search.lookup(ARRAY[]::text[],'all','all','latest',1,20)->>'total')::int<>2 THEN RAISE EXCEPTION 'real application role query mismatch';END IF;
 RAISE NOTICE 'PASS actual application role executes public search only';
END$$;
RESET ROLE;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN
 IF (SELECT count(*) FROM platform_search.documents)<>0 OR (SELECT count(*) FROM platform_search.reviewed_aliases)<>0 OR (SELECT count(*) FROM platform_search.reviewed_edges)<>0 OR (SELECT count(*) FROM platform_language.validation_entries)<>13000 OR (SELECT count(*) FROM platform_heritage.rights_records)<>3605 OR (SELECT count(*) FROM platform_content.documents)<>0 THEN RAISE EXCEPTION 'fixture transaction leaked';END IF;
 RAISE NOTICE 'PASS rollback removes every synthetic search fixture; actual public index remains empty';
END$$;
ROLLBACK;