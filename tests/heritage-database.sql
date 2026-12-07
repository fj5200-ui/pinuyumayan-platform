BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE sid text:=repeat('a',64); rid text:=repeat('b',64); pending text:=repeat('c',64); n jsonb;
 precise text:=repeat('1',64); approx text:=repeat('2',64); content text:=repeat('3',64); restricted text:=repeat('4',64); hidden text:=repeat('5',64); pending_id text:=repeat('6',64); future_id text:=repeat('7',64); t timestamptz:=statement_timestamp(); denied boolean;
BEGIN
 IF (SELECT count(*) FROM platform_heritage.rights_records)<>3605 OR (SELECT count(*) FROM platform_heritage.public_items)<>0 THEN RAISE EXCEPTION 'unexpected intake baseline';END IF;
 IF EXISTS(SELECT 1 FROM platform_heritage.rights_records WHERE rights_state<>'pending' OR culture_state<>'pending' OR source_checked OR conditions_checked) THEN RAISE EXCEPTION 'research unexpectedly approved';END IF;
 RAISE NOTICE 'PASS 3605 adopted rights records remain pending and isolated';
 INSERT INTO platform_heritage.research_batches(id,source_commit,source_sha256,receipt) VALUES('r09-rollback-fixture',repeat('a',40),repeat('b',64),'{"scope":"rollback-only"}');
 INSERT INTO platform_heritage.source_records(id,batch_id,domain,source_key,title,provider,source_uri,declared_license,declared_license_uri,source_payload) VALUES(sid,'r09-rollback-fixture','gis','fixture','Rollback fixture','Fixture','https://example.com/source','OGDL-1.0','https://data.gov.tw/license','{"privateFixtureOnly":"not public"}');
 INSERT INTO platform_heritage.rights_records(id,source_id,record_key,unit,label_raw,license_code,label_state,location_rights,content_rights,media_rights,culture_conditions,spatial_quality,upstream_decision,upstream_payload) VALUES
 (rid,sid,'approved-test','fixture','OGDL-1.0','OGDL-1.0','reported','test','test','test','test','test','hold','{"privateFixtureOnly":"not public"}'),
 (pending,sid,'pending-test','fixture','OGDL-1.0','UNKNOWN','reported','test','test','test','test','test','hold','{}');
 denied:=false;
 BEGIN UPDATE platform_heritage.rights_records SET rights_state='approved' WHERE id=rid;EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'label-only approval allowed';END IF;
 denied:=false;
 BEGIN UPDATE platform_heritage.rights_records SET culture_state='approved' WHERE id=rid;EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'culture approval lacked evidence';END IF;
 RAISE NOTICE 'PASS source label and culture evidence cannot be substituted for approval';
 n:=jsonb_build_object('code','OGDL-1.0','rawLabel','OGDL-1.0','version','1.0','officialUri','https://data.gov.tw/license','labelState','verified','sourceTitle','Fixture only','sourceUri','https://example.com/source','provider','Fixture','creator',NULL,'rightsHolder',NULL,'attribution','Rollback fixture','sourceVersion','fixture-v1','adaptation','none','modificationNote',NULL,'rightsState','approved','cultureState','approved','sourceChecked',true,'conditionsChecked',true,'markerVerified',false,'privateFixtureOnly','not public');
 UPDATE platform_heritage.rights_records SET rights_state='approved',culture_state='approved',label_state='verified',source_checked=true,conditions_checked=true,rights_evidence='test-only fixture',culture_evidence='test-only fixture',notice=n WHERE id=rid;
 INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,public_area,private_geom,public_geom,spatial_approved,spatial_evidence,effective_at) VALUES
 (precise,1,rid,'places','Synthetic rollback precision','facility','Fixture only','precise','Test area',ST_SetSRID(ST_MakePoint(120,20),4326),ST_SetSRID(ST_MakePoint(121,21),4326),true,'test only',t-interval '1 hour'),
 (approx,1,rid,'places','Synthetic rollback approximate','village','Fixture only','approximate','Test administrative area',ST_SetSRID(ST_MakePoint(120,20),4326),NULL,false,NULL,t-interval '1 hour'),
 (content,1,rid,'places','Synthetic rollback content','historic','Fixture only','content','Private label',ST_SetSRID(ST_MakePoint(120,20),4326),NULL,false,NULL,t-interval '1 hour'),
 (restricted,1,rid,'places','Synthetic rollback restricted','landmark','Fixture only','restricted','Private label',ST_SetSRID(ST_MakePoint(120,20),4326),NULL,false,NULL,t-interval '1 hour'),
 (hidden,1,rid,'places','Synthetic rollback private','landmark','Fixture only','private','Private label',ST_SetSRID(ST_MakePoint(120,20),4326),NULL,false,NULL,t-interval '1 hour'),
 (pending_id,1,pending,'culture','Synthetic rollback pending','history','Fixture only','content',NULL,NULL,NULL,false,NULL,t-interval '1 hour'),
 (future_id,1,rid,'culture','Synthetic rollback future','history','Fixture only','content',NULL,NULL,NULL,false,NULL,t+interval '1 hour');
 IF (SELECT count(*) FROM platform_heritage.public_items)<>3 OR NOT EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=precise AND point='[121,21]'::jsonb) THEN RAISE EXCEPTION 'precise view mismatch';END IF;
 RAISE NOTICE 'PASS precise projection returns explicitly approved PostGIS point, not private geometry';
 IF NOT EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=approx AND point='null'::jsonb AND area='Test administrative area') OR NOT EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=content AND point='null'::jsonb AND area IS NULL) THEN RAISE EXCEPTION 'approximate or content projection leaked';END IF;
 RAISE NOTICE 'PASS approximate and content-only projection withholds coordinates and private area';
 IF EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id IN (restricted,hidden,pending_id,future_id)) THEN RAISE EXCEPTION 'nonpublic record leaked';END IF;
 RAISE NOTICE 'PASS restricted/private/pending/future records excluded';
 IF EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE rights?'privateFixtureOnly') THEN RAISE EXCEPTION 'raw rights fields leaked';END IF;
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='platform_heritage' AND table_name='public_items' AND column_name IN ('private_geom','source_payload','upstream_payload','rights_evidence','culture_evidence')) THEN RAISE EXCEPTION 'private column leaked';END IF;
 RAISE NOTICE 'PASS public projection excludes raw payload, private geometry and approval evidence';
 denied:=false;
 BEGIN INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,public_geom,effective_at) VALUES(repeat('8',64),1,rid,'places','Synthetic invalid','facility','Fixture only','precise',ST_SetSRID(ST_MakePoint(121,21),4326),t);EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'unapproved spatial geometry admitted';END IF;
 RAISE NOTICE 'PASS precise coordinates require separate spatial evidence';
 INSERT INTO platform_heritage.publication_versions(id,revision,rights_id,kind,title,category,summary,visibility,public_area,effective_at) VALUES(approx,2,rid,'places','Synthetic newer','village','Fixture only','approximate','Test newer',t-interval '1 minute');
 IF NOT EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=approx AND title='Synthetic newer') THEN RAISE EXCEPTION 'latest eligible version mismatch';END IF;
 UPDATE platform_heritage.publication_versions SET withdrawn_at=t WHERE id=approx AND revision=2;
 IF EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=approx) THEN RAISE EXCEPTION 'withdrawal resurrected old version';END IF;
 RAISE NOTICE 'PASS withdrawn latest version never restores older public record';
 denied:=false;BEGIN UPDATE platform_heritage.source_records SET title='changed' WHERE id=sid;EXCEPTION WHEN raise_exception THEN denied:=true;END;IF NOT denied THEN RAISE EXCEPTION 'source mutated';END IF;
 denied:=false;BEGIN UPDATE platform_heritage.publication_versions SET title='changed' WHERE id=precise;EXCEPTION WHEN raise_exception THEN denied:=true;END;IF NOT denied THEN RAISE EXCEPTION 'publication history mutated';END IF;
 RAISE NOTICE 'PASS immutable imported source and publication versions';
 IF has_table_privilege('status_reader_writer','platform_heritage.source_records','SELECT') OR has_table_privilege('status_reader_writer','platform_heritage.rights_records','SELECT') OR has_table_privilege('status_reader_writer','platform_heritage.publication_versions','SELECT') OR NOT has_table_privilege('status_reader_writer','platform_heritage.public_items','SELECT') OR has_table_privilege('pinu_identity_runtime','platform_heritage.rights_records','UPDATE') THEN RAISE EXCEPTION 'role boundary mismatch';END IF;
 RAISE NOTICE 'PASS least privilege: public read only, no direct private rights or geometry access';
END$$;
SET LOCAL ROLE status_reader_writer;
DO $$BEGIN IF (SELECT count(*) FROM platform_heritage.public_items)<>2 THEN RAISE EXCEPTION 'app role projection count';END IF;RAISE NOTICE 'PASS actual application role reads only permitted public projection';END$$;
RESET ROLE;
DO $$BEGIN UPDATE platform_heritage.rights_records SET culture_state='denied' WHERE id=repeat('b',64);IF EXISTS(SELECT 1 FROM platform_heritage.public_items) THEN RAISE EXCEPTION 'rights revocation not enforced';END IF;RAISE NOTICE 'PASS cultural revocation immediately removes all linked public records';END$$;
ROLLBACK;
BEGIN READ ONLY;
DO $$BEGIN IF (SELECT count(*) FROM platform_heritage.research_batches)<>2 OR (SELECT count(*) FROM platform_heritage.source_records)<>47 OR (SELECT count(*) FROM platform_heritage.rights_records)<>3605 OR (SELECT count(*) FROM platform_heritage.publication_versions)<>0 OR (SELECT count(*) FROM platform_heritage.public_items)<>0 THEN RAISE EXCEPTION 'fixture leaked';END IF;RAISE NOTICE 'PASS rollback removes all synthetic records; actual publication count zero';END$$;
ROLLBACK;