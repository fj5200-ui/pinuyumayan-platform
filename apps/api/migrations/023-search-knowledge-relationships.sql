BEGIN;
CREATE OR REPLACE FUNCTION platform_search.related(wanted_kind text,wanted_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF wanted_kind IS NULL OR wanted_kind NOT IN ('culture','places','language','events','news','knowledge') OR wanted_id IS NULL OR length(wanted_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid relation source';END IF;
 IF NOT EXISTS(SELECT 1 FROM platform_search.documents WHERE kind=wanted_kind AND id=wanted_id) THEN RETURN NULL;END IF;
 WITH edges AS (
 SELECT from_kind,from_id,to_kind,to_id,'reviewed'::text AS reason FROM platform_search.reviewed_edges WHERE state='approved' AND approved_at<=statement_timestamp() AND (revoked_at IS NULL OR revoked_at>statement_timestamp())
 UNION ALL SELECT 'news',id::text,'events',payload->>'relatedEventId','editorial-event' FROM platform_content.public_items WHERE kind='news' AND payload->>'relatedEventId' IS NOT NULL
 -- Knowledge related IDs are independently approved in the immutable published revision.
 -- Use the public projection, never the draft revision; both endpoints must be visible.
 UNION ALL SELECT 'knowledge',k.id::text,'knowledge',rel.id,'reviewed' FROM platform_content.public_items k CROSS JOIN LATERAL jsonb_array_elements_text(k.payload->'knowledge'->'relatedIds') rel(id) WHERE k.kind='knowledge' AND rel.id<>k.id::text
 ), neighbours AS (
 SELECT to_kind AS kind,to_id AS id,reason FROM edges WHERE from_kind=wanted_kind AND from_id=wanted_id
 UNION ALL SELECT from_kind,from_id,reason FROM edges WHERE to_kind=wanted_kind AND to_id=wanted_id
 ), dedup AS (SELECT DISTINCT ON(kind,id) kind,id,reason FROM neighbours WHERE (kind,id)<>(wanted_kind,wanted_id) ORDER BY kind,id,reason),
 eligible AS (SELECT d AS doc,d.published_at,d.kind,d.id,n.reason FROM dedup n JOIN platform_search.documents d ON d.kind=n.kind AND d.id=n.id ORDER BY d.published_at DESC NULLS LAST,d.kind,d.id LIMIT 8)
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('item',platform_search.hit(doc,ARRAY[]::text[],0),'reason',reason) ORDER BY published_at DESC NULLS LAST,kind,id),'[]'::jsonb)) INTO result FROM eligible;
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION platform_search.related(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_search.related(text,text) TO status_reader_writer;
COMMIT;
