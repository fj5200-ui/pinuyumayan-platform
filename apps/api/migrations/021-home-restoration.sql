BEGIN;

ALTER TABLE home_workflow.drafts
 ADD COLUMN restore_revision bigint REFERENCES platform_home.revisions(revision),
 ADD CONSTRAINT home_restore_older CHECK (restore_revision < base_revision);

ALTER TABLE home_workflow.events DROP CONSTRAINT events_action_check;
ALTER TABLE home_workflow.events
 ADD CONSTRAINT events_action_check CHECK (action IN ('create','save','submit','return','approve','publish','archive','restore')),
 ADD COLUMN restore_revision bigint REFERENCES platform_home.revisions(revision),
 ADD CONSTRAINT home_restore_event_source CHECK ((action='restore')=(restore_revision IS NOT NULL));

CREATE FUNCTION home_workflow.list_home_revisions(p_account uuid,p_session uuid,p_before bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_revision bigint; result jsonb;
BEGIN
 PERFORM home_workflow.roles_for(p_account,p_session);
 SELECT revision INTO STRICT current_revision FROM platform_home.public_active;
 SELECT jsonb_build_object(
  'activeRevision',current_revision,
  'items',coalesce(jsonb_agg(jsonb_build_object('revision',revision,'config',config,'publishedAt',published_at)
   ORDER BY revision DESC) FILTER (WHERE position<=10),'[]'::jsonb),
  'nextBefore',CASE WHEN count(*)>10 THEN min(revision) FILTER (WHERE position<=10) END
 ) INTO result
 FROM (
  SELECT revision,config,published_at,row_number() OVER (ORDER BY revision DESC) AS position
  FROM platform_home.revisions
  WHERE revision<current_revision AND (p_before IS NULL OR revision<p_before)
  ORDER BY revision DESC LIMIT 11
 ) page;
 RETURN result;
END$$;

CREATE FUNCTION home_workflow.create_restore_draft(p_account uuid,p_session uuid,p_id uuid,
 p_active bigint,p_source bigint,p_note text,p_request text,p_config jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_revision bigint; historical_config jsonb;
BEGIN
 IF NOT 'content-editor'=ANY(home_workflow.roles_for(p_account,p_session)) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='editor required';
 END IF;
 IF p_source IS NULL OR p_active IS NULL OR p_source<1 OR p_source>=p_active OR p_note IS NULL
  OR length(p_note) NOT BETWEEN 1 AND 240 OR p_note<>btrim(p_note) OR p_note~'[<>&[:cntrl:]]'
  OR p_request IS NULL OR length(p_request)>128 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid restoration input';
 END IF;
 SELECT revision INTO STRICT current_revision FROM platform_home.active_revision WHERE singleton FOR SHARE;
 IF current_revision<>p_active THEN
  RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='active homepage revision changed';
 END IF;
 SELECT config INTO historical_config FROM platform_home.revisions WHERE revision=p_source;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='source revision unavailable'; END IF;
 IF historical_config IS DISTINCT FROM p_config THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='restoration source mismatch';
 END IF;
 INSERT INTO home_workflow.drafts(id,author_id,base_revision,restore_revision,config,note)
 VALUES(p_id,p_account,current_revision,p_source,historical_config,p_note)
 ON CONFLICT(id) DO NOTHING;
 IF FOUND THEN
  INSERT INTO home_workflow.events(draft_id,actor_id,action,version,config,note,request_id,restore_revision)
  VALUES(p_id,p_account,'restore',1,historical_config,p_note,p_request,p_source);
 ELSIF NOT EXISTS (
  SELECT 1 FROM home_workflow.drafts d JOIN home_workflow.events e ON e.draft_id=d.id
  WHERE d.id=p_id AND d.author_id=p_account AND d.base_revision=current_revision
   AND e.action='restore' AND e.version=1 AND e.restore_revision=p_source AND e.note=p_note
 ) THEN
  RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='restore draft conflict';
 END IF;
 RETURN jsonb_build_object('id',p_id,'version',1,'state','draft','publishedRevision',NULL);
END$$;

CREATE FUNCTION home_workflow.read_restore_source(p_account uuid,p_session uuid,p_source bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT 'content-editor'=ANY(home_workflow.roles_for(p_account,p_session)) THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='editor required';
 END IF;
 RETURN (SELECT config FROM platform_home.revisions WHERE revision=p_source);
END$$;

REVOKE ALL ON FUNCTION home_workflow.list_home_revisions(uuid,uuid,bigint),
 home_workflow.create_restore_draft(uuid,uuid,uuid,bigint,bigint,text,text,jsonb),
 home_workflow.read_restore_source(uuid,uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION home_workflow.list_home_revisions(uuid,uuid,bigint),
 home_workflow.create_restore_draft(uuid,uuid,uuid,bigint,bigint,text,text,jsonb),
 home_workflow.read_restore_source(uuid,uuid,bigint) TO pinu_identity_runtime;
COMMIT;
