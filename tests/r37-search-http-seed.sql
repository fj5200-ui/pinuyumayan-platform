-- All six current search projections, synthetic fixtures, disposable database only.
\if :{?pinu_disposable_search_fixture}
BEGIN;
\else
\quit 3
\endif
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE
 n uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); draft_id uuid:=gen_random_uuid(); future_id uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); publisher uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); t timestamptz:=statement_timestamp();
 sid text:=repeat('a',64);rid text:=repeat('b',64);culture text:=repeat('c',64);place text:=repeat('d',64);private_place text:=repeat('e',64);
 ls1 text:=repeat('1',64);ls2 text:=repeat('2',64);l1 text:=repeat('3',64);l2 text:=repeat('4',64);lp text:=repeat('5',64);
 news jsonb; ev jsonb; kn jsonb; notice jsonb; j jsonb; j2 jsonb; denied boolean;
BEGIN
 IF EXISTS(SELECT 1 FROM platform_search.documents) OR EXISTS(SELECT 1 FROM platform_content.documents) OR EXISTS(SELECT 1 FROM platform_heritage.rights_records) OR EXISTS(SELECT 1 FROM platform_language.entries) THEN RAISE EXCEPTION 'requires empty disposable fixture database';END IF;
 INSERT INTO identity.accounts(id,identifier,display_name,password_hash) VALUES(a,'r37-editor@validation.invalid','R37 editor','unusable-fixture'),(reviewer,'r37-reviewer@validation.invalid','R37 reviewer','unusable-fixture'),(publisher,'r37-publisher@validation.invalid','R37 publisher','unusable-fixture');
 RAISE NOTICE 'PASS empty disposable search database';
 news:=jsonb_build_object('title','隔離檢索詞','indigenousTitle','','summary','交易測試摘要','blocks',jsonb_build_array(jsonb_build_object('type','paragraph','text','正文唯一識別 %_ 以及多詞檢索測試')),'category','platform','publisher','隔離測試','villageLabel','','tags',jsonb_build_array('test'),'sourceName','交易測試','sourceUrl',NULL,'license','測試限定','featured',NULL,'announcement',NULL,'event',NULL,'relatedEventId',e::text);
 ev:=news||jsonb_build_object('title','隔離活動','summary','包含隔離檢索詞的測試摘要','category','culture','relatedEventId',NULL,'event',jsonb_build_object('dateState','pending','startsAt',NULL,'endsAt',NULL,'allDay',false,'override','none','organizer','交易測試','place',NULL,'locationVisibility','withheld','participation','public','participationNotes','','recordingNotes','','registrationMode','unconfigured','registrationUrl',NULL,'registrationOpensAt',NULL,'registrationClosesAt',NULL),'blocks',jsonb_build_array(jsonb_build_object('type','paragraph','text','交易測試活動正文')));
 INSERT INTO platform_content.documents(id,kind,slug,owner_id,state,version,revision,reviewer_id) VALUES(n,'news','r10-transaction-news',a,'published',1,1,reviewer),(e,'events','r10-transaction-event',a,'published',1,1,reviewer),(draft_id,'news','r10-transaction-draft',a,'draft',1,1,NULL),(future_id,'news','r10-transaction-future',a,'scheduled',1,1,reviewer);
 INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(n,'news',1,news,a),(e,'events',1,ev,a),(draft_id,'news',1,jsonb_set(news,'{title}','"禁止索引草稿"'),a),(future_id,'news',1,jsonb_set(news,'{title}','"禁止索引未到期排程"'),a);
 INSERT INTO platform_content.publications(document_id,revision,reviewer_id,publisher_id,rights_evidence,culture_evidence,effective_at) VALUES(n,1,reviewer,publisher,'fixture only','fixture only',t-interval '1 hour'),(e,1,reviewer,publisher,'fixture only','fixture only',t-interval '2 hours'),(future_id,1,reviewer,publisher,'fixture only','fixture only',t+interval '1 hour');
 kn:=(news-'relatedEventId')||jsonb_build_object('title','隔離知識說明','summary','交易測試知識摘要','blocks',jsonb_build_array(jsonb_build_object('type','paragraph','text','知識檢索正文')),'tags','[]'::jsonb,'relatedEventId',NULL,'knowledge',jsonb_build_object('format','guide','functions','["support"]'::jsonb,'problemTypes','["how-to"]'::jsonb,'keywords','["操作知識"]'::jsonb,'synonyms','["知識別名"]'::jsonb,'appliesToVersion','V2.9','relatedIds','[]'::jsonb,'sectionIds','["section-body"]'::jsonb));
 INSERT INTO platform_content.documents(id,kind,slug,owner_id,state,version,revision,reviewer_id) VALUES(k,'knowledge','r37-knowledge-guide',a,'published',1,1,reviewer),(k2,'knowledge','r37-knowledge-faq',a,'published',1,1,reviewer);
 INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(k,'knowledge',1,kn,a),(k2,'knowledge',1,jsonb_set(jsonb_set(jsonb_set(jsonb_set(kn,'{title}','"隔離知識關聯"'),'{knowledge,relatedIds}',jsonb_build_array(k::text)),'{category}','"account"'),'{knowledge,functions}','["login"]'),a);
 INSERT INTO platform_content.publications(document_id,revision,reviewer_id,publisher_id,rights_evidence,culture_evidence,effective_at) VALUES(k,1,reviewer,publisher,'fixture only','fixture only',t-interval '7 hours'),(k2,1,reviewer,publisher,'fixture only','fixture only',t-interval '8 hours');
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
END$$;
COMMIT;
