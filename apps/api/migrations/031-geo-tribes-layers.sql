-- eng-07-02 PostGIS 部落、圖層公開資料服務
-- 1) platform_geo.tribes：部落 slug、中／族語名、中心點、範圍、來源權利、核准狀態
-- 2) platform_geo.layers：圖層 key、標籤、種類、可見性、位置限制與圖例來源
-- 3) platform_geo.audit：核准／發布動作白名單稽核（僅插入，不可改刪）
-- 4) platform_geo.public_read(jsonb)：唯讀公開投影——
--    僅回「核准且已發布」的部落、公開點位與可見圖層；未核准一律空集合。
--    紅線：座標僅來自已儲存幾何（不造假座標）；核准門檻只看 approval_state/published_at，
--    不得從來源授權（source_license）推斷核准；匿名可讀公開集合，但無法列舉未核准資料。
BEGIN;

CREATE TABLE IF NOT EXISTS platform_geo.tribes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slug text NOT NULL UNIQUE CHECK(slug ~ '^[a-z][a-z0-9-]{1,62}[a-z0-9]$'),
 name_zh text NOT NULL CHECK(length(name_zh) BETWEEN 1 AND 120),
 name_tribal text CHECK(name_tribal IS NULL OR length(name_tribal) BETWEEN 1 AND 160),
 center geography(Point,4326) NOT NULL,
 area geography(Polygon,4326) CHECK(area IS NULL OR public.ST_IsValid(area::public.geometry)),
 source_license text NOT NULL CHECK(length(source_license) BETWEEN 1 AND 120),
 source_ref text NOT NULL CHECK(length(source_ref) BETWEEN 1 AND 500),
 approval_state text NOT NULL DEFAULT 'pending' CHECK(approval_state IN ('pending','approved')),
 published_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS tribes_center_gist ON platform_geo.tribes USING GIST(center);
CREATE INDEX IF NOT EXISTS tribes_area_gist ON platform_geo.tribes USING GIST(area);
CREATE INDEX IF NOT EXISTS tribes_public_slug ON platform_geo.tribes(slug)
 WHERE approval_state='approved' AND published_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS platform_geo.layers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 key text NOT NULL UNIQUE CHECK(key ~ '^[a-z][a-z0-9-]{1,62}[a-z0-9]$'),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK(kind IN ('base','overlay')),
 visible boolean NOT NULL DEFAULT false,
 bounds geography(Polygon,4326) CHECK(bounds IS NULL OR public.ST_IsValid(bounds::public.geometry)),
 legend_source text CHECK(legend_source IS NULL OR length(legend_source) BETWEEN 1 AND 500),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 核准與發布動作的稽核白名單：action 枚舉即白名單，紀錄僅插入、不可更新或刪除。
CREATE TABLE IF NOT EXISTS platform_geo.audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 action text NOT NULL CHECK(action IN (
  'tribe_approve','tribe_revoke','tribe_publish','tribe_unpublish',
  'layer_publish','layer_hide','place_publish','place_hide')),
 target text NOT NULL CHECK(length(target) BETWEEN 1 AND 160),
 actor uuid REFERENCES identity.accounts(id),
 request_id text CHECK(request_id IS NULL OR length(request_id) BETWEEN 1 AND 128),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER geo_audit_immutable BEFORE UPDATE OR DELETE ON platform_geo.audit
 FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();

-- 公開讀取：安全定義器唯讀投影，查詢文件鍵值白名單（未知鍵即拒）。
-- 未核准部落（pending 或未發布）永不回傳；私有點位與隱藏圖層同理。
CREATE OR REPLACE FUNCTION platform_geo.public_read(p_query jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 v_kind text; v_near double precision[]; v_radius double precision; v_bbox double precision[];
 v_limit integer; v_point public.geography; v_envelope public.geometry; v_items jsonb;
BEGIN
 IF p_query IS NULL OR pg_catalog.jsonb_typeof(p_query) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='query must be a jsonb object';END IF;
 IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_object_keys(p_query) AS k(key)
  WHERE k.key NOT IN ('kind','near','radius','bbox','limit')) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='unknown query key';END IF;
 v_kind:=p_query->>'kind';
 IF v_kind NOT IN ('tribes','places','layers') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='unknown kind';END IF;
 IF v_kind='layers' AND (p_query ? 'near' OR p_query ? 'radius' OR p_query ? 'bbox') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='layers carry no coordinates';END IF;
 IF p_query ? 'near' THEN
  IF pg_catalog.jsonb_typeof(p_query->'near') IS DISTINCT FROM 'array'
   OR pg_catalog.jsonb_array_length(p_query->'near')<>2 THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='near must be [lng,lat]';END IF;
  v_near:=ARRAY[(p_query->'near'->>0)::double precision,(p_query->'near'->>1)::double precision];
  IF v_near[1] IS NULL OR v_near[2] IS NULL
   OR v_near[1] NOT BETWEEN -180 AND 180 OR v_near[2] NOT BETWEEN -90 AND 90 THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='near out of range';END IF;
 END IF;
 IF p_query ? 'radius' THEN
  IF v_near IS NULL OR (p_query->>'radius') IS NULL OR (p_query->>'radius') !~ '^[0-9]{1,6}$' THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='radius requires near and 0..999999';END IF;
  v_radius:=(p_query->>'radius')::double precision;
  IF v_radius<1 OR v_radius>100000 THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='radius out of range';END IF;
 END IF;
 IF p_query ? 'bbox' THEN
  IF pg_catalog.jsonb_typeof(p_query->'bbox') IS DISTINCT FROM 'array'
   OR pg_catalog.jsonb_array_length(p_query->'bbox')<>4 THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='bbox must be [west,south,east,north]';END IF;
  v_bbox:=ARRAY[(p_query->'bbox'->>0)::double precision,(p_query->'bbox'->>1)::double precision,
   (p_query->'bbox'->>2)::double precision,(p_query->'bbox'->>3)::double precision];
  IF v_bbox[1] IS NULL OR v_bbox[2] IS NULL OR v_bbox[3] IS NULL OR v_bbox[4] IS NULL
   OR v_bbox[1] NOT BETWEEN -180 AND 180 OR v_bbox[3] NOT BETWEEN -180 AND 180
   OR v_bbox[2] NOT BETWEEN -90 AND 90 OR v_bbox[4] NOT BETWEEN -90 AND 90
   OR v_bbox[1]>=v_bbox[3] OR v_bbox[2]>=v_bbox[4] THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='bbox out of range';END IF;
 END IF;
 IF p_query ? 'limit' THEN
  IF (p_query->>'limit') IS NULL OR (p_query->>'limit') !~ '^[1-9][0-9]{0,2}$' THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid limit';END IF;
  v_limit:=(p_query->>'limit')::integer;
  IF v_limit>200 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='limit out of range';END IF;
 ELSE v_limit:=50;END IF;
 IF v_near IS NOT NULL THEN
  v_point:=public.ST_SetSRID(public.ST_MakePoint(v_near[1],v_near[2]),4326)::public.geography;
 END IF;
 IF v_bbox IS NOT NULL THEN
  v_envelope:=public.ST_MakeEnvelope(v_bbox[1],v_bbox[2],v_bbox[3],v_bbox[4],4326);
 END IF;
 IF v_kind='tribes' THEN
  SELECT pg_catalog.jsonb_agg(s.item ORDER BY s.dist,s.slug) INTO v_items FROM (
   SELECT pg_catalog.jsonb_build_object(
     'slug',t.slug,'nameZh',t.name_zh,'nameTribal',t.name_tribal,
     'center',pg_catalog.jsonb_build_array(
      public.ST_X(t.center::public.geometry),public.ST_Y(t.center::public.geometry)),
     'area',CASE WHEN t.area IS NULL THEN NULL
      ELSE public.ST_AsGeoJSON(t.area::public.geometry)::jsonb END,
     'sourceLicense',t.source_license,'sourceRef',t.source_ref) AS item,
    CASE WHEN v_point IS NULL THEN NULL ELSE t.center OPERATOR(public.<->) v_point END AS dist,t.slug
   FROM platform_geo.tribes t
   WHERE t.approval_state='approved' AND t.published_at IS NOT NULL
    AND (v_envelope IS NULL OR public.ST_Intersects(t.center,v_envelope::public.geography))
   LIMIT v_limit) s;
 ELSIF v_kind='places' THEN
  SELECT pg_catalog.jsonb_agg(s.item ORDER BY s.dist,s.name,s.id) INTO v_items FROM (
   SELECT pg_catalog.jsonb_build_object(
     'id',p.id,'name',p.name,'kind',p.kind,'tribe',p.tribe,
     'point',pg_catalog.jsonb_build_array(
      public.ST_X(p.geom::public.geometry),public.ST_Y(p.geom::public.geometry))) AS item,
    CASE WHEN v_point IS NULL THEN NULL ELSE p.geom OPERATOR(public.<->) v_point END AS dist,p.name,p.id
   FROM platform_geo.places p
   WHERE p.visibility='public'
    AND (v_envelope IS NULL OR public.ST_Intersects(p.geom,v_envelope::public.geography))
    AND (v_radius IS NULL OR v_point IS NULL OR public.ST_DWithin(p.geom,v_point,v_radius))
   LIMIT v_limit) s;
 ELSE
  SELECT pg_catalog.jsonb_agg(s.item ORDER BY s.key) INTO v_items FROM (
   SELECT pg_catalog.jsonb_build_object(
     'key',l.key,'label',l.label,'kind',l.kind,
     'bounds',CASE WHEN l.bounds IS NULL THEN NULL
      ELSE public.ST_AsGeoJSON(l.bounds::public.geometry)::jsonb END,
     'legendSource',l.legend_source) AS item,l.key
   FROM platform_geo.layers l
   WHERE l.visible
   LIMIT v_limit) s;
 END IF;
 RETURN COALESCE(v_items,'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION platform_geo.public_read(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_geo.public_read(jsonb)
 TO status_reader_writer,pinu_identity_runtime;

GRANT USAGE ON SCHEMA platform_geo TO status_reader_writer;
GRANT SELECT,INSERT,UPDATE,DELETE ON platform_geo.tribes,platform_geo.layers TO pinu_identity_runtime;
GRANT SELECT,INSERT ON platform_geo.audit TO pinu_identity_runtime;
GRANT USAGE,SELECT ON SEQUENCE platform_geo.audit_id_seq TO pinu_identity_runtime;

COMMIT;
