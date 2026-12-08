-- eng-30-03：官方標章共用與跨來源資料索引。
-- 標章僅可授予「權利核定 + 文化核定 + 標籤驗證」齊備且未下架的出版版本（fail-closed 觸發器閘門）；
-- 公開讀取一律經過既有 public_items 核准/可視過濾，未核准項目不出現也不洩漏存在性。
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';

CREATE TABLE platform_heritage.official_badges(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 code text NOT NULL UNIQUE CHECK(code~'^[a-z][a-z0-9-]{1,62}[a-z0-9]$'),
 label text NOT NULL CHECK(length(btrim(label))>0 AND length(label)<=120),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=500),
 active boolean NOT NULL DEFAULT true,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE platform_heritage.badge_grants(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 badge_id uuid NOT NULL REFERENCES platform_heritage.official_badges(id),
 publication_id text NOT NULL CHECK(publication_id~'^[a-f0-9]{64}$'),
 granted_by uuid,
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,
 revoked_by uuid,
 note text CHECK(note IS NULL OR length(note)<=300),
 CHECK(revoked_at IS NULL OR revoked_at>=granted_at),
 UNIQUE(badge_id,publication_id,revoked_at)
);
CREATE UNIQUE INDEX badge_grants_live ON platform_heritage.badge_grants(badge_id,publication_id) WHERE revoked_at IS NULL;
CREATE INDEX badge_grants_publication ON platform_heritage.badge_grants(publication_id) WHERE revoked_at IS NULL;

-- fail-closed 閘門：生效（未撤銷）的標章授予，其出版版本最新有效修訂必須同時滿足
-- 權利核定、文化核定、標籤驗證、來源與條件查證及證據齊備，且未下架、可視為公開視界。
CREATE FUNCTION platform_heritage.badge_grant_gate() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE ok record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM platform_heritage.official_badges b WHERE b.id=NEW.badge_id) THEN
  RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='badge required';
 END IF;
 IF NEW.revoked_at IS NOT NULL THEN RETURN NEW; END IF;
 IF NOT (SELECT active FROM platform_heritage.official_badges WHERE id=NEW.badge_id) THEN
  RAISE EXCEPTION USING ERRCODE='23503',MESSAGE='badge inactive';
 END IF;
 SELECT p.id INTO ok
 FROM platform_heritage.publication_versions p
 JOIN platform_heritage.rights_records r ON r.id=p.rights_id
 WHERE p.id=NEW.publication_id AND p.withdrawn_at IS NULL
   AND p.effective_at<=clock_timestamp()
   AND p.visibility IN ('precise','approximate','content')
   AND r.rights_state='approved' AND r.culture_state='approved' AND r.label_state='verified'
   AND r.source_checked AND r.conditions_checked
   AND r.rights_evidence IS NOT NULL AND length(btrim(r.rights_evidence))>0
   AND r.culture_evidence IS NOT NULL AND length(btrim(r.culture_evidence))>0
 ORDER BY p.effective_at DESC,p.revision DESC LIMIT 1;
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='badge grant requires approved publication';
 END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER badge_grant_gate BEFORE INSERT OR UPDATE OF badge_id,publication_id,revoked_at
 ON platform_heritage.badge_grants FOR EACH ROW EXECUTE FUNCTION platform_heritage.badge_grant_gate();

-- 管理端：建立標章（僅 system-operator(system)、totp/passkey 等級；交易內 require_admin 驗證）
CREATE FUNCTION platform_heritage.create_badge(a uuid,s uuid,p_code text,p_label text,p_description text,req text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform_heritage AS $$
DECLARE out_id uuid;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF p_code IS NULL OR p_code!~'^[a-z][a-z0-9-]{1,62}[a-z0-9]$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid badge code'; END IF;
 IF p_label IS NULL OR length(btrim(p_label))=0 OR length(p_label)>120 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid badge label'; END IF;
 IF p_description IS NULL OR length(p_description)>500 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid badge description'; END IF;
 IF EXISTS(SELECT 1 FROM platform_heritage.official_badges WHERE code=p_code) THEN
  RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='duplicate badge code';
 END IF;
 INSERT INTO platform_heritage.official_badges(code,label,description,created_by) VALUES(p_code,p_label,p_description,a) RETURNING id INTO out_id;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('badge_created',a,s,req);
 RETURN jsonb_build_object('ok',true,'id',out_id);
END$$;

-- 管理端：標章清冊（keyset 分頁，附生效授予數）
CREATE FUNCTION platform_heritage.list_badges(a uuid,s uuid,active_only boolean,n integer,after_at timestamptz,after_id uuid,req text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform_heritage AS $$
DECLARE out jsonb; arr jsonb; cnt integer; last_at timestamptz; last_id uuid; b record;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF n<1 OR n>50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='limit out of range'; END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('badge_list_viewed',a,s,req);
 arr:='[]'::jsonb; cnt:=0;
 FOR b IN
  SELECT x.*,platform_content.utc(x.created_at) AS created_iso,
   (SELECT count(*)::integer FROM platform_heritage.badge_grants g WHERE g.badge_id=x.id AND g.revoked_at IS NULL) AS grants
  FROM platform_heritage.official_badges x
  WHERE (active_only IS NULL OR x.active=active_only)
    AND (after_at IS NULL OR (x.created_at,x.id)<(after_at,after_id))
  ORDER BY x.created_at DESC,x.id DESC LIMIT n
 LOOP
  cnt:=cnt+1;
  arr:=arr||jsonb_build_object('id',b.id,'code',b.code,'label',b.label,'description',b.description,
   'active',b.active,'createdAt',b.created_iso,'activeGrants',b.grants);
  last_at:=b.created_at; last_id:=b.id;
 END LOOP;
 out:=jsonb_build_object('badges',arr,
  'nextAt',CASE WHEN cnt=n THEN platform_content.utc(last_at) END,
  'nextId',CASE WHEN cnt=n THEN last_id END);
 RETURN out;
END$$;

-- 管理端：授予標章（閘門由觸發器強制；撤銷走 revoke）
CREATE FUNCTION platform_heritage.grant_badge(a uuid,s uuid,badge uuid,publication text,p_note text,req text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform_heritage AS $$
DECLARE out_id uuid;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF badge IS NULL OR publication IS NULL OR publication!~'^[a-f0-9]{64}$' THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid badge grant input';
 END IF;
 IF p_note IS NOT NULL AND (length(p_note)<1 OR length(p_note)>300) THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid note';
 END IF;
 IF EXISTS(SELECT 1 FROM platform_heritage.badge_grants WHERE badge_id=badge AND publication_id=publication AND revoked_at IS NULL) THEN
  RAISE EXCEPTION USING ERRCODE='23505',MESSAGE='duplicate badge grant';
 END IF;
 INSERT INTO platform_heritage.badge_grants(badge_id,publication_id,granted_by,note) VALUES(badge,publication,a,p_note) RETURNING id INTO out_id;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('badge_granted',a,s,req);
 RETURN jsonb_build_object('ok',true,'grantId',out_id);
END$$;

-- 管理端：撤銷標章授予（撤權立即失效；公開索引不再出現）
CREATE FUNCTION platform_heritage.revoke_badge(a uuid,s uuid,gid uuid,reason text,req text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,platform_heritage AS $$
DECLARE g record;
BEGIN
 PERFORM platform_identity_admin.require_admin(a,s);
 IF reason IS NULL OR length(btrim(reason))=0 OR length(reason)>300 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid reason'; END IF;
 SELECT * INTO g FROM platform_heritage.badge_grants WHERE id=gid AND revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='badge grant required'; END IF;
 UPDATE platform_heritage.badge_grants SET revoked_at=clock_timestamp(),revoked_by=a WHERE id=gid;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('badge_revoked',a,s,req);
 RETURN jsonb_build_object('ok',true);
END$$;

-- 公開：單一出版版本上的生效標章（未核准/未發布項目一律回空陣列，不洩漏存在性）
CREATE FUNCTION platform_heritage.public_badges(pub text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,platform_heritage AS $$
DECLARE arr jsonb;
BEGIN
 IF pub IS NULL OR pub!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('badges','[]'::jsonb); END IF;
 IF NOT EXISTS(SELECT 1 FROM platform_heritage.public_items WHERE id=pub) THEN
  RETURN jsonb_build_object('badges','[]'::jsonb);
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('code',b.code,'label',b.label) ORDER BY g.granted_at DESC),'[]'::jsonb) INTO arr
 FROM platform_heritage.badge_grants g
 JOIN platform_heritage.official_badges b ON b.id=g.badge_id
 WHERE g.publication_id=pub AND g.revoked_at IS NULL;
 RETURN jsonb_build_object('badges',arr);
END$$;

-- 公開：跨來源索引（public_items 核准/可視過濾 + 生效標章彙整；keyset 分頁）
CREATE FUNCTION platform_heritage.public_index(q jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,platform_heritage AS $$
DECLARE
 v_category text; v_kind text; v_limit integer; v_after_at text; v_after_id text;
 arr jsonb; cnt integer; total integer; last_at text; last_id text; p record; has_more boolean;
BEGIN
 IF q IS NULL OR jsonb_typeof(q)<>'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query'; END IF;
 v_category:=NULLIF(btrim(COALESCE(q->>'category','')),'');
 IF v_category IS NOT NULL AND (length(v_category)>80) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query'; END IF;
 v_kind:=NULLIF(q->>'kind','');
 IF v_kind IS NOT NULL AND v_kind NOT IN ('culture','places') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query'; END IF;
 BEGIN
  v_limit:=COALESCE((q->>'limit')::integer,20);
 EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query';
 END;
 IF v_limit<1 OR v_limit>50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query'; END IF;
 IF q ? 'afterAt' OR q ? 'afterId' THEN
  IF NOT (q ? 'afterAt' AND q ? 'afterId') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query'; END IF;
  v_after_at:=q->>'afterAt';
  IF v_after_at IS NULL OR v_after_at!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' THEN
   RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query';
  END IF;
  v_after_id:=q->>'afterId';
  IF v_after_id IS NULL OR v_after_id!~'^[a-f0-9]{64}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid query'; END IF;
 END IF;
 SELECT count(*) INTO total FROM platform_heritage.public_items p
  WHERE (v_category IS NULL OR btrim(p.category)=v_category)
    AND (v_kind IS NULL OR p.kind=v_kind);
 arr:='[]'::jsonb; cnt:=0;
 FOR p IN
  SELECT p.id,p.kind,p.category,p.title,p.tribes,p.visibility,p."publishedAt",
   (SELECT COALESCE(jsonb_agg(jsonb_build_object('code',b.code,'label',b.label) ORDER BY g.granted_at DESC),'[]'::jsonb)
    FROM platform_heritage.badge_grants g
    JOIN platform_heritage.official_badges b ON b.id=g.badge_id
    WHERE g.publication_id=p.id AND g.revoked_at IS NULL) AS badges
  FROM platform_heritage.public_items p
  WHERE (v_category IS NULL OR btrim(p.category)=v_category)
    AND (v_kind IS NULL OR p.kind=v_kind)
    AND (v_after_at IS NULL OR (p."publishedAt",p.id)<(v_after_at,v_after_id))
  ORDER BY p."publishedAt" DESC,p.id DESC LIMIT v_limit
 LOOP
  cnt:=cnt+1;
  arr:=arr||jsonb_build_object('publicationId',p.id,'kind',p.kind,'category',p.category,'title',p.title,
   'tribes',p.tribes,'visibility',p.visibility,'badges',p.badges,'publishedAt',p."publishedAt");
  last_at:=p."publishedAt"; last_id:=p.id;
 END LOOP;
 has_more:=false;
 IF cnt=v_limit THEN
  SELECT EXISTS(
   SELECT 1 FROM platform_heritage.public_items p
   WHERE (v_category IS NULL OR btrim(p.category)=v_category)
     AND (v_kind IS NULL OR p.kind=v_kind)
     AND (v_after_at IS NULL OR (p."publishedAt",p.id)<(v_after_at,v_after_id))
     AND (p."publishedAt",p.id)<(last_at,last_id)
  ) INTO has_more;
 END IF;
 RETURN jsonb_build_object('total',total,'items',arr,
  'nextCursor',CASE WHEN has_more THEN encode(convert_to(jsonb_build_object('at',last_at,'id',last_id)::text,'UTF8'),'base64url') END);
END$$;

-- 稽核事件白名單擴充（沿用 027/028 的動態合併模式）
DO $$
DECLARE cons record; base text; evs text[]; addl text[]:=ARRAY['badge_created','badge_list_viewed','badge_granted','badge_revoked'];
BEGIN
 SELECT conname, pg_get_constraintdef(oid) AS def INTO cons
  FROM pg_constraint
  WHERE conrelid='identity.audit'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) LIKE '%event%'
  LIMIT 1;
 IF cons.conname IS NULL THEN RAISE EXCEPTION 'identity.audit event constraint not found'; END IF;
 base := COALESCE(substring(cons.def from 'IN \((.*)\)'), substring(cons.def from 'ARRAY\[(.*)\]'));
 IF base IS NULL THEN RAISE EXCEPTION 'unexpected constraint shape: %', cons.def; END IF;
 evs := ARRAY(SELECT btrim(split_part(btrim(v), '::', 1), chr(39)) FROM unnest(string_to_array(base, ',')) v WHERE length(btrim(v))>0);
 evs := (SELECT array_agg(DISTINCT v) FROM unnest(evs || addl) AS v);
 EXECUTE format('ALTER TABLE identity.audit DROP CONSTRAINT %I', cons.conname);
 EXECUTE format('ALTER TABLE identity.audit ADD CHECK(event IN (%s))',
   (SELECT string_agg(quote_literal(v), ',') FROM unnest(evs) v));
END $$;

REVOKE ALL ON platform_heritage.official_badges,platform_heritage.badge_grants FROM PUBLIC,pinu_identity_runtime,status_reader_writer;
REVOKE ALL ON FUNCTION
 platform_heritage.create_badge(uuid,uuid,text,text,text,text),
 platform_heritage.list_badges(uuid,uuid,boolean,integer,timestamptz,uuid,text),
 platform_heritage.grant_badge(uuid,uuid,uuid,text,text,text),
 platform_heritage.revoke_badge(uuid,uuid,uuid,text,text),
 platform_heritage.public_badges(text),
 platform_heritage.public_index(jsonb)
FROM PUBLIC,pinu_identity_runtime,status_reader_writer;
GRANT EXECUTE ON FUNCTION
 platform_heritage.create_badge(uuid,uuid,text,text,text,text),
 platform_heritage.list_badges(uuid,uuid,boolean,integer,timestamptz,uuid,text),
 platform_heritage.grant_badge(uuid,uuid,uuid,text,text,text),
 platform_heritage.revoke_badge(uuid,uuid,uuid,text,text)
 TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION
 platform_heritage.public_badges(text),
 platform_heritage.public_index(jsonb)
 TO status_reader_writer;

COMMIT;
