-- eng-07-02 部落、圖層公開資料服務資料庫驗證（以套用遷移之資料庫擁有者角色執行）
-- 驗證：tribes/layers/audit 結構與白名單、核准門檻（未核准／未發布一律空集合）、
-- KNN 近傍排序、半徑與 bbox 過濾、查詢鍵白名單（未核准列舉被拒）、
-- 匿名與應用角色唯讀權限、稽核紀錄不可改刪。檔末顯式清理，非破壞。
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE items jsonb; n text; fn oid; denied boolean; v jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM platform_geo.tribes WHERE slug LIKE 'eng0702%')
  OR EXISTS(SELECT 1 FROM platform_geo.places WHERE name LIKE 'eng0702%')
  OR EXISTS(SELECT 1 FROM platform_geo.layers WHERE key LIKE 'eng0702%') THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 IF EXISTS(SELECT 1 FROM platform_geo.places WHERE visibility='public') THEN RAISE EXCEPTION 'unexpected public places baseline';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='postgis') THEN RAISE EXCEPTION 'postgis missing';END IF;
 fn:=to_regprocedure('platform_geo.public_read(jsonb)');
 IF fn IS NULL OR to_regclass('platform_geo.tribes') IS NULL OR to_regclass('platform_geo.layers') IS NULL
  OR to_regclass('platform_geo.audit') IS NULL THEN RAISE EXCEPTION 'migration 031 objects missing';END IF;
 RAISE NOTICE 'PASS tribes, layers, audit tables and public_read function present';

 -- 未核准部落：pending 與核准未發布 → 公開讀回空集合；核准且發布才可讀
 INSERT INTO platform_geo.tribes(slug,name_zh,name_tribal,center,source_license,source_ref) VALUES
  ('eng0702-pending','驗證未核准部落','Katratripulr',ST_SetSRID(ST_MakePoint(121.060,22.796),4326)::geography,'OGDL-1.0','fixture://eng0702/pending');
 INSERT INTO platform_geo.tribes(slug,name_zh,name_tribal,center,source_license,source_ref,approval_state) VALUES
  ('eng0702-nopub','驗證核准未發布部落',NULL,ST_SetSRID(ST_MakePoint(121.070,22.790),4326)::geography,'OGDL-1.0','fixture://eng0702/nopub','approved');
 INSERT INTO platform_geo.tribes(slug,name_zh,name_tribal,center,area,source_license,source_ref,approval_state,published_at) VALUES
  ('eng0702-pub','驗證核准發布部落','Puyuma',ST_SetSRID(ST_MakePoint(121.100,22.780),4326)::geography,
   ST_SetSRID(ST_GeomFromText('POLYGON((121.09 22.77,121.11 22.77,121.11 22.79,121.09 22.79,121.09 22.77))'),4326)::geography,
   'OGDL-1.0','fixture://eng0702/pub','approved',clock_timestamp());
 items:=platform_geo.public_read(jsonb_build_object('kind','tribes'));
 IF (SELECT count(*) FROM jsonb_array_elements(items) e WHERE e->>'slug'='eng0702-pub')<>1 THEN RAISE EXCEPTION 'approved tribe missing: %',items;END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'slug' IN ('eng0702-pending','eng0702-nopub')) THEN RAISE EXCEPTION 'unapproved tribe leaked';END IF;
 SELECT e INTO v FROM jsonb_array_elements(items) e WHERE e->>'slug'='eng0702-pub';
 IF (v->'center'->>0)::double precision<>121.100 OR (v->'center'->>1)::double precision<>22.780
  OR (v->>'sourceLicense')<>'OGDL-1.0' OR (v->>'nameTribal')<>'Puyuma'
  OR (v->'area'->>'type')<>'Polygon' THEN RAISE EXCEPTION 'tribe projection mismatch: %',v;END IF;
 RAISE NOTICE 'PASS approval gate: unapproved and unpublished tribes read back as empty, stored coordinates only';
 INSERT INTO platform_geo.tribes(slug,name_zh,center,source_license,source_ref,approval_state,published_at) VALUES
 ('eng0702-nearest','驗證最近核准部落',ST_SetSRID(ST_MakePoint(121.101,22.781),4326)::geography,'OGDL-1.0','fixture://eng0702/nearest','approved',clock_timestamp());
 items:=platform_geo.public_read('{"kind":"tribes","near":[121.101,22.781],"limit":1}'::jsonb);
 IF items->0->>'slug' IS DISTINCT FROM 'eng0702-nearest' THEN RAISE EXCEPTION 'tribe KNN limit mismatch'; END IF;
 items:=platform_geo.public_read('{"kind":"tribes","near":[121.101,22.781],"radius":30}'::jsonb);
 IF jsonb_array_length(items)<>1 OR items->0->>'slug' IS DISTINCT FROM 'eng0702-nearest' THEN RAISE EXCEPTION 'tribe radius mismatch'; END IF;
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{}'::jsonb); EXCEPTION WHEN invalid_parameter_value THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'missing kind accepted'; END IF;
 IF has_table_privilege('pinu_identity_runtime','platform_geo.tribes','UPDATE') OR has_table_privilege('pinu_identity_runtime','platform_geo.layers','UPDATE') OR has_table_privilege('pinu_identity_runtime','platform_geo.tribes','SELECT') THEN RAISE EXCEPTION 'runtime bypasses publication gate'; END IF;
 RAISE NOTICE 'PASS nearest before limit, tribe radius, missing kind and runtime publication boundary';


 -- 點位：KNN 近傍排序、半徑過濾、私有點位不公開、bbox 過濾、limit 上限
 INSERT INTO platform_geo.places(name,kind,tribe,geom,visibility) VALUES
  ('eng0702-near','landmark','Puyuma',ST_SetSRID(ST_MakePoint(121.101,22.781),4326)::geography,'public'),
  ('eng0702-mid','service',NULL,ST_SetSRID(ST_MakePoint(121.130,22.770),4326)::geography,'public'),
  ('eng0702-far','landmark',NULL,ST_SetSRID(ST_MakePoint(121.400,22.600),4326)::geography,'public'),
  ('eng0702-priv','landmark',NULL,ST_SetSRID(ST_MakePoint(121.102,22.782),4326)::geography,'private');
 items:=platform_geo.public_read(jsonb_build_object('kind','places','near',jsonb_build_array(121.100,22.780),'radius',2000));
 IF (SELECT count(*) FROM jsonb_array_elements(items) e)<>1 OR items->0->>'name'<>'eng0702-near' THEN RAISE EXCEPTION 'radius mismatch: %',items;END IF;
 IF (items->0->'point'->>0)::double precision<>121.101 OR (items->0->'point'->>1)::double precision<>22.781 THEN RAISE EXCEPTION 'fabricated coordinates: %',items;END IF;
 items:=platform_geo.public_read(jsonb_build_object('kind','places','near',jsonb_build_array(121.100,22.780),'limit',100));
 SELECT string_agg(e->>'name',',' ORDER BY ord) INTO n FROM jsonb_array_elements(items) WITH ORDINALITY t(e,ord)
  WHERE e->>'name' LIKE 'eng0702%';
 IF n<>'eng0702-near,eng0702-mid,eng0702-far' THEN RAISE EXCEPTION 'knn order mismatch: %',n;END IF;
 items:=platform_geo.public_read(jsonb_build_object('kind','places','near',jsonb_build_array(121.100,22.780),'limit',2));
 IF (SELECT count(*) FROM jsonb_array_elements(items) e WHERE e->>'name' LIKE 'eng0702%')<>2 THEN RAISE EXCEPTION 'limit mismatch: %',items;END IF;
 items:=platform_geo.public_read(jsonb_build_object('kind','places','bbox',jsonb_build_array(121.0,22.7,121.2,22.85)));
 SELECT string_agg(e->>'name',',' ORDER BY ord) INTO n FROM jsonb_array_elements(items) WITH ORDINALITY t(e,ord)
  WHERE e->>'name' LIKE 'eng0702%';
 IF n IS DISTINCT FROM 'eng0702-mid,eng0702-near' THEN RAISE EXCEPTION 'bbox mismatch: %',n;END IF;
 RAISE NOTICE 'PASS places KNN ordering, radius, limit, bbox and privacy gate';

 -- 圖層：visible 閘門，bounds 以 GeoJSON 輸出，圖例來源保留
 INSERT INTO platform_geo.layers(key,label,kind,visible,bounds,legend_source) VALUES
  ('eng0702-visible','驗證圖層','base',true,
   ST_SetSRID(ST_GeomFromText('POLYGON((121.0 22.7,121.2 22.7,121.2 22.85,121.0 22.85,121.0 22.7))'),4326)::geography,'fixture://eng0702/legend'),
  ('eng0702-hidden','隱藏圖層','overlay',false,NULL,NULL);
 items:=platform_geo.public_read(jsonb_build_object('kind','layers'));
 IF (SELECT count(*) FROM jsonb_array_elements(items) e WHERE e->>'key'='eng0702-visible')<>1
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'key'='eng0702-hidden')
  OR (SELECT e->'bounds'->>'type' FROM jsonb_array_elements(items) e WHERE e->>'key'='eng0702-visible')<>'Polygon' THEN RAISE EXCEPTION 'layers mismatch: %',items;END IF;
 RAISE NOTICE 'PASS layers visibility gate with GeoJSON bounds and legend source';

 -- 查詢文件白名單：未知 kind／未知鍵（未核准列舉嘗試）／無 near 的 radius／逾限 limit 全部拒絕
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{"kind":"bogus"}'::jsonb);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'unknown kind accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{"kind":"tribes","approval_state":"pending"}'::jsonb);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'pending enumeration accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{"kind":"tribes","approvalState":"pending"}'::jsonb);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'approvalState enumeration accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{"kind":"places","radius":2000}'::jsonb);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'radius without near accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{"kind":"tribes","limit":201}'::jsonb);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'oversized limit accepted';END IF;
 denied:=false;
 BEGIN PERFORM platform_geo.public_read('{"kind":"layers","near":[121.1,22.78]}'::jsonb);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'spatial query on layers accepted';END IF;
 RAISE NOTICE 'PASS query whitelist rejects unknown kind, unapproved enumeration and malformed limits';

 -- 稽核白名單：action 枚舉即白名單，紀錄僅插入、不可更新或刪除
 denied:=false;
 BEGIN INSERT INTO platform_geo.audit(action,target) VALUES('bogus_action','eng0702-pub');EXCEPTION WHEN check_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'audit action outside whitelist accepted';END IF;
 INSERT INTO platform_geo.audit(action,target) VALUES('tribe_approve','eng0702-pub');
 denied:=false;
 BEGIN UPDATE platform_geo.audit SET target='eng0702-tamper' WHERE target='eng0702-pub';EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'audit update accepted';END IF;
 denied:=false;
 BEGIN DELETE FROM platform_geo.audit WHERE target='eng0702-pub';EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'audit delete accepted';END IF;
 RAISE NOTICE 'PASS audit whitelist and immutable audit records';

 -- 匿名／應用角色：可執行 public_read、不可直接列舉表（未核准資料不可達）
 IF NOT has_function_privilege('status_reader_writer',fn,'EXECUTE') THEN RAISE EXCEPTION 'app role lacks execute';END IF;
 IF NOT has_function_privilege('pinu_identity_runtime',fn,'EXECUTE') THEN RAISE EXCEPTION 'runtime role lacks execute';END IF;
 IF EXISTS(SELECT 1 FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid=fn)) WHERE grantee=0) THEN RAISE EXCEPTION 'public execute granted';END IF;
 IF has_table_privilege('status_reader_writer','platform_geo.tribes','SELECT')
  OR has_table_privilege('status_reader_writer','platform_geo.layers','SELECT')
  OR has_table_privilege('status_reader_writer','platform_geo.places','SELECT') THEN RAISE EXCEPTION 'app role reads geo tables directly';END IF;
 SET LOCAL ROLE status_reader_writer;
 items:=platform_geo.public_read(jsonb_build_object('kind','tribes'));
 IF (SELECT count(*) FROM jsonb_array_elements(items) e WHERE e->>'slug'='eng0702-pub')<>1 THEN RAISE EXCEPTION 'app role public_read mismatch';END IF;
 denied:=false;
 BEGIN PERFORM 1 FROM platform_geo.tribes LIMIT 1;EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 RESET ROLE;
 IF NOT denied THEN RAISE EXCEPTION 'direct table enumeration not denied';END IF;
 RAISE NOTICE 'PASS anonymous app role reads via public_read only, direct enumeration denied';

 -- 顯式清理（稽核列以停用觸發器移除，驗證後即恢復不可變保護）
 ALTER TABLE platform_geo.audit DISABLE TRIGGER geo_audit_immutable;
 DELETE FROM platform_geo.audit WHERE target='eng0702-pub';
 ALTER TABLE platform_geo.audit ENABLE TRIGGER geo_audit_immutable;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='platform_geo.audit'::regclass AND tgname='geo_audit_immutable' AND tgenabled='O') THEN RAISE EXCEPTION 'audit trigger not restored';END IF;
 DELETE FROM platform_geo.places WHERE name LIKE 'eng0702%';
 DELETE FROM platform_geo.layers WHERE key LIKE 'eng0702%';
 DELETE FROM platform_geo.tribes WHERE slug LIKE 'eng0702%';
END $$;
COMMIT;
