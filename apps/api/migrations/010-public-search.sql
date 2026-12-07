BEGIN;
CREATE SCHEMA platform_search;
REVOKE ALL ON SCHEMA platform_search FROM PUBLIC;
-- Append publication time to the already eligible language projection; existing named column clients are unchanged.
CREATE OR REPLACE VIEW platform_language.public_entries AS
 SELECT v.*,e.published_at FROM platform_language.validation_entries v JOIN platform_language.entries e ON e.id=v.id
 WHERE e.source_rights='approved' AND e.culture_state='approved' AND e.published_at<=statement_timestamp() AND (e.withdrawn_at IS NULL OR e.withdrawn_at>statement_timestamp());
CREATE FUNCTION platform_search.norm(v text) RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$SELECT lower(normalize(v,NFC))$$;
CREATE TABLE platform_search.reviewed_aliases(
 kind text NOT NULL CHECK(kind IN ('culture','places','language','events','news')),
 record_id text NOT NULL CHECK(length(record_id) BETWEEN 1 AND 64),
 alias text NOT NULL CHECK(length(btrim(alias)) BETWEEN 1 AND 160 AND alias!~'[[:cntrl:]]'),
 normalized text GENERATED ALWAYS AS (platform_search.norm(alias)) STORED,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','denied')),
 evidence text, approved_at timestamptz, revoked_at timestamptz,
 PRIMARY KEY(kind,record_id,normalized),
 CHECK(state<>'approved' OR (approved_at IS NOT NULL AND evidence IS NOT NULL AND length(btrim(evidence))>0)),
 CHECK(revoked_at IS NULL OR (approved_at IS NOT NULL AND revoked_at>=approved_at))
);
CREATE TABLE platform_search.reviewed_edges(
 from_kind text NOT NULL CHECK(from_kind IN ('culture','places','language','events','news')),
 from_id text NOT NULL CHECK(length(from_id) BETWEEN 1 AND 64),
 to_kind text NOT NULL CHECK(to_kind IN ('culture','places','language','events','news')),
 to_id text NOT NULL CHECK(length(to_id) BETWEEN 1 AND 64),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','denied')),
 evidence text, approved_at timestamptz, revoked_at timestamptz,
 PRIMARY KEY(from_kind,from_id,to_kind,to_id),
 CHECK((from_kind,from_id)<>(to_kind,to_id)),
 CHECK(state<>'approved' OR (approved_at IS NOT NULL AND evidence IS NOT NULL AND length(btrim(evidence))>0)),
 CHECK(revoked_at IS NULL OR (approved_at IS NOT NULL AND revoked_at>=approved_at))
);
-- A live, publication-gated logical index. No private payloads or cached copies.
-- Raw location geometry, media validation samples, private TTS, draft text and member identity are absent.
CREATE VIEW platform_search.documents WITH (security_barrier=true) AS
 SELECT c.kind,c.id::text AS id,c.slug AS route_key,c.payload->>'title' AS title,
 c.payload->>'summary' AS summary,
 concat_ws(' ',(SELECT string_agg(b->>'text',' ' ORDER BY i) FROM jsonb_array_elements(c.payload->'blocks') WITH ORDINALITY b(b,i)),c.payload->>'publisher',c.payload->>'villageLabel',c.payload->'event'->>'organizer',c.payload->'event'->>'place') AS body_text,
 concat_ws(' ',c.payload->>'indigenousTitle',(SELECT string_agg(t,' ') FROM jsonb_array_elements_text(c.payload->'tags') t)) AS names,
 c.payload->>'category' AS category,NULL::text AS dialect,c.published_at
 FROM platform_content.public_items c
 UNION ALL
 SELECT h.kind,h.id,h.id,h.title,h.summary,
 concat_ws(' ',(SELECT string_agg(t,' ') FROM jsonb_array_elements_text(h.body) t),(SELECT string_agg(t,' ') FROM jsonb_array_elements_text(h.tribes) t),h.area),
 coalesce(h."indigenousTitle",''),h.category,NULL::text,h."publishedAt"::timestamptz
 FROM platform_heritage.public_items h
 UNION ALL
 SELECT 'language',l.id,l.id,l.original,
 (SELECT string_agg(t,'；') FROM jsonb_array_elements_text(l.zh) t),
 concat_ws(' ',(SELECT string_agg(t,' ') FROM jsonb_array_elements_text(l.zh) t),(SELECT string_agg(t,' ') FROM jsonb_array_elements_text(l.en) t),l."originalPhonetic",l."standardPhonetic"),
 concat_ws(' ',l.standard,l.original,CASE l.dialect WHEN 'Nanwang' THEN '南王' WHEN 'Jianhe' THEN '建和' WHEN 'Zhiben' THEN '知本' WHEN 'Xiqun' THEN '西群' END),
 l.source,l.dialect,l.published_at
 FROM platform_language.public_entries l;
CREATE FUNCTION platform_search.excerpt(summary text,body_text text,terms text[]) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE t text; pos integer;
BEGIN
 IF cardinality(terms)=0 THEN RETURN left(coalesce(summary,''),400);END IF;
 FOREACH t IN ARRAY terms LOOP
  pos:=strpos(lower(coalesce(summary,'')),lower(t));
  IF pos>0 THEN RETURN left(substring(summary FROM greatest(1,pos-50)),400);END IF;
 END LOOP;
 FOREACH t IN ARRAY terms LOOP
  pos:=strpos(lower(coalesce(body_text,'')),lower(t));
  IF pos>0 THEN RETURN left(substring(body_text FROM greatest(1,pos-70)),400);END IF;
 END LOOP;
 RETURN left(coalesce(summary,''),400);
END$$;
CREATE FUNCTION platform_search.hit(d platform_search.documents,terms text[],score integer) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('kind',d.kind,'id',d.id,'routeKey',d.route_key,'title',d.title,'excerpt',platform_search.excerpt(d.summary,d.body_text,terms),'category',d.category,'dialect',d.dialect,'publishedAt',platform_content.utc(d.published_at),'score',score)
$$;
CREATE FUNCTION platform_search.lookup(terms text[],wanted_kind text,wanted_dialect text,sort_mode text,page_no integer,page_size integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF terms IS NULL OR coalesce(array_ndims(terms),1)<>1 OR cardinality(terms)>8 OR EXISTS(SELECT 1 FROM unnest(terms) t WHERE t IS NULL OR length(t) NOT BETWEEN 1 AND 80 OR t<>platform_search.norm(t) OR t~'[[:cntrl:]]')
 OR coalesce((SELECT sum(length(t)) FROM unnest(terms) t),0)>100
 OR wanted_kind IS NULL OR wanted_kind NOT IN ('all','culture','places','language','events','news')
 OR wanted_dialect IS NULL OR wanted_dialect NOT IN ('all','Nanwang','Zhiben','Jianhe','Xiqun')
 OR (wanted_kind NOT IN ('all','language') AND wanted_dialect<>'all')
 OR sort_mode IS NULL OR sort_mode NOT IN ('relevance','latest','oldest','name')
 OR page_no IS NULL OR page_no NOT BETWEEN 1 AND 2000 OR page_size IS NULL OR page_size NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid search query';END IF;
 WITH indexed AS MATERIALIZED (
 SELECT d AS doc,d.kind,d.id,d.published_at,d.title,
 platform_search.norm(d.title) AS nt,
 platform_search.norm(coalesce(d.summary,'')||' '||coalesce(d.body_text,'')) AS nb,
 platform_search.norm(coalesce(d.names,'')||' '||coalesce(a.aliases,'')) AS na,
 platform_search.norm(d.category) AS nc
 FROM platform_search.documents d
 LEFT JOIN LATERAL(SELECT string_agg(alias,' ') AS aliases FROM platform_search.reviewed_aliases a
 WHERE a.kind=d.kind AND a.record_id=d.id AND a.state='approved' AND a.approved_at<=statement_timestamp() AND (a.revoked_at IS NULL OR a.revoked_at>statement_timestamp())) a ON true
 WHERE wanted_dialect='all' OR d.dialect=wanted_dialect
 ), matched AS MATERIALIZED (
 SELECT i.*,
 (CASE WHEN cardinality(terms)>0 AND nt=array_to_string(terms,' ') THEN 10000 ELSE 0 END+
 coalesce((SELECT sum(CASE WHEN nt=t THEN 350 ELSE CASE WHEN strpos(nt,t)>0 THEN 35 ELSE 0 END END+
 CASE WHEN strpos(nb,t)>0 THEN 25 ELSE 0 END+CASE WHEN strpos(na,t)>0 THEN 15 ELSE 0 END+CASE WHEN strpos(nc,t)>0 THEN 15 ELSE 0 END) FROM unnest(terms) t),0))::integer AS score
 FROM indexed i WHERE NOT EXISTS(SELECT 1 FROM unnest(terms) t WHERE strpos(nt,t)=0 AND strpos(nb,t)=0 AND strpos(na,t)=0 AND strpos(nc,t)=0)
 ), scoped AS MATERIALIZED(SELECT * FROM matched WHERE wanted_kind='all' OR kind=wanted_kind),
 sorted AS (
 SELECT *,row_number() OVER(ORDER BY
 CASE WHEN sort_mode='relevance' THEN score END DESC NULLS LAST,
 CASE WHEN sort_mode IN ('relevance','latest') THEN published_at END DESC NULLS LAST,
 CASE WHEN sort_mode='oldest' THEN published_at END ASC NULLS LAST,
 CASE WHEN sort_mode='name' THEN title END COLLATE "C" ASC NULLS LAST,
 kind,id) AS seq FROM scoped
 ), page_rows AS (SELECT * FROM sorted ORDER BY seq LIMIT page_size OFFSET (page_no-1)*page_size),
 facets AS (SELECT k.kind,count(m.id)::integer AS count FROM unnest(ARRAY['culture','places','language','events','news']) k(kind) LEFT JOIN matched m ON m.kind=k.kind GROUP BY k.kind)
 SELECT jsonb_build_object('total',(SELECT count(*)::integer FROM scoped),'page',page_no,'limit',page_size,
 'facets',(SELECT jsonb_agg(jsonb_build_object('kind',kind,'count',count) ORDER BY kind) FROM facets),
 'items',coalesce((SELECT jsonb_agg(platform_search.hit(doc,terms,score) ORDER BY seq) FROM page_rows),'[]'::jsonb))
 INTO result;
 RETURN result;
END$$;
CREATE FUNCTION platform_search.related(wanted_kind text,wanted_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF wanted_kind IS NULL OR wanted_kind NOT IN ('culture','places','language','events','news') OR wanted_id IS NULL OR length(wanted_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid relation source';END IF;
 IF NOT EXISTS(SELECT 1 FROM platform_search.documents WHERE kind=wanted_kind AND id=wanted_id) THEN RETURN NULL;END IF;
 WITH edges AS (
 SELECT from_kind,from_id,to_kind,to_id,'reviewed'::text AS reason FROM platform_search.reviewed_edges WHERE state='approved' AND approved_at<=statement_timestamp() AND (revoked_at IS NULL OR revoked_at>statement_timestamp())
 UNION ALL SELECT 'news',id::text,'events',payload->>'relatedEventId','editorial-event' FROM platform_content.public_items WHERE kind='news' AND payload->>'relatedEventId' IS NOT NULL
 ), neighbours AS (
 SELECT to_kind AS kind,to_id AS id,reason FROM edges WHERE from_kind=wanted_kind AND from_id=wanted_id
 UNION ALL SELECT from_kind,from_id,reason FROM edges WHERE to_kind=wanted_kind AND to_id=wanted_id
 ), dedup AS (SELECT DISTINCT ON(kind,id) kind,id,reason FROM neighbours WHERE (kind,id)<>(wanted_kind,wanted_id) ORDER BY kind,id,reason),
 eligible AS (SELECT d AS doc,d.published_at,d.kind,d.id,n.reason FROM dedup n JOIN platform_search.documents d ON d.kind=n.kind AND d.id=n.id ORDER BY d.published_at DESC NULLS LAST,d.kind,d.id LIMIT 8)
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('item',platform_search.hit(doc,ARRAY[]::text[],0),'reason',reason) ORDER BY published_at DESC NULLS LAST,kind,id),'[]'::jsonb)) INTO result FROM eligible;
 RETURN result;
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_search FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_search FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_search TO status_reader_writer;
GRANT EXECUTE ON FUNCTION platform_search.lookup(text[],text,text,text,integer,integer),platform_search.related(text,text) TO status_reader_writer;
COMMIT;
