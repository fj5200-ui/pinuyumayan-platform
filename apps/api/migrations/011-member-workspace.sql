BEGIN;
CREATE SCHEMA platform_member;
REVOKE ALL ON SCHEMA platform_member FROM PUBLIC;
CREATE FUNCTION platform_member.safe_text(x text,lo integer,hi integer,multi boolean DEFAULT false) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(length(x) BETWEEN lo AND hi AND x=btrim(x,E' \t\n\r') AND (CASE WHEN multi THEN replace(x,E'\n','') ELSE x END)!~'[[:cntrl:]]' AND x !~ U&'[\202A-\202E\2066-\2069]',false)
$$;
CREATE FUNCTION platform_member.valid_handle(x text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(x~'^[a-z][a-z0-9-]{1,30}[a-z0-9]$' AND strpos(x,'--')=0 AND x NOT IN ('admin','administrator','root','system','support','platform','official','pinuyumayan','member','login','account','cms','api','null','undefined'),false)
$$;
CREATE FUNCTION platform_member.valid_target(k text,i text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce((k IN ('news','events') AND i~*'^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$') OR (k IN ('culture','places','language') AND i~'^[a-f0-9]{64}$'),false)
$$;
CREATE TABLE platform_member.profiles(
 account_id uuid PRIMARY KEY REFERENCES identity.accounts(id),
 handle text NOT NULL UNIQUE CHECK(platform_member.valid_handle(handle)),
 indigenous_name text NOT NULL DEFAULT '' CHECK(platform_member.safe_text(indigenous_name,0,80)),
 village text NOT NULL DEFAULT '' CHECK(platform_member.safe_text(village,0,100)),
 bio text NOT NULL DEFAULT '' CHECK(platform_member.safe_text(bio,0,1000,true)),
 visibility text NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','public')),
 show_indigenous_name boolean NOT NULL DEFAULT false,
 show_village boolean NOT NULL DEFAULT false,
 show_bio boolean NOT NULL DEFAULT false,
 version integer NOT NULL CHECK(version>0),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_member.bookmarks(
 bookmark_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 kind text NOT NULL, record_id text NOT NULL,
 -- Millisecond precision is deliberate: it matches the cursor's lossless transport.
 saved_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 CHECK(platform_member.valid_target(kind,record_id)),
 UNIQUE(account_id,kind,record_id)
);
CREATE INDEX member_bookmarks_order ON platform_member.bookmarks(account_id,saved_at DESC,bookmark_id DESC);
CREATE TABLE platform_member.audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES identity.accounts(id),
 action text NOT NULL CHECK(action IN ('profile_save','bookmark_set','bookmark_remove')),
 profile_version integer, changed_count integer NOT NULL CHECK(changed_count>=0),
 request_id text NOT NULL CHECK(length(request_id) BETWEEN 1 AND 128),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER member_audit_immutable BEFORE UPDATE OR DELETE ON platform_member.audit FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
-- One trusted identity source. Require the current account, own active session, and live member grant.
-- Lock account first to serialize its writes; never create or extend a session here.
CREATE FUNCTION platform_member.require_self(a uuid,s uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE name text;
BEGIN
 SELECT display_name INTO name FROM identity.accounts WHERE id=a AND active AND validation_only FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member authorization required';END IF;
 PERFORM 1 FROM identity.sessions WHERE id=s AND account_id=a AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member authorization required';END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member authorization required';END IF;
 RETURN name;
END$$;
CREATE VIEW platform_member.own_profiles AS
 SELECT a.id AS account_id,jsonb_build_object('displayName',a.display_name,'handle',coalesce(p.handle,''),'indigenousName',coalesce(p.indigenous_name,''),'village',coalesce(p.village,''),'bio',coalesce(p.bio,''),'visibility',coalesce(p.visibility,'private'),'showIndigenousName',coalesce(p.show_indigenous_name,false),'showVillage',coalesce(p.show_village,false),'showBio',coalesce(p.show_bio,false),'version',coalesce(p.version,0),'updatedAt',platform_content.utc(p.updated_at),'validationOnly',true) AS profile
 FROM identity.accounts a LEFT JOIN platform_member.profiles p ON a.id=p.account_id WHERE a.active AND a.validation_only;
-- The visitor projection omits internal identity IDs and fields without explicit consent.
CREATE VIEW platform_member.visitor_projection WITH (security_barrier=true) AS
 SELECT a.id AS account_id,a.validation_only,p.handle,jsonb_build_object('handle',p.handle,'displayName',a.display_name,'indigenousName',CASE WHEN p.show_indigenous_name THEN nullif(p.indigenous_name,'') END,'village',CASE WHEN p.show_village THEN nullif(p.village,'') END,'bio',CASE WHEN p.show_bio THEN nullif(p.bio,'') END) AS profile
 FROM platform_member.profiles p JOIN identity.accounts a ON a.id=p.account_id
 WHERE p.visibility='public' AND a.active AND EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=a.id AND g.role='member' AND g.scope='self' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp()));
CREATE VIEW platform_member.public_profiles WITH (security_barrier=true) AS
 SELECT handle,profile FROM platform_member.visitor_projection WHERE NOT validation_only;
CREATE FUNCTION platform_member.get_profile(a uuid,s uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 SELECT profile INTO STRICT r FROM platform_member.own_profiles WHERE account_id=a;
 RETURN r;
END$$;
CREATE FUNCTION platform_member.preview_profile(a uuid,s uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 SELECT profile INTO r FROM platform_member.visitor_projection WHERE account_id=a;
 RETURN jsonb_build_object('profile',r,'validationOnly',true);
END$$;
CREATE FUNCTION platform_member.save_profile(a uuid,s uuid,expected integer,v jsonb,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p platform_member.profiles%ROWTYPE; r jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF expected IS NULL OR expected<0 OR NOT coalesce(platform_content.keys(v,ARRAY['displayName','handle','indigenousName','village','bio','visibility','showIndigenousName','showVillage','showBio']),false) OR octet_length(v::text)>8192
 OR NOT(platform_member.safe_text(v->>'displayName',1,80) AND platform_member.valid_handle(v->>'handle') AND platform_member.safe_text(v->>'indigenousName',0,80) AND platform_member.safe_text(v->>'village',0,100) AND platform_member.safe_text(v->>'bio',0,1000,true))
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['displayName','handle','indigenousName','village','bio','visibility']) k WHERE jsonb_typeof(v->k)<>'string')
 OR v->>'visibility' NOT IN ('private','public') OR EXISTS(SELECT 1 FROM unnest(ARRAY['showIndigenousName','showVillage','showBio']) k WHERE jsonb_typeof(v->k)<>'boolean')
 OR req IS NULL OR length(req) NOT BETWEEN 1 AND 128 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid profile';END IF;
 SELECT * INTO p FROM platform_member.profiles WHERE account_id=a;
 IF coalesce(p.version,0)<>expected THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='profile version conflict';END IF;
 IF p.version IS NOT NULL AND p.handle<>v->>'handle' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='handle cannot be changed yet';END IF;
 UPDATE identity.accounts SET display_name=v->>'displayName' WHERE id=a AND active AND validation_only;
 INSERT INTO platform_member.profiles(account_id,handle,indigenous_name,village,bio,visibility,show_indigenous_name,show_village,show_bio,version)
 VALUES(a,v->>'handle',v->>'indigenousName',v->>'village',v->>'bio',v->>'visibility',(v->>'showIndigenousName')::boolean,(v->>'showVillage')::boolean,(v->>'showBio')::boolean,1)
 ON CONFLICT(account_id) DO UPDATE SET indigenous_name=EXCLUDED.indigenous_name,village=EXCLUDED.village,bio=EXCLUDED.bio,visibility=EXCLUDED.visibility,show_indigenous_name=EXCLUDED.show_indigenous_name,show_village=EXCLUDED.show_village,show_bio=EXCLUDED.show_bio,version=platform_member.profiles.version+1,updated_at=clock_timestamp()
 RETURNING * INTO p;
 INSERT INTO platform_member.audit(account_id,action,profile_version,changed_count,request_id) VALUES(a,'profile_save',p.version,1,req);
 SELECT profile INTO STRICT r FROM platform_member.own_profiles WHERE account_id=a;
 RETURN r;
END$$;
-- A saved reference never freezes a private or withdrawn content title/body.
CREATE VIEW platform_member.bookmark_items WITH (security_barrier=true) AS
 SELECT b.account_id,b.bookmark_id,b.kind,b.record_id,b.saved_at,
 CASE WHEN d.id IS NULL THEN NULL ELSE platform_search.hit(d,ARRAY[]::text[],0) END AS item
 FROM platform_member.bookmarks b LEFT JOIN platform_search.documents d ON d.kind=b.kind AND d.id=b.record_id;
CREATE FUNCTION platform_member.bookmark_status(a uuid,s uuid,k text,i text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF NOT platform_member.valid_target(k,i) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid bookmark target';END IF;
 RETURN jsonb_build_object('saved',EXISTS(SELECT 1 FROM platform_member.bookmarks WHERE account_id=a AND kind=k AND record_id=i),'available',EXISTS(SELECT 1 FROM platform_search.documents WHERE kind=k AND id=i));
END$$;
CREATE FUNCTION platform_member.list_bookmarks(a uuid,s uuid,q text,k text,sort_mode text,n integer,after_at timestamptz,after_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR NOT platform_member.safe_text(q,0,100) OR k IS NULL OR k NOT IN ('all','culture','places','language','events','news') OR sort_mode IS NULL OR sort_mode NOT IN ('newest','oldest') OR n IS NULL OR n NOT BETWEEN 1 AND 50 OR ((after_at IS NULL)<>(after_id IS NULL)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid bookmark query';END IF;
 WITH scoped AS MATERIALIZED(
 SELECT * FROM platform_member.bookmark_items b WHERE b.account_id=a AND (k='all' OR b.kind=k)
 AND (q='' OR (b.item IS NOT NULL AND strpos(platform_search.norm(concat_ws(' ',b.item->>'title',b.item->>'excerpt')),platform_search.norm(q))>0))
 ), ordered AS (
 SELECT *,row_number() OVER(ORDER BY CASE WHEN sort_mode='newest' THEN saved_at END DESC,CASE WHEN sort_mode='oldest' THEN saved_at END ASC,CASE WHEN sort_mode='newest' THEN bookmark_id END DESC,CASE WHEN sort_mode='oldest' THEN bookmark_id END ASC) AS seq FROM scoped
 WHERE after_at IS NULL OR (sort_mode='newest' AND (saved_at,bookmark_id)<(after_at,after_id)) OR (sort_mode='oldest' AND (saved_at,bookmark_id)>(after_at,after_id))
 ), p AS MATERIALIZED(SELECT * FROM ordered ORDER BY seq LIMIT n+1)
 SELECT jsonb_build_object('total',(SELECT count(*)::int FROM scoped),'items',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'id',record_id,'savedAt',platform_content.utc(saved_at),'item',item) ORDER BY seq) FROM p WHERE seq<=n),'[]'::jsonb),'nextCursor',CASE WHEN (SELECT count(*) FROM p)>n THEN (SELECT platform_content.utc(saved_at)||'~'||bookmark_id::text FROM p WHERE seq=n) END) INTO r;
 RETURN r;
END$$;
CREATE FUNCTION platform_member.mutate_bookmarks(a uuid,s uuid,b jsonb,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t jsonb; k text; i text; affected integer:=0;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF b IS NULL OR octet_length(b::text)>8192 OR req IS NULL OR length(req) NOT BETWEEN 1 AND 128 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid bookmark mutation';END IF;
 IF b->>'action'='set' THEN
  t:=b->'target';k:=t->>'kind';i:=t->>'id';
  IF NOT platform_content.keys(b,ARRAY['action','target','saved']) OR NOT platform_content.keys(t,ARRAY['kind','id']) OR NOT platform_member.valid_target(k,i) OR jsonb_typeof(t->'kind')<>'string' OR jsonb_typeof(t->'id')<>'string' OR jsonb_typeof(b->'saved')<>'boolean' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid bookmark target';END IF;
  IF (b->>'saved')::boolean THEN
   IF NOT EXISTS(SELECT 1 FROM platform_search.documents WHERE kind=k AND id=i) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;
   IF NOT EXISTS(SELECT 1 FROM platform_member.bookmarks WHERE account_id=a AND kind=k AND record_id=i) AND (SELECT count(*) FROM platform_member.bookmarks WHERE account_id=a)>=10000 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='bookmark limit';END IF;
   INSERT INTO platform_member.bookmarks(account_id,kind,record_id) VALUES(a,k,i) ON CONFLICT(account_id,kind,record_id) DO NOTHING;
  ELSE DELETE FROM platform_member.bookmarks WHERE account_id=a AND kind=k AND record_id=i;
  END IF;
  GET DIAGNOSTICS affected=ROW_COUNT;
 ELSIF b->>'action'='remove' THEN
  IF NOT platform_content.keys(b,ARRAY['action','targets']) OR jsonb_typeof(b->'targets')<>'array' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid targets';END IF;
  IF jsonb_array_length(b->'targets') NOT BETWEEN 1 AND 50 OR EXISTS(SELECT 1 FROM jsonb_array_elements(b->'targets') t WHERE NOT platform_content.keys(t,ARRAY['kind','id']) OR NOT platform_member.valid_target(t->>'kind',t->>'id') OR jsonb_typeof(t->'kind')<>'string' OR jsonb_typeof(t->'id')<>'string') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid targets';END IF;
  DELETE FROM platform_member.bookmarks z USING jsonb_array_elements(b->'targets') t WHERE z.account_id=a AND z.kind=t->>'kind' AND z.record_id=t->>'id';
  GET DIAGNOSTICS affected=ROW_COUNT;
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid action';END IF;
 IF affected>0 THEN INSERT INTO platform_member.audit(account_id,action,changed_count,request_id) VALUES(a,CASE WHEN b->>'action'='set' THEN 'bookmark_set' ELSE 'bookmark_remove' END,affected,req);END IF;
 RETURN jsonb_build_object('changed',affected);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_member FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_member FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_member TO status_reader_writer,pinu_identity_runtime;
GRANT SELECT ON platform_member.public_profiles TO status_reader_writer;
GRANT EXECUTE ON FUNCTION platform_member.get_profile(uuid,uuid),platform_member.preview_profile(uuid,uuid),platform_member.save_profile(uuid,uuid,integer,jsonb,text),platform_member.bookmark_status(uuid,uuid,text,text),platform_member.list_bookmarks(uuid,uuid,text,text,text,integer,timestamptz,uuid),platform_member.mutate_bookmarks(uuid,uuid,jsonb,text) TO pinu_identity_runtime;
COMMIT;
