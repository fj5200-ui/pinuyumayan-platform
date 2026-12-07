BEGIN;
ALTER TABLE identity.grants DROP CONSTRAINT grants_check;
ALTER TABLE identity.grants ADD CONSTRAINT grants_check CHECK((role='member' AND scope='self') OR (role IN ('content-editor','content-reviewer','content-publisher') AND scope='home') OR (role='system-operator' AND scope='system'));
CREATE SCHEMA home_workflow;
REVOKE ALL ON SCHEMA home_workflow FROM PUBLIC;
CREATE TABLE home_workflow.drafts(
 id uuid PRIMARY KEY,
 author_id uuid NOT NULL REFERENCES identity.accounts(id),
 reviewer_id uuid REFERENCES identity.accounts(id),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','returned','approved','published','archived')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 base_revision bigint NOT NULL REFERENCES platform_home.revisions(revision),
 published_revision bigint UNIQUE REFERENCES platform_home.revisions(revision),
 config jsonb NOT NULL CHECK(jsonb_typeof(config)='object' AND octet_length(config::text)<=16000),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=240),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(reviewer_id IS NULL OR reviewer_id<>author_id),
 CHECK((state='published')=(published_revision IS NOT NULL))
);
CREATE INDEX home_workflow_updated ON home_workflow.drafts(updated_at DESC,id);
CREATE TABLE home_workflow.events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 draft_id uuid NOT NULL REFERENCES home_workflow.drafts(id),
 actor_id uuid NOT NULL REFERENCES identity.accounts(id),
 action text NOT NULL CHECK(action IN ('create','save','submit','return','approve','publish','archive')),
 version integer NOT NULL CHECK(version>0),
 config jsonb NOT NULL,
 note text NOT NULL CHECK(length(note)<=240),
 request_id text NOT NULL,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(draft_id,version)
);
CREATE TRIGGER immutable_workflow_events BEFORE UPDATE OR DELETE ON home_workflow.events FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE FUNCTION home_workflow.roles_for(p_account uuid,p_session uuid) RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[];
BEGIN
 PERFORM 1 FROM identity.sessions s JOIN identity.accounts a ON a.id=s.account_id
 WHERE s.id=p_session AND s.account_id=p_account AND a.active AND a.validation_only
 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_seen_at>clock_timestamp()-interval '30 minutes' AND s.level IN ('totp','passkey') FOR SHARE OF s,a;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='workflow strong session required'; END IF;
 SELECT coalesce(array_agg(g.role),ARRAY[]::text[]) INTO roles FROM (
 SELECT role FROM identity.grants WHERE account_id=p_account AND scope='home' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE
 ) g;
 IF NOT EXISTS(SELECT 1 FROM identity.grants WHERE account_id=p_account AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())) OR NOT (roles && ARRAY['content-editor','content-reviewer','content-publisher']) THEN
 RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='workflow role required';
 END IF;
 RETURN roles;
END$$;
CREATE FUNCTION home_workflow.list_home(p_account uuid,p_session uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[]; active record; result jsonb;
BEGIN
 roles:=home_workflow.roles_for(p_account,p_session);
 SELECT revision,config INTO STRICT active FROM platform_home.public_active;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'authorId',d.author_id,'reviewerId',d.reviewer_id,'state',d.state,'version',d.version,'baseRevision',d.base_revision,'publishedRevision',d.published_revision,'config',d.config,'note',d.note,'updatedAt',d.updated_at) ORDER BY d.updated_at DESC,d.id),'[]'::jsonb) INTO result
 FROM (SELECT * FROM home_workflow.drafts x WHERE (x.author_id=p_account AND 'content-editor'=ANY(roles))
 OR ('content-reviewer'=ANY(roles) AND x.state IN ('submitted','returned','approved','published'))
 OR ('content-publisher'=ANY(roles) AND x.state IN ('approved','published'))
 ORDER BY updated_at DESC,id LIMIT 20) d;
 RETURN jsonb_build_object('activeRevision',active.revision,'activeConfig',active.config,'drafts',result);
END$$;
CREATE FUNCTION home_workflow.apply_home(p_account uuid,p_session uuid,p_id uuid,p_expected integer,p_action text,p_edit jsonb,p_note text,p_request text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE roles text[]; d home_workflow.drafts%ROWTYPE; active record; new_revision bigint; sections jsonb; key_count integer;
BEGIN
 roles:=home_workflow.roles_for(p_account,p_session);
 IF p_action IS NULL OR p_action NOT IN ('create','save','submit','return','approve','publish','archive') OR p_note IS NULL OR length(p_note)>240 OR p_note~'[<>&[:cntrl:]]' OR p_note<>btrim(p_note) OR p_request IS NULL OR length(p_request)>128 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid workflow input'; END IF;
 IF p_action NOT IN ('create','save') AND length(p_note)=0 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='reason required'; END IF;
 IF p_action='create' THEN
  IF NOT 'content-editor'=ANY(roles) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='editor required';END IF;
  IF p_expected<>0 OR p_edit IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid create input';END IF;
  SELECT revision,config INTO STRICT active FROM platform_home.public_active;
  INSERT INTO home_workflow.drafts(id,author_id,base_revision,config,note) VALUES(p_id,p_account,active.revision,active.config,p_note) RETURNING * INTO d;
 ELSE
  SELECT * INTO d FROM home_workflow.drafts WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='draft unavailable';END IF;
  IF p_action IN ('save','submit','archive') AND NOT ('content-editor'=ANY(roles) AND d.author_id=p_account) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='draft owner required';END IF;
  IF p_action IN ('approve','return') AND NOT ('content-reviewer'=ANY(roles) AND d.author_id<>p_account) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='independent reviewer required';END IF;
  IF p_action='publish' AND NOT ('content-publisher'=ANY(roles) AND d.author_id<>p_account AND d.reviewer_id IS NOT NULL AND d.reviewer_id<>p_account) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='independent publisher required';END IF;
  IF p_expected<>d.version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='draft version conflict';END IF;
  IF (p_action IN ('save','submit','archive') AND d.state NOT IN ('draft','returned')) OR (p_action IN ('approve','return') AND d.state<>'submitted') OR (p_action='publish' AND d.state<>'approved') THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='workflow state conflict';END IF;
  IF p_action='save' THEN
   IF p_edit IS NULL OR jsonb_typeof(p_edit)<>'object' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid edit';END IF;
   SELECT count(*) INTO key_count FROM jsonb_object_keys(p_edit);
   IF key_count<>4 OR NOT (p_edit ?& ARRAY['title','summary','todayEnabled','servicesEnabled']) OR jsonb_typeof(p_edit->'title')<>'string' OR jsonb_typeof(p_edit->'summary')<>'string' OR jsonb_typeof(p_edit->'todayEnabled')<>'boolean' OR jsonb_typeof(p_edit->'servicesEnabled')<>'boolean' OR length(p_edit->>'title') NOT BETWEEN 1 AND 80 OR length(p_edit->>'summary') NOT BETWEEN 1 AND 240 OR p_edit->>'title'<>btrim(p_edit->>'title') OR p_edit->>'summary'<>btrim(p_edit->>'summary') OR (p_edit->>'title')~'[<>&[:cntrl:]]' OR (p_edit->>'summary')~'[<>&[:cntrl:]]' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid editable fields';END IF;
   SELECT jsonb_agg(CASE x.value->>'id' WHEN 'today' THEN jsonb_set(x.value,'{enabled}',p_edit->'todayEnabled') WHEN 'services' THEN jsonb_set(x.value,'{enabled}',p_edit->'servicesEnabled') ELSE x.value END ORDER BY x.ordinality) INTO sections FROM jsonb_array_elements(d.config->'sections') WITH ORDINALITY x(value,ordinality);
   d.config:=jsonb_set(jsonb_set(jsonb_set(d.config,'{title}',p_edit->'title'),'{summary}',p_edit->'summary'),'{sections}',sections);
   d.state:='draft';d.reviewer_id:=NULL;
  ELSIF p_action='submit' THEN d.state:='submitted';d.reviewer_id:=NULL;
  ELSIF p_action='return' THEN d.state:='returned';d.reviewer_id:=NULL;
  ELSIF p_action='approve' THEN d.state:='approved';d.reviewer_id:=p_account;
  ELSIF p_action='archive' THEN d.state:='archived';d.reviewer_id:=NULL;
  ELSIF p_action='publish' THEN
   -- This validation-only operation requires a recently issued strong-auth session.
   IF NOT EXISTS(SELECT 1 FROM identity.sessions WHERE id=p_session AND account_id=p_account AND created_at>clock_timestamp()-interval '5 minutes') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='fresh strong login required';END IF;
   PERFORM pg_advisory_xact_lock(2006120703);
   SELECT revision INTO STRICT active FROM platform_home.active_revision WHERE singleton FOR UPDATE;
   IF active.revision<>d.base_revision THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='active homepage revision changed';END IF;
   INSERT INTO platform_home.revisions(config,previous_revision,reason) VALUES(d.config,active.revision,left('Reviewed configuration: '||p_note,200)) RETURNING revision INTO new_revision;
   UPDATE platform_home.active_revision SET revision=new_revision WHERE singleton;
   d.state:='published';d.published_revision:=new_revision;
  END IF;
  UPDATE home_workflow.drafts SET config=d.config,state=d.state,reviewer_id=d.reviewer_id,published_revision=d.published_revision,version=version+1,note=p_note,updated_at=clock_timestamp() WHERE id=p_id RETURNING * INTO d;
 END IF;
 INSERT INTO home_workflow.events(draft_id,actor_id,action,version,config,note,request_id) VALUES(d.id,p_account,p_action,d.version,d.config,p_note,p_request);
 RETURN jsonb_build_object('id',d.id,'version',d.version,'state',d.state,'publishedRevision',d.published_revision);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA home_workflow FROM PUBLIC,pinu_identity_runtime,status_reader_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA home_workflow FROM PUBLIC;
GRANT USAGE ON SCHEMA home_workflow TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION home_workflow.list_home(uuid,uuid),home_workflow.apply_home(uuid,uuid,uuid,integer,text,jsonb,text,text) TO pinu_identity_runtime;
-- Explicitly scoped grant on the existing isolated operator fixture only.
INSERT INTO identity.grants(account_id,role,scope,expires_at)
SELECT id,'content-publisher','home',clock_timestamp()+interval '4 hours' FROM identity.accounts WHERE identifier='operator@validation.invalid' AND validation_only;
COMMIT;
