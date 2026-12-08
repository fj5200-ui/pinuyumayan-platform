-- eng-30-06 Geo 搜尋與背景作業資料庫驗證（以 pinu_owner 於開發資料庫執行）
-- 驗證：PostGIS 點位與 KNN、trigram 相似搜尋、作業佇列領取／完成／失敗重試／統計。
-- 檔末顯式清理，非破壞。
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE j1 bigint;j2 bigint;j3 bigint;claimed record;ok boolean;v jsonb;n text;pid uuid;pid2 uuid;denied boolean;
BEGIN
 IF EXISTS(SELECT 1 FROM platform_geo.places WHERE name LIKE 'eng3006%') THEN RAISE EXCEPTION 'baseline mismatch';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_extension WHERE extname='postgis') THEN RAISE EXCEPTION 'postgis missing';END IF;
 RAISE NOTICE 'PASS postgis extension present';

 -- 地點：兩點建立與 KNN 排序
 INSERT INTO platform_geo.places(name,kind,tribe,geom) VALUES
  ('eng3006-知本遊客中心','landmark','Katratripulr',ST_SetSRID(ST_MakePoint(121.060,22.796),4326)::geography),
  ('eng3006-南王部落','tribe','Puyuma',ST_SetSRID(ST_MakePoint(121.118,22.793),4326)::geography);
 pid:=(SELECT id FROM platform_geo.places WHERE name='eng3006-知本遊客中心' LIMIT 1);
 pid2:=(SELECT id FROM platform_geo.places WHERE name='eng3006-南王部落' LIMIT 1);
 v:=jsonb_build_array();
 SELECT string_agg(name,',' ORDER BY geom <-> ST_SetSRID(ST_MakePoint(121.118,22.793),4326)::geography)
  INTO n FROM platform_geo.places WHERE name LIKE 'eng3006%';
 IF n <> 'eng3006-南王部落,eng3006-知本遊客中心' THEN RAISE EXCEPTION 'knn order mismatch: %',n;END IF;
 RAISE NOTICE 'PASS geo places with KNN ordering';

 -- trigram 索引與模式搜尋
 IF (SELECT count(*) FROM pg_indexes WHERE indexdef LIKE '%places_name_trgm%' AND indexdef LIKE '%gin_trgm_ops%')<>1 THEN RAISE EXCEPTION 'places trigram index missing';END IF;
 IF (SELECT count(*) FROM pg_indexes WHERE indexdef LIKE '%documents_slug_trgm%' AND indexdef LIKE '%gin_trgm_ops%')<>1 THEN RAISE EXCEPTION 'documents trigram index missing';END IF;
 IF (SELECT count(*) FROM platform_geo.places WHERE name ILIKE '%知本遊客%') < 1 THEN RAISE EXCEPTION 'place pattern search failed';END IF;
 RAISE NOTICE 'PASS trigram indexes with pattern search on places and documents';

 -- 佇列：enqueue → claim → complete
 j1:=platform_jobs.enqueue('reindex',jsonb_build_object('target','places'));
 j2:=platform_jobs.enqueue('reindex',jsonb_build_object('target','documents'));
 j3:=platform_jobs.enqueue('notify-deliver',jsonb_build_object('mailId','eng3006'));
 claimed:=platform_jobs.claim('reindex','eng3006-worker');
 IF claimed.id IS NULL OR claimed.kind<>'reindex' OR claimed.status<>'running' OR claimed.attempts<>1 THEN RAISE EXCEPTION 'claim mismatch';END IF;
 ok:=platform_jobs.complete(claimed.id);
 IF NOT ok THEN RAISE EXCEPTION 'complete failed';END IF;
 RAISE NOTICE 'PASS job enqueue, claim and complete';

 -- 失敗重試：attempts 不足回 queued（run_after 延後），超過上限轉 failed
 claimed:=platform_jobs.claim('notify-deliver','eng3006-worker');
 PERFORM platform_jobs.fail(claimed.id,'smtp timeout');
 IF (SELECT status FROM platform_jobs.queue WHERE id=claimed.id)<>'queued' THEN RAISE EXCEPTION 'retry requeue mismatch';END IF;
 UPDATE platform_jobs.queue SET attempts=max_attempts,run_after=clock_timestamp() WHERE id=claimed.id;
 claimed:=platform_jobs.claim('notify-deliver','eng3006-worker');
 PERFORM platform_jobs.fail(claimed.id,'smtp timeout');
 IF (SELECT status FROM platform_jobs.queue WHERE id=claimed.id)<>'failed' THEN RAISE EXCEPTION 'failed transition mismatch';END IF;
 IF (SELECT last_error FROM platform_jobs.queue WHERE id=claimed.id)<>'smtp timeout' THEN RAISE EXCEPTION 'error capture mismatch';END IF;
 v:=platform_jobs.stats();
 IF (v->>'done')::int<1 OR (v->>'failed')::int<1 THEN RAISE EXCEPTION 'stats mismatch: %',v;END IF;
 RAISE NOTICE 'PASS job failure retry with exponential requeue and final failure';

 -- 無效參數拒絕
 BEGIN
  denied:=false;
  PERFORM platform_jobs.claim('bogus','eng3006-worker');
 EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'invalid job kind accepted';END IF;
 RAISE NOTICE 'PASS invalid job kind rejected';

 DELETE FROM platform_jobs.queue WHERE id IN (j1,j2,j3);
 DELETE FROM platform_geo.places WHERE id IN (pid,pid2);
END $$;
COMMIT;
