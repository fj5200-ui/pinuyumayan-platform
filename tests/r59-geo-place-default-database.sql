-- Run exclusively on a disposable migrated database.
BEGIN;
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE p uuid; q uuid; items jsonb; v text; denied boolean; priv text;
BEGIN
 IF EXISTS(SELECT 1 FROM platform_geo.places WHERE name LIKE 'r59-fixture-%') THEN RAISE EXCEPTION 'fixture baseline mismatch'; END IF;
 INSERT INTO platform_geo.places(name,kind,geom)
 VALUES ('r59-fixture-private-default','landmark',public.ST_SetSRID(public.ST_MakePoint(121.101,22.781),4326)::public.geography)
 RETURNING id,visibility INTO p,v;
 IF v IS DISTINCT FROM 'private' THEN RAISE EXCEPTION 'omitted visibility defaults to %',v; END IF;
 items:=platform_geo.public_read('{"kind":"places"}'::jsonb);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'id'=p::text) THEN RAISE EXCEPTION 'default place publicly visible'; END IF;
 RAISE NOTICE 'PASS omitted visibility stays private and excluded';
 INSERT INTO platform_geo.places(name,kind,geom,visibility)
 VALUES ('r59-fixture-explicit-public','service',public.ST_SetSRID(public.ST_MakePoint(121.102,22.782),4326)::public.geography,'public')
 RETURNING id INTO q;
 SET LOCAL ROLE pinu_identity_runtime;
 items:=platform_geo.public_read('{"kind":"places","near":[121.102,22.782],"radius":20}'::jsonb);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'id'=q::text) THEN RAISE EXCEPTION 'explicit public place missing'; END IF;
 denied:=false;
 BEGIN PERFORM 1 FROM platform_geo.places WHERE id=p; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'runtime direct read accepted'; END IF;
 denied:=false;
 BEGIN UPDATE platform_geo.places SET visibility='public' WHERE id=p; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'runtime direct publication accepted'; END IF;
 RESET ROLE;
 FOREACH priv IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
  IF has_table_privilege('pinu_identity_runtime','platform_geo.places',priv) OR has_table_privilege('status_reader_writer','platform_geo.places',priv) THEN RAISE EXCEPTION 'direct place privilege: %',priv; END IF;
 END LOOP;
 RAISE NOTICE 'PASS explicit published projection remains readable through controlled function only';
 RAISE NOTICE 'PASS runtime direct reads, publication and table privileges denied';
END $$;
ROLLBACK;
