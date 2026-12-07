-- R25: extend the existing content publication model; no production content seeds.
BEGIN;
ALTER TABLE identity.grants DROP CONSTRAINT grants_check;
ALTER TABLE identity.grants ADD CONSTRAINT grants_check CHECK((role='member' AND scope='self') OR (role IN ('content-editor','content-reviewer','content-publisher') AND scope IN ('home','news','events','knowledge')) OR (role='content-reviewer' AND scope='social') OR (role='system-operator' AND scope='system') OR (role='support-agent' AND scope='support'));
ALTER TABLE platform_content.documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE platform_content.documents ADD CONSTRAINT documents_kind_check CHECK(kind IN ('news','events','knowledge'));
CREATE FUNCTION platform_content.valid_knowledge(m jsonb,blocks integer) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE key text; v jsonb; allowed text[]; bound integer;
BEGIN
 IF NOT platform_content.keys(m,ARRAY['format','functions','problemTypes','keywords','synonyms','appliesToVersion','relatedIds','sectionIds']) OR NOT coalesce(m->>'format' IN ('guide','faq'),false) OR NOT platform_content.safe_text(m->'appliesToVersion',1,80) THEN RETURN false;END IF;
 FOREACH key IN ARRAY ARRAY['functions','problemTypes','keywords','synonyms','relatedIds','sectionIds'] LOOP
  bound:=CASE key WHEN 'functions' THEN 17 WHEN 'problemTypes' THEN 6 WHEN 'relatedIds' THEN 8 WHEN 'sectionIds' THEN 30 ELSE 20 END;
  IF jsonb_typeof(m->key)<>'array' OR jsonb_array_length(m->key)>bound THEN RETURN false;END IF;
  IF (SELECT count(DISTINCT value) FROM jsonb_array_elements(m->key))<>jsonb_array_length(m->key) THEN RETURN false;END IF;
  FOR v IN SELECT value FROM jsonb_array_elements(m->key) LOOP
   IF jsonb_typeof(v)<>'string' THEN RETURN false;END IF;
   IF key='functions' AND (v#>>'{}') NOT IN ('navigation','search','login','profile','collections','culture','map','playback','dictionary','events','community','notifications','messages','preferences','support','android','accessibility') THEN RETURN false;END IF;
   IF key='problemTypes' AND (v#>>'{}') NOT IN ('how-to','troubleshooting','requirements','rights','account-security','other') THEN RETURN false;END IF;
   IF key IN ('keywords','synonyms') AND (NOT platform_content.safe_text(v,1,60) OR (v#>>'{}')<>normalize(v#>>'{}',NFC) OR (v#>>'{}')~'[‪-‮⁦-⁩]') THEN RETURN false;END IF;
   IF key='relatedIds' AND (v#>>'{}')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN false;END IF;
   IF key='sectionIds' AND (v#>>'{}')!~'^section-[a-z0-9][a-z0-9-]{0,79}$' THEN RETURN false;END IF;
  END LOOP;
 END LOOP;
 RETURN jsonb_array_length(m->'sectionIds')=blocks AND (m->>'appliesToVersion')=normalize(m->>'appliesToVersion',NFC) AND (m->>'appliesToVersion')!~'[‪-‮⁦-⁩]';
EXCEPTION WHEN invalid_parameter_value THEN RETURN false;
END$$;
CREATE OR REPLACE FUNCTION platform_content.valid_payload(k text,p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE e jsonb; b jsonb; t jsonb; length_total integer:=0; tag_count integer;
BEGIN
 IF k='knowledge' THEN
  IF NOT platform_content.keys(p,ARRAY['title','indigenousTitle','summary','blocks','category','publisher','villageLabel','tags','sourceName','sourceUrl','license','featured','announcement','event','relatedEventId','knowledge']) OR octet_length(p::text)>48000 OR jsonb_typeof(p->'blocks')<>'array' THEN RETURN false;END IF;
  RETURN coalesce(p->>'category' IN ('platform','account','culture','map','media','language','events','community','communication','privacy','android','accessibility') AND p->'featured'='null'::jsonb AND p->'announcement'='null'::jsonb AND p->'event'='null'::jsonb AND p->'relatedEventId'='null'::jsonb AND platform_content.valid_knowledge(p->'knowledge',jsonb_array_length(p->'blocks')) AND platform_content.valid_payload('news',(p-'knowledge')||jsonb_build_object('category','platform')),false);
 END IF;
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
CREATE OR REPLACE FUNCTION platform_content.roles_for(a uuid,s uuid,k text) RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[];
BEGIN
 IF k NOT IN ('news','events','knowledge') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='invalid scope';END IF;
 PERFORM 1 FROM identity.sessions i JOIN identity.accounts u ON u.id=i.account_id WHERE i.id=s AND i.account_id=a AND u.active AND u.validation_only AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp() AND i.last_seen_at>clock_timestamp()-interval '30 minutes' AND i.level IN ('totp','passkey') FOR SHARE OF i,u;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='strong session required';END IF;
 SELECT coalesce(array_agg(role),ARRAY[]::text[]) INTO roles FROM (SELECT role FROM identity.grants WHERE account_id=a AND scope=k AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE) g;
 IF NOT EXISTS(SELECT 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())) OR NOT (roles&&ARRAY['content-editor','content-reviewer','content-publisher']) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='content scope required';END IF;
 RETURN roles;
END$$;
CREATE OR REPLACE VIEW platform_content.public_items AS
 SELECT d.id,d.kind,d.slug,r.revision,p.effective_at AS published_at,r.created_at AS updated_at,
 CASE WHEN d.kind='knowledge' THEN jsonb_set(r.payload,'{knowledge,relatedIds}',coalesce((SELECT jsonb_agg(to_jsonb(rel.value) ORDER BY rel.ordinal) FROM jsonb_array_elements_text(r.payload->'knowledge'->'relatedIds') WITH ORDINALITY rel(value,ordinal) JOIN platform_content.documents target ON target.id=rel.value::uuid AND target.kind='knowledge' JOIN platform_content.current_publication live ON live.document_id=target.id AND live.withdrawn_at IS NULL WHERE target.id<>d.id),'[]'::jsonb)) ELSE r.payload END AS payload,
 platform_content.window_active(r.payload->'featured',statement_timestamp()) AS featured_active,
 platform_content.window_active(r.payload->'announcement',statement_timestamp()) AS announcement_active,
 platform_content.event_state(r.payload->'event',statement_timestamp()) AS event_state,
 platform_content.registration_state(r.payload->'event',statement_timestamp()) AS registration_state,
 platform_content.instant(r.payload->'event'->'startsAt') AS event_start,
 platform_content.instant(r.payload->'event'->'endsAt') AS event_end
 FROM platform_content.current_publication p JOIN platform_content.documents d ON d.id=p.document_id JOIN platform_content.revisions r ON r.document_id=d.id AND r.revision=p.revision
 WHERE p.withdrawn_at IS NULL AND (d.kind IN ('news','knowledge') OR r.payload->'event'->>'participation'='public');
CREATE OR REPLACE FUNCTION platform_content.apply_document(a uuid,s uuid,k text,target uuid,expected integer,act text,input jsonb,req text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[]; d platform_content.documents%ROWTYPE; p jsonb; action_note text; at_time timestamptz:=clock_timestamp(); effective timestamptz; current_state text;
BEGIN
 roles:=platform_content.roles_for(a,s,k);
 action_note:=input->>'note';
 IF act NOT IN ('create','save','submit','return','approve','publish','schedule','revise','cancelSchedule','withdraw','archive') OR NOT platform_content.safe_text(input->'note',CASE WHEN act='create' THEN 0 ELSE 1 END,400) OR req IS NULL OR length(req)>128 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid action';END IF;
 IF act='create' THEN
  IF NOT 'content-editor'=ANY(roles) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='editor required';END IF;
  IF expected<>0 OR NOT platform_content.valid_payload(k,input->'payload') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid draft';END IF;
  INSERT INTO platform_content.documents(id,kind,slug,owner_id,state,version,revision,note) VALUES(target,k,input->>'slug',a,'draft',1,1,action_note) RETURNING * INTO d;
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
   IF k='knowledge' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(p->'knowledge'->'relatedIds') rel(id) WHERE rel.id::uuid=target OR NOT EXISTS(SELECT 1 FROM platform_content.public_items x WHERE x.kind='knowledge' AND x.id=rel.id::uuid)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='related knowledge unavailable';END IF;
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
  UPDATE platform_content.documents SET state=d.state,version=version+1,revision=d.revision,reviewer_id=d.reviewer_id,rights_evidence=d.rights_evidence,culture_evidence=d.culture_evidence,note=action_note,updated_at=at_time WHERE id=target RETURNING * INTO d;
 END IF;
 INSERT INTO platform_content.audit(document_id,actor_id,action,version,revision,note,request_id) VALUES(d.id,a,act,d.version,d.revision,action_note,req);
 RETURN jsonb_build_object('id',d.id,'version',d.version,'revision',d.revision,'state',d.state);
END$$;
CREATE TABLE platform_content.knowledge_feedback(
 account_id uuid NOT NULL REFERENCES identity.accounts(id) ON DELETE CASCADE,
 document_id uuid NOT NULL,revision integer NOT NULL,
 version integer NOT NULL CHECK(version>0),helpful boolean,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,document_id,revision),
 FOREIGN KEY(document_id,revision) REFERENCES platform_content.revisions(document_id,revision)
);
CREATE INDEX knowledge_feedback_article ON platform_content.knowledge_feedback(document_id,revision) WHERE helpful IS NOT NULL;
CREATE FUNCTION platform_content.knowledge_history(a uuid,s uuid,target uuid,before_revision integer,page_size integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE access jsonb;items jsonb;next_before integer;
BEGIN
 IF target IS NULL OR (before_revision IS NOT NULL AND before_revision<1) OR page_size IS NULL OR page_size NOT BETWEEN 1 AND 10 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid history query';END IF;
 access:=platform_content.list_documents(a,s,'knowledge',1,1,target);
 SELECT coalesce(jsonb_agg(jsonb_build_object('revision',r.revision,'createdAt',platform_content.utc(r.created_at),'payload',r.payload,'feedback',jsonb_build_object('helpful',(SELECT count(*) FROM platform_content.knowledge_feedback f WHERE f.document_id=target AND f.revision=r.revision AND f.helpful IS TRUE),'unhelpful',(SELECT count(*) FROM platform_content.knowledge_feedback f WHERE f.document_id=target AND f.revision=r.revision AND f.helpful IS FALSE))) ORDER BY r.revision DESC),'[]'::jsonb),min(r.revision) INTO items,next_before FROM (SELECT * FROM platform_content.revisions WHERE document_id=target AND (before_revision IS NULL OR revision<before_revision) ORDER BY revision DESC LIMIT page_size) r;
 IF NOT EXISTS(SELECT 1 FROM platform_content.revisions WHERE document_id=target AND revision<next_before) THEN next_before:=NULL;END IF;
 RETURN jsonb_build_object('id',target,'items',items,'nextBefore',next_before);
END$$;
CREATE FUNCTION platform_content.knowledge_feedback_get(a uuid,s uuid,target uuid,wanted_revision integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE f platform_content.knowledge_feedback%ROWTYPE;
BEGIN
 PERFORM platform_member.require_self(a,s);
 PERFORM 1 FROM platform_content.documents WHERE id=target AND kind='knowledge' FOR SHARE;
 IF wanted_revision IS NULL OR wanted_revision<1 OR NOT EXISTS(SELECT 1 FROM platform_content.public_items WHERE id=target AND kind='knowledge' AND revision=wanted_revision) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='knowledge revision unavailable';END IF;
 SELECT * INTO f FROM platform_content.knowledge_feedback WHERE account_id=a AND document_id=target AND revision=wanted_revision;
 RETURN jsonb_build_object('id',target,'revision',wanted_revision,'version',coalesce(f.version,0),'helpful',f.helpful);
END$$;
CREATE FUNCTION platform_content.knowledge_feedback_save(a uuid,s uuid,target uuid,wanted_revision integer,expected integer,value boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current jsonb;ver integer;prev boolean;
BEGIN
 current:=platform_content.knowledge_feedback_get(a,s,target,wanted_revision);
 ver:=(current->>'version')::integer;prev:=(current->>'helpful')::boolean;
 IF expected IS NULL OR expected<0 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid feedback version';END IF;
 IF (ver=expected OR ver=expected+1) AND prev IS NOT DISTINCT FROM value THEN RETURN current||jsonb_build_object('changed',false);END IF;
 IF expected<>ver THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='feedback version conflict';END IF;
 INSERT INTO platform_content.knowledge_feedback(account_id,document_id,revision,version,helpful) VALUES(a,target,wanted_revision,ver+1,value)
 ON CONFLICT(account_id,document_id,revision) DO UPDATE SET version=excluded.version,helpful=excluded.helpful,updated_at=clock_timestamp();
 RETURN jsonb_build_object('id',target,'revision',wanted_revision,'version',ver+1,'helpful',value,'changed',true);
END$$;
CREATE FUNCTION platform_content.knowledge_function_label(k text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE k WHEN 'navigation' THEN '導覽' WHEN 'search' THEN '搜尋' WHEN 'login' THEN '登入與驗證' WHEN 'profile' THEN '個人資料' WHEN 'collections' THEN '收藏' WHEN 'culture' THEN '文化探索' WHEN 'map' THEN '部落地圖' WHEN 'playback' THEN '影音播放' WHEN 'dictionary' THEN '族語辭典' WHEN 'events' THEN '活動與消息' WHEN 'community' THEN '社群' WHEN 'notifications' THEN '通知' WHEN 'messages' THEN '私人訊息' WHEN 'preferences' THEN '偏好設定' WHEN 'support' THEN '服務與支援' WHEN 'android' THEN 'Android App' WHEN 'accessibility' THEN '無障礙' END
$$;
CREATE FUNCTION platform_content.knowledge_terms(m jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws(' ',m->>'appliesToVersion',(SELECT string_agg(x,' ') FROM jsonb_array_elements_text(m->'keywords') x),(SELECT string_agg(x,' ') FROM jsonb_array_elements_text(m->'synonyms') x),(SELECT string_agg(x||' '||platform_content.knowledge_function_label(x),' ') FROM jsonb_array_elements_text(m->'functions') x),(SELECT string_agg(x,' ') FROM jsonb_array_elements_text(m->'problemTypes') x))
$$;
REVOKE ALL ON FUNCTION platform_content.knowledge_function_label(text),platform_content.knowledge_terms(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_content.knowledge_function_label(text),platform_content.knowledge_terms(jsonb) TO status_reader_writer;
CREATE OR REPLACE VIEW platform_search.documents WITH (security_barrier=true) AS
 SELECT c.kind,c.id::text AS id,c.slug AS route_key,c.payload->>'title' AS title,
 c.payload->>'summary' AS summary,
 concat_ws(' ',(SELECT string_agg(b->>'text',' ' ORDER BY i) FROM jsonb_array_elements(c.payload->'blocks') WITH ORDINALITY b(b,i)),c.payload->>'publisher',c.payload->>'villageLabel',c.payload->'event'->>'organizer',c.payload->'event'->>'place',platform_content.knowledge_terms(c.payload->'knowledge')) AS body_text,
 concat_ws(' ',c.payload->>'indigenousTitle',(SELECT string_agg(t,' ') FROM jsonb_array_elements_text(c.payload->'tags') t),(SELECT string_agg(x,' ') FROM jsonb_array_elements_text(c.payload->'knowledge'->'keywords') x),(SELECT string_agg(x,' ') FROM jsonb_array_elements_text(c.payload->'knowledge'->'synonyms') x)) AS names,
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
CREATE OR REPLACE FUNCTION platform_search.lookup(terms text[],wanted_kind text,wanted_dialect text,sort_mode text,page_no integer,page_size integer) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF terms IS NULL OR coalesce(array_ndims(terms),1)<>1 OR cardinality(terms)>8 OR EXISTS(SELECT 1 FROM unnest(terms) t WHERE t IS NULL OR length(t) NOT BETWEEN 1 AND 80 OR t<>platform_search.norm(t) OR t~'[[:cntrl:]]')
 OR coalesce((SELECT sum(length(t)) FROM unnest(terms) t),0)>100
 OR wanted_kind IS NULL OR wanted_kind NOT IN ('all','culture','places','language','events','news','knowledge')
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
 facets AS (SELECT k.kind,count(m.id)::integer AS count FROM unnest(ARRAY['culture','places','language','events','news','knowledge']) k(kind) LEFT JOIN matched m ON m.kind=k.kind GROUP BY k.kind)
 SELECT jsonb_build_object('total',(SELECT count(*)::integer FROM scoped),'page',page_no,'limit',page_size,
 'facets',(SELECT jsonb_agg(jsonb_build_object('kind',kind,'count',count) ORDER BY kind) FROM facets),
 'items',coalesce((SELECT jsonb_agg(platform_search.hit(doc,terms,score) ORDER BY seq) FROM page_rows),'[]'::jsonb))
 INTO result;
 RETURN result;
END$$;
CREATE OR REPLACE FUNCTION platform_search.related(wanted_kind text,wanted_id text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF wanted_kind IS NULL OR wanted_kind NOT IN ('culture','places','language','events','news','knowledge') OR wanted_id IS NULL OR length(wanted_id) NOT BETWEEN 1 AND 64 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid relation source';END IF;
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
ALTER TABLE platform_search.reviewed_aliases DROP CONSTRAINT reviewed_aliases_kind_check;
ALTER TABLE platform_search.reviewed_aliases ADD CONSTRAINT reviewed_aliases_kind_check CHECK(kind IN ('culture','places','language','events','news','knowledge'));
ALTER TABLE platform_search.reviewed_edges DROP CONSTRAINT reviewed_edges_from_kind_check;
ALTER TABLE platform_search.reviewed_edges ADD CONSTRAINT reviewed_edges_from_kind_check CHECK(from_kind IN ('culture','places','language','events','news','knowledge'));
ALTER TABLE platform_search.reviewed_edges DROP CONSTRAINT reviewed_edges_to_kind_check;
ALTER TABLE platform_search.reviewed_edges ADD CONSTRAINT reviewed_edges_to_kind_check CHECK(to_kind IN ('culture','places','language','events','news','knowledge'));
REVOKE ALL ON platform_content.knowledge_feedback FROM PUBLIC,pinu_identity_runtime,status_reader_writer;
REVOKE ALL ON FUNCTION platform_content.valid_knowledge(jsonb,integer),platform_content.knowledge_history(uuid,uuid,uuid,integer,integer),platform_content.knowledge_feedback_get(uuid,uuid,uuid,integer),platform_content.knowledge_feedback_save(uuid,uuid,uuid,integer,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_content.knowledge_history(uuid,uuid,uuid,integer,integer),platform_content.knowledge_feedback_get(uuid,uuid,uuid,integer),platform_content.knowledge_feedback_save(uuid,uuid,uuid,integer,integer,boolean) TO pinu_identity_runtime;
CREATE OR REPLACE FUNCTION platform_member.valid_target(k text,i text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce((k IN ('news','events','knowledge') AND i~*'^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$') OR (k IN ('culture','places','language') AND i~'^[a-f0-9]{64}$'),false)
$$;
CREATE OR REPLACE FUNCTION platform_member.list_bookmarks(a uuid,s uuid,q text,k text,sort_mode text,n integer,after_at timestamptz,after_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR NOT platform_member.safe_text(q,0,100) OR k IS NULL OR k NOT IN ('all','culture','places','language','events','news','knowledge') OR sort_mode IS NULL OR sort_mode NOT IN ('newest','oldest') OR n IS NULL OR n NOT BETWEEN 1 AND 50 OR ((after_at IS NULL)<>(after_id IS NULL)) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid bookmark query';END IF;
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
COMMIT;
