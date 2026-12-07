BEGIN;
CREATE FUNCTION platform_heritage.public_places_in_viewport(
 west double precision, south double precision, east double precision, north double precision
) RETURNS SETOF platform_heritage.public_items
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
 WITH bounds AS MATERIALIZED (
  SELECT public.ST_MakeEnvelope($1,$2,$3,$4,4326) AS geom
  WHERE $1>=-180 AND $3<=180 AND $2>=-90 AND $4<=90
    AND $1<$3 AND $2<$4
 ), candidates AS MATERIALIZED (
  SELECT DISTINCT v.id
  FROM bounds b
  JOIN platform_heritage.publication_versions v ON public.ST_Intersects(v.public_geom,b.geom)
  WHERE v.kind='places' AND v.visibility='precise' AND v.withdrawn_at IS NULL
    AND v.effective_at<=statement_timestamp()
 )
 SELECT item.*
 FROM candidates c
 CROSS JOIN bounds b
 CROSS JOIN LATERAL (
  SELECT p.*
  FROM platform_heritage.public_items p
  WHERE p.id=c.id AND p.kind='places' AND p.visibility='precise'
  LIMIT 1
 ) item
 -- Indexed history is a candidate set. Only the existing rights view can
 -- confirm the current version and expose its coordinates.
 WHERE public.ST_Intersects(
  public.ST_SetSRID(public.ST_MakePoint(
   (item.point->>0)::double precision,(item.point->>1)::double precision
  ),4326),
  b.geom
 );
$$;
REVOKE ALL ON FUNCTION platform_heritage.public_places_in_viewport(
 double precision,double precision,double precision,double precision
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_heritage.public_places_in_viewport(
 double precision,double precision,double precision,double precision
) TO status_reader_writer;
COMMIT;
