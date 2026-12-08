-- R58 forward-only correction; 032/033 reserved in integrated MAIN safety candidate.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';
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
 IF v_kind IS NULL OR v_kind NOT IN ('tribes','places','layers') THEN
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
    AND (v_radius IS NULL OR public.ST_DWithin(t.center,v_point,v_radius))
   ORDER BY dist NULLS LAST,t.slug COLLATE "C"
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
   ORDER BY dist NULLS LAST,p.name COLLATE "C",p.id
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
   ORDER BY l.key COLLATE "C"
   LIMIT v_limit) s;
 END IF;
 RETURN COALESCE(v_items,'[]'::jsonb);
END $$;
REVOKE ALL ON platform_geo.tribes,platform_geo.layers,platform_geo.audit FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON SEQUENCE platform_geo.audit_id_seq FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
COMMIT;
