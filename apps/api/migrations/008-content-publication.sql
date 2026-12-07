BEGIN;
ALTER TABLE identity.grants DROP CONSTRAINT grants_check;
ALTER TABLE identity.grants ADD CONSTRAINT grants_check CHECK((role='member' AND scope='self') OR (role IN ('content-editor','content-reviewer','content-publisher') AND scope IN ('home','news','events')) OR (role='system-operator' AND scope='system'));
CREATE SCHEMA platform_content;
REVOKE ALL ON SCHEMA platform_content FROM PUBLIC;
CREATE FUNCTION platform_content.safe_text(x jsonb,minimum integer,maximum integer) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_typeof(x)='string' AND length(x#>>'{}') BETWEEN minimum AND maximum AND (x#>>'{}')=btrim(x#>>'{}') AND (x#>>'{}')!~'[[:cntrl:]]',false)
$$;
CREATE FUNCTION platform_content.keys(x jsonb,k text[]) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(x)='object' THEN (SELECT count(*)=cardinality(k) FROM jsonb_object_keys(x)) AND x ?& k ELSE false END
$$;
CREATE FUNCTION platform_content.instant(x jsonb) RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 IF jsonb_typeof(x)<>'string' OR (x#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z$' THEN RETURN NULL; END IF;
 RETURN (x#>>'{}')::timestamptz;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL;
END$$;
CREATE FUNCTION platform_content.safe_url(x jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(x='null'::jsonb OR (platform_content.safe_text(x,1,1000) AND (x#>>'{}')~'^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:443)?([/?#][^[:space:]]*)?$' AND (x#>>'{}')!~'^https://[^/?#]*\.invalid([/:?#]|$)'),false)
$$;
CREATE FUNCTION platform_content.valid_window(x jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(x='null'::jsonb OR (platform_content.keys(x,ARRAY['from','until','rank']) AND platform_content.instant(x->'from')<platform_content.instant(x->'until') AND jsonb_typeof(x->'rank')='number' AND (x->>'rank')~'^[0-9]{1,4}$' AND (x->>'rank')::numeric BETWEEN 0 AND 1000),false)
$$;
CREATE FUNCTION platform_content.valid_payload(k text,p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE e jsonb; b jsonb; t jsonb; length_total integer:=0; tag_count integer;
BEGIN
 IF NOT platform_content.keys(p,ARRAY['title','indigenousTitle','summary','blocks','category','publisher','villageLabel','tags','sourceName','sourceUrl','license','featured','announcement','event','relatedEventId']) OR octet_length(p::text)>48000 THEN RETURN false; END IF;
 IF NOT (platform_content.safe_text(p->'title',1,160) AND platform_content.safe_text(p->'indigenousTitle',0,160) AND platform_content.safe_text(p->'summary',1,500) AND platform_content.safe_text(p->'publisher',1,120) AND platform_content.safe_text(p->'villageLabel',0,120) AND platform_content.safe_text(p->'sourceName',1,200) AND platform_content.safe_text(p->'license',1,200) AND platform_content.safe_url(p->'sourceUrl') AND platform_content.valid_window(p->'featured') AND platform_content.valid_window(p->'announcement')) THEN RETURN false; END IF;
 IF jsonb_typeof(p->'blocks')<>'array' OR jsonb_typeof(p->'tags')<>'array' THEN RETURN false;END IF;
 IF jsonb_array_length(p->'blocks') NOT BETWEEN 1 AND 30 OR jsonb_array_length(p->'tags')>12 THEN RETURN false;END IF;
 FOR b IN SELECT value FROM jsonb_array_elements(p->'blocks') LOOP
  IF NOT platform_content.keys(b,ARRAY['type','text']) OR b->>'type' NOT IN ('heading','paragraph') OR NOT platform_content.safe_text(b->'text',1,CASE WHEN b->>'type'='heading' THEN 160 ELSE 2000 END) THEN RETURN false;END IF;
  length_total:=length_total+length(b->>'text');
 END LOOP;
 IF length_total>10000 THEN RETURN false;END IF;
 FOR t IN SELECT value FROM jsonb_array_elements(p->'tags') LOOP IF NOT platform_content.safe_text(t,1,40) THEN RETURN false;END IF;END LOOP;
 SELECT count(DISTINCT value) INTO tag_count FROM jsonb_array_elements_text(p->'tags');
 IF tag_count<>jsonb_array_length(p->'tags') THEN RETURN false;END IF;
 IF k='news' THEN RETURN coalesce(p->>'category' IN ('village','culture','language','ritual','public','platform') AND p->'event'='null'::jsonb AND (p->'relatedEventId'='null'::jsonb OR (p->>'relatedEventId')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),false);END IF;
 IF k<>'events' OR p->>'category' NOT IN ('ritual','culture','course','performance') OR p->'announcement'<>'null'::jsonb OR p->'relatedEventId'<>'null'::jsonb THEN RETURN false;END IF;
 e:=p->'event';
 IF NOT platform_content.keys(e,ARRAY['dateState','startsAt','endsAt','allDay','override','organizer','place','locationVisibility','participation','participationNotes','recordingNotes','registrationMode','registrationUrl','registrationOpensAt','registrationClosesAt']) THEN RETURN false;END IF;
 IF NOT coalesce(e->>'dateState' IN ('confirmed','pending') AND jsonb_typeof(e->'allDay')='boolean' AND e->>'override' IN ('none','postponed','cancelled') AND platform_content.safe_text(e->'organizer',1,120) AND (e->'place'='null'::jsonb OR platform_content.safe_text(e->'place',1,200)) AND e->>'locationVisibility' IN ('public','withheld') AND e->>'participation' IN ('public','restricted','closed') AND platform_content.safe_text(e->'participationNotes',0,500) AND platform_content.safe_text(e->'recordingNotes',0,500),false) THEN RETURN false;END IF;
 IF e->>'locationVisibility'='withheld' AND e->'place'<>'null'::jsonb THEN RETURN false;END IF;
 IF e->>'participation'<>'public' AND (e->>'locationVisibility'<>'withheld' OR e->'place'<>'null'::jsonb OR length(e->>'participationNotes')=0) THEN RETURN false;END IF;
 IF e->>'dateState'='pending' THEN
  IF e->'startsAt'<>'null'::jsonb OR e->'endsAt'<>'null'::jsonb OR (e->>'allDay')::boolean THEN RETURN false;END IF;
 ELSE
  IF NOT coalesce(platform_content.instant(e->'startsAt')<platform_content.instant(e->'endsAt'),false) THEN RETURN false;END IF;
  IF (e->>'allDay')::boolean AND (((platform_content.instant(e->'startsAt') AT TIME ZONE 'Asia/Taipei')::time)<>time '00:00' OR ((platform_content.instant(e->'endsAt') AT TIME ZONE 'Asia/Taipei')::time)<>time '00:00') THEN RETURN false;END IF;
 END IF;
 IF e->>'registrationMode' IN ('none','unconfigured') THEN RETURN e->'registrationUrl'='null'::jsonb AND e->'registrationOpensAt'='null'::jsonb AND e->'registrationClosesAt'='null'::jsonb;END IF;
 RETURN coalesce(e->>'registrationMode'='external' AND e->>'participation'='public' AND e->>'dateState'='confirmed' AND jsonb_typeof(e->'registrationUrl')='string' AND platform_content.safe_url(e->'registrationUrl') AND platform_content.instant(e->'registrationOpensAt')<platform_content.instant(e->'registrationClosesAt') AND platform_content.instant(e->'registrationClosesAt')<=platform_content.instant(e->'endsAt'),false);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_parameter_value THEN RETURN false;
END$$;
CREATE TABLE platform_content.documents(
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('news','events')),
 slug text NOT NULL CHECK(length(slug)<=100 AND slug~'^[a-z0-9]+(-[a-z0-9]+)*$'),
 owner_id uuid NOT NULL REFERENCES identity.accounts(id),
 reviewer_id uuid REFERENCES identity.accounts(id),
 state text NOT NULL CHECK(state IN ('draft','submitted','returned','approved','scheduled','published','withdrawn','archived')),
 version integer NOT NULL CHECK(version>0),
 revision integer NOT NULL CHECK(revision>0),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=400),
 rights_evidence text, culture_evidence text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(reviewer_id IS NULL OR reviewer_id<>owner_id),
 UNIQUE(kind,slug),UNIQUE(id,kind)
);
CREATE TABLE platform_content.revisions(
 document_id uuid NOT NULL,kind text NOT NULL,revision integer NOT NULL CHECK(revision>0),
 payload jsonb NOT NULL,
 created_by uuid NOT NULL REFERENCES identity.accounts(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(document_id,revision),
 FOREIGN KEY(document_id,kind) REFERENCES platform_content.documents(id,kind),
 CHECK(platform_content.valid_payload(kind,payload))
);
ALTER TABLE platform_content.documents ADD CONSTRAINT working_revision_fk FOREIGN KEY(id,revision) REFERENCES platform_content.revisions(document_id,revision) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE platform_content.publications(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 document_id uuid NOT NULL, revision integer NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES identity.accounts(id),
 publisher_id uuid NOT NULL REFERENCES identity.accounts(id),
 rights_evidence text NOT NULL CHECK(length(btrim(rights_evidence)) BETWEEN 1 AND 500),
 culture_evidence text NOT NULL CHECK(length(btrim(culture_evidence)) BETWEEN 1 AND 500),
 effective_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 cancelled_at timestamptz,withdrawn_at timestamptz,
 CHECK(reviewer_id<>publisher_id),
 CHECK(cancelled_at IS NULL OR cancelled_at<effective_at),
 CHECK(withdrawn_at IS NULL OR withdrawn_at>=effective_at),
 FOREIGN KEY(document_id,revision) REFERENCES platform_content.revisions(document_id,revision),
 UNIQUE(document_id,revision)
);
CREATE INDEX publications_effective ON platform_content.publications(document_id,effective_at DESC,id DESC);
CREATE TABLE platform_content.audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 document_id uuid NOT NULL REFERENCES platform_content.documents(id),
 actor_id uuid NOT NULL REFERENCES identity.accounts(id),
 action text NOT NULL CHECK(action IN ('create','save','submit','return','approve','publish','schedule','revise','cancelSchedule','withdraw','archive')),
 version integer NOT NULL,revision integer NOT NULL,note text NOT NULL,
 request_id text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(document_id,version),FOREIGN KEY(document_id,revision) REFERENCES platform_content.revisions(document_id,revision)
);
CREATE TRIGGER immutable_content_revisions BEFORE UPDATE OR DELETE ON platform_content.revisions FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE TRIGGER immutable_content_audit BEFORE UPDATE OR DELETE ON platform_content.audit FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE FUNCTION platform_content.protect_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'publication history is immutable';END IF;
 IF (to_jsonb(NEW)-'cancelled_at'-'withdrawn_at')<>(to_jsonb(OLD)-'cancelled_at'-'withdrawn_at') OR (OLD.cancelled_at IS NOT NULL AND NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at) OR (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at) THEN RAISE EXCEPTION 'publication history is immutable';END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER protect_content_publication BEFORE UPDATE OR DELETE ON platform_content.publications FOR EACH ROW EXECUTE FUNCTION platform_content.protect_publication();
CREATE FUNCTION platform_content.utc(t timestamptz) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$ SELECT to_char(t AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;
CREATE FUNCTION platform_content.window_active(w jsonb,t timestamptz) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT coalesce(platform_content.instant(w->'from')<=t AND t<platform_content.instant(w->'until'),false) $$;
CREATE FUNCTION platform_content.event_state(e jsonb,t timestamptz) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN e='null'::jsonb THEN NULL WHEN e->>'override'<>'none' THEN e->>'override' WHEN e->>'dateState'='pending' THEN 'pending' WHEN t<platform_content.instant(e->'startsAt') THEN 'upcoming' WHEN t<platform_content.instant(e->'endsAt') THEN 'ongoing' ELSE 'ended' END
$$;
CREATE FUNCTION platform_content.registration_state(e jsonb,t timestamptz) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN e='null'::jsonb THEN NULL WHEN e->>'registrationMode'<>'external' THEN e->>'registrationMode' WHEN e->>'override'<>'none' OR t>=platform_content.instant(e->'registrationClosesAt') THEN 'closed' WHEN t<platform_content.instant(e->'registrationOpensAt') THEN 'not-open' ELSE 'open' END
$$;
-- Select latest effective non-cancelled version first, then apply withdrawal. Never resurrect older versions.
CREATE VIEW platform_content.current_publication AS
 SELECT DISTINCT ON(document_id) * FROM platform_content.publications WHERE effective_at<=statement_timestamp() AND cancelled_at IS NULL ORDER BY document_id,effective_at DESC,id DESC;
CREATE VIEW platform_content.public_items AS
 SELECT d.id,d.kind,d.slug,r.revision,p.effective_at AS published_at,r.created_at AS updated_at,r.payload,
 platform_content.window_active(r.payload->'featured',statement_timestamp()) AS featured_active,
 platform_content.window_active(r.payload->'announcement',statement_timestamp()) AS announcement_active,
 platform_content.event_state(r.payload->'event',statement_timestamp()) AS event_state,
 platform_content.registration_state(r.payload->'event',statement_timestamp()) AS registration_state,
 platform_content.instant(r.payload->'event'->'startsAt') AS event_start,
 platform_content.instant(r.payload->'event'->'endsAt') AS event_end
 FROM platform_content.current_publication p JOIN platform_content.documents d ON d.id=p.document_id JOIN platform_content.revisions r ON r.document_id=d.id AND r.revision=p.revision
 WHERE p.withdrawn_at IS NULL AND (d.kind='news' OR r.payload->'event'->>'participation'='public');
CREATE FUNCTION platform_content.roles_for(a uuid,s uuid,k text) RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[];
BEGIN
 IF k NOT IN ('news','events') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='invalid scope';END IF;
 PERFORM 1 FROM identity.sessions i JOIN identity.accounts u ON u.id=i.account_id WHERE i.id=s AND i.account_id=a AND u.active AND u.validation_only AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp() AND i.last_seen_at>clock_timestamp()-interval '30 minutes' AND i.level IN ('totp','passkey') FOR SHARE OF i,u;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='strong session required';END IF;
 SELECT coalesce(array_agg(role),ARRAY[]::text[]) INTO roles FROM (SELECT role FROM identity.grants WHERE account_id=a AND scope=k AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE) g;
 IF NOT EXISTS(SELECT 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())) OR NOT (roles&&ARRAY['content-editor','content-reviewer','content-publisher']) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='content scope required';END IF;
 RETURN roles;
END$$;
CREATE VIEW platform_content.working_items AS SELECT d.*,r.payload,r.payload->>'title' AS title,
 CASE WHEN d.state='scheduled' AND EXISTS(SELECT 1 FROM platform_content.publications p WHERE p.document_id=d.id AND p.revision=d.revision AND p.effective_at<=statement_timestamp() AND p.cancelled_at IS NULL AND p.withdrawn_at IS NULL) THEN 'published' ELSE d.state END AS effective_state,
 (SELECT p.effective_at FROM platform_content.publications p WHERE p.document_id=d.id AND p.revision=d.revision AND p.cancelled_at IS NULL ORDER BY p.id DESC LIMIT 1) AS publish_at,
 EXISTS(SELECT 1 FROM platform_content.public_items p WHERE p.id=d.id) AS has_public_version
 FROM platform_content.documents d JOIN platform_content.revisions r ON r.document_id=d.id AND r.revision=d.revision;
CREATE FUNCTION platform_content.private_item(d platform_content.working_items,detail boolean) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',d.id,'kind',d.kind,'slug',d.slug,'ownerId',d.owner_id,'reviewerId',d.reviewer_id,'state',d.effective_state,'version',d.version,'revision',d.revision,'updatedAt',platform_content.utc(d.updated_at),'title',d.title,'publishAt',platform_content.utc(d.publish_at),'hasPublicVersion',d.has_public_version)
 || CASE WHEN detail THEN jsonb_build_object('payload',d.payload,'note',d.note,'rightsEvidence',d.rights_evidence,'cultureEvidence',d.culture_evidence) ELSE '{}'::jsonb END
$$;
CREATE FUNCTION platform_content.list_documents(a uuid,s uuid,k text,p integer,n integer,wanted uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[];total integer;items jsonb;detail jsonb;
BEGIN
 roles:=platform_content.roles_for(a,s,k);
 IF p NOT BETWEEN 1 AND 2000 OR n NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid pagination';END IF;
 SELECT count(*) INTO total FROM platform_content.working_items d WHERE d.kind=k AND (('content-editor'=ANY(roles) AND d.owner_id=a) OR ('content-reviewer'=ANY(roles) AND d.effective_state NOT IN ('draft','archived')) OR ('content-publisher'=ANY(roles) AND (d.effective_state IN ('approved','published','scheduled','withdrawn') OR d.has_public_version)));
 SELECT coalesce(jsonb_agg(platform_content.private_item(d.item,false) ORDER BY d.updated_at DESC,d.id),'[]'::jsonb) INTO items FROM (
 SELECT d AS item,d.updated_at,d.id FROM platform_content.working_items d WHERE d.kind=k AND (('content-editor'=ANY(roles) AND d.owner_id=a) OR ('content-reviewer'=ANY(roles) AND d.effective_state NOT IN ('draft','archived')) OR ('content-publisher'=ANY(roles) AND (d.effective_state IN ('approved','published','scheduled','withdrawn') OR d.has_public_version))) ORDER BY updated_at DESC,id LIMIT n OFFSET (p-1)*n
 ) d;
 IF wanted IS NOT NULL THEN SELECT platform_content.private_item(d,true) INTO detail FROM platform_content.working_items d WHERE d.id=wanted AND d.kind=k AND (('content-editor'=ANY(roles) AND d.owner_id=a) OR ('content-reviewer'=ANY(roles) AND d.effective_state NOT IN ('draft','archived')) OR ('content-publisher'=ANY(roles) AND (d.effective_state IN ('approved','published','scheduled','withdrawn') OR d.has_public_version)));IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;END IF;
 RETURN jsonb_build_object('total',total,'page',p,'limit',n,'items',items,'detail',detail);
END$$;
CREATE FUNCTION platform_content.apply_document(a uuid,s uuid,k text,target uuid,expected integer,act text,input jsonb,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[]; d platform_content.documents%ROWTYPE; p jsonb; note text; at_time timestamptz:=clock_timestamp(); effective timestamptz; current_state text;
BEGIN
 roles:=platform_content.roles_for(a,s,k);
 note:=input->>'note';
 IF act NOT IN ('create','save','submit','return','approve','publish','schedule','revise','cancelSchedule','withdraw','archive') OR NOT platform_content.safe_text(input->'note',CASE WHEN act='create' THEN 0 ELSE 1 END,400) OR req IS NULL OR length(req)>128 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid action';END IF;
 IF act='create' THEN
  IF NOT 'content-editor'=ANY(roles) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='editor required';END IF;
  IF expected<>0 OR NOT platform_content.valid_payload(k,input->'payload') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid draft';END IF;
  INSERT INTO platform_content.documents(id,kind,slug,owner_id,state,version,revision,note) VALUES(target,k,input->>'slug',a,'draft',1,1,note) RETURNING * INTO d;
  INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(target,k,1,input->'payload',a);
 ELSE
  SELECT * INTO d FROM platform_content.documents WHERE id=target AND kind=k FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;
  SELECT effective_state,payload INTO current_state,p FROM platform_content.working_items WHERE id=target;
  IF act IN ('save','submit','revise','archive') AND NOT ('content-editor'=ANY(roles) AND d.owner_id=a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='editor owner required';END IF;
  IF act IN ('return','approve') AND NOT ('content-reviewer'=ANY(roles) AND d.owner_id<>a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='independent reviewer required';END IF;
  IF act IN ('publish','schedule','withdraw','cancelSchedule') AND NOT 'content-publisher'=ANY(roles) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='publisher required';END IF;
  IF expected<>d.version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='version conflict';END IF;
  IF (act IN ('save','submit','archive') AND current_state NOT IN ('draft','returned')) OR (act IN ('return','approve') AND current_state<>'submitted') OR (act IN ('publish','schedule') AND current_state<>'approved') OR (act='revise' AND current_state NOT IN ('published','withdrawn')) OR (act='cancelSchedule' AND current_state<>'scheduled') THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='state conflict';END IF;
  IF act IN ('publish','schedule','withdraw','cancelSchedule') AND NOT EXISTS(SELECT 1 FROM identity.sessions WHERE id=s AND account_id=a AND created_at>clock_timestamp()-interval '5 minutes') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='fresh strong login required';END IF;
  IF act='save' OR act='revise' THEN
   IF act='save' THEN p:=input->'payload';END IF;
   IF NOT platform_content.valid_payload(k,p) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid payload';END IF;
   d.revision:=d.revision+1;INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(target,k,d.revision,p,a);
   d.state:='draft';d.reviewer_id:=NULL;d.rights_evidence:=NULL;d.culture_evidence:=NULL;
  ELSIF act='submit' THEN d.state:='submitted';d.reviewer_id:=NULL;d.rights_evidence:=NULL;d.culture_evidence:=NULL;
  ELSIF act='return' THEN d.state:='returned';d.reviewer_id:=NULL;d.rights_evidence:=NULL;d.culture_evidence:=NULL;
  ELSIF act='approve' THEN
   IF NOT platform_content.safe_text(input->'rightsEvidence',1,500) OR NOT platform_content.safe_text(input->'cultureEvidence',1,500) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='rights and culture evidence required';END IF;
   d.state:='approved';d.reviewer_id:=a;d.rights_evidence:=input->>'rightsEvidence';d.culture_evidence:=input->>'cultureEvidence';
  ELSIF act IN ('publish','schedule') THEN
   IF d.owner_id=a OR d.reviewer_id=a OR d.reviewer_id IS NULL OR d.rights_evidence IS NULL OR d.culture_evidence IS NULL OR (k='events' AND p->'event'->>'participation'<>'public') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='independent publication and public cultural scope required';END IF;
   effective:=CASE WHEN act='publish' THEN at_time ELSE platform_content.instant(input->'publishAt') END;
   IF effective IS NULL OR (act='schedule' AND effective<=at_time) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='future publication time required';END IF;
   IF EXISTS(SELECT 1 FROM platform_content.publications x WHERE x.document_id=target AND x.effective_at>at_time AND x.cancelled_at IS NULL) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='pending publication exists';END IF;
   IF p->'relatedEventId'<>'null'::jsonb AND NOT EXISTS(SELECT 1 FROM platform_content.public_items x WHERE x.id=(p->>'relatedEventId')::uuid AND x.kind='events') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='related event unavailable';END IF;
   INSERT INTO platform_content.publications(document_id,revision,reviewer_id,publisher_id,rights_evidence,culture_evidence,effective_at) VALUES(target,d.revision,d.reviewer_id,a,d.rights_evidence,d.culture_evidence,effective);
   d.state:=CASE WHEN act='schedule' THEN 'scheduled' ELSE 'published' END;
  ELSIF act='cancelSchedule' THEN
   UPDATE platform_content.publications SET cancelled_at=at_time WHERE document_id=target AND revision=d.revision AND effective_at>at_time AND cancelled_at IS NULL;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='schedule already effective';END IF;
   d.state:='approved';
   -- Cancelled versions retain evidence; a new immutable working revision is required to schedule again.
   d.revision:=d.revision+1;INSERT INTO platform_content.revisions(document_id,kind,revision,payload,created_by) VALUES(target,k,d.revision,p,a);
   d.state:='returned';d.reviewer_id:=NULL;d.rights_evidence:=NULL;d.culture_evidence:=NULL;
  ELSIF act='withdraw' THEN
   IF NOT EXISTS(SELECT 1 FROM platform_content.public_items WHERE id=target) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='no visible publication';END IF;
   UPDATE platform_content.publications SET cancelled_at=at_time WHERE document_id=target AND effective_at>at_time AND cancelled_at IS NULL;
   UPDATE platform_content.publications SET withdrawn_at=at_time WHERE document_id=target AND effective_at<=at_time AND cancelled_at IS NULL AND withdrawn_at IS NULL;
   d.state:='withdrawn';d.reviewer_id:=NULL;d.rights_evidence:=NULL;d.culture_evidence:=NULL;
  ELSIF act='archive' THEN IF EXISTS(SELECT 1 FROM platform_content.public_items WHERE id=target) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='withdraw live publication before archiving';END IF; d.state:='archived';END IF;
  UPDATE platform_content.documents SET state=d.state,version=version+1,revision=d.revision,reviewer_id=d.reviewer_id,rights_evidence=d.rights_evidence,culture_evidence=d.culture_evidence,note=note,updated_at=at_time WHERE id=target RETURNING * INTO d;
 END IF;
 INSERT INTO platform_content.audit(document_id,actor_id,action,version,revision,note,request_id) VALUES(d.id,a,act,d.version,d.revision,note,req);
 RETURN jsonb_build_object('id',d.id,'version',d.version,'revision',d.revision,'state',d.state);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_content FROM PUBLIC,pinu_identity_runtime,status_reader_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_content FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_content TO pinu_identity_runtime,status_reader_writer;
GRANT SELECT ON platform_content.public_items TO status_reader_writer;
GRANT EXECUTE ON FUNCTION platform_content.utc(timestamptz),platform_content.window_active(jsonb,timestamptz),platform_content.event_state(jsonb,timestamptz),platform_content.registration_state(jsonb,timestamptz),platform_content.instant(jsonb) TO status_reader_writer;
GRANT EXECUTE ON FUNCTION platform_content.list_documents(uuid,uuid,text,integer,integer,uuid),platform_content.apply_document(uuid,uuid,text,uuid,integer,text,jsonb,text) TO pinu_identity_runtime;
COMMIT;
