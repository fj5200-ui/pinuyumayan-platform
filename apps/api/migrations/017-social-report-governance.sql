BEGIN;
CREATE TABLE platform_social.reports(
 id uuid PRIMARY KEY,reporter_id uuid NOT NULL REFERENCES identity.accounts(id),target_id uuid NOT NULL REFERENCES platform_social.entries(id),author_id uuid NOT NULL REFERENCES identity.accounts(id),
 target_kind text NOT NULL CHECK(target_kind IN ('post','comment')),target_version integer NOT NULL CHECK(target_version>0),
 category text NOT NULL CHECK(category IN ('culture','rights','privacy','harassment','spam','other')),risk text NOT NULL CHECK(risk IN ('general','important','urgent')),
 detail text NOT NULL CHECK(platform_member.safe_text(detail,1,1000,true)),evidence text NOT NULL CHECK(platform_member.safe_text(evidence,1,3000,true)),
 state text NOT NULL CHECK(state IN ('pending','investigating','dismissed','restricted','appealed','restored','upheld')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),assigned_to uuid REFERENCES identity.accounts(id),first_reviewer uuid REFERENCES identity.accounts(id),
 decision_reason text,appeal_reason text,final_reason text,
 created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 UNIQUE(reporter_id,target_id,target_version),CHECK(reporter_id<>author_id),
 CHECK(assigned_to IS NULL OR assigned_to<>reporter_id AND assigned_to<>author_id),
 CHECK(first_reviewer IS NULL OR first_reviewer<>reporter_id AND first_reviewer<>author_id),
 CHECK(decision_reason IS NULL OR platform_member.safe_text(decision_reason,1,500,true)),
 CHECK(appeal_reason IS NULL OR platform_member.safe_text(appeal_reason,1,1000,true)),
 CHECK(final_reason IS NULL OR platform_member.safe_text(final_reason,1,500,true)),
 CHECK((state IN ('dismissed','restricted','appealed','restored','upheld'))=(decision_reason IS NOT NULL AND first_reviewer IS NOT NULL)),
 CHECK((state IN ('appealed','restored','upheld'))=(appeal_reason IS NOT NULL)),
 CHECK((state IN ('restored','upheld'))=(final_reason IS NOT NULL))
);
CREATE INDEX social_reports_queue ON platform_social.reports(state,risk,updated_at DESC,id DESC);
CREATE INDEX social_reports_reporter ON platform_social.reports(reporter_id,updated_at DESC,id DESC);
CREATE INDEX social_reports_author ON platform_social.reports(author_id,updated_at DESC,id DESC);
CREATE TABLE platform_social.moderation_holds(
 target_id uuid PRIMARY KEY REFERENCES platform_social.entries(id),
 report_id uuid NOT NULL UNIQUE REFERENCES platform_social.reports(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_social.report_history(
 report_id uuid NOT NULL REFERENCES platform_social.reports(id),version integer NOT NULL,
 actor_id uuid NOT NULL REFERENCES identity.accounts(id),operation text NOT NULL,state text NOT NULL,risk text NOT NULL,reason text,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(report_id,version)
);
CREATE TRIGGER report_history_immutable BEFORE UPDATE OR DELETE ON platform_social.report_history FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
-- Holds survive author edits. An approved appeal releases the hold only, never publishes content.
CREATE OR REPLACE FUNCTION platform_social.eligible_post(p platform_social.entries,a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(p.parent_id IS NULL AND p.state='published' AND p.audience IN ('public','followers') AND NOT EXISTS(SELECT 1 FROM platform_social.moderation_holds h WHERE h.target_id=p.id) AND platform_social.public_profile(p.author_id) AND platform_communication.live_member(a) AND NOT platform_communication.blocked(a,p.author_id) AND (p.audience='public' OR p.author_id=a OR EXISTS(SELECT 1 FROM platform_communication.follows f WHERE f.follower=a AND f.followed=p.author_id)),false)
$$;
CREATE OR REPLACE FUNCTION platform_social.visible_comment(c platform_social.entries,a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(c.parent_id IS NOT NULL AND (c.author_id=a OR c.state='published' AND NOT EXISTS(SELECT 1 FROM platform_social.moderation_holds h WHERE h.target_id=c.id) AND platform_social.public_profile(c.author_id) AND NOT platform_communication.blocked(a,c.author_id)),false)
$$;
CREATE OR REPLACE FUNCTION platform_social.pending_eligible(e platform_social.entries) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(e.state='pending' AND NOT EXISTS(SELECT 1 FROM platform_social.moderation_holds h WHERE h.target_id=e.id) AND platform_social.public_profile(e.author_id) AND (e.parent_id IS NULL AND e.audience IN ('public','followers') OR e.parent_id IS NOT NULL AND EXISTS(SELECT 1 FROM platform_social.entries p WHERE p.id=e.parent_id AND p.version=e.parent_version AND p.comments_enabled AND platform_social.eligible_post(p,e.author_id))),false)
$$;
CREATE FUNCTION platform_social.live_report_reviewer(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT platform_communication.live_member(a) AND EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=a AND g.role='content-reviewer' AND g.scope='social' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp()))
$$;
CREATE FUNCTION platform_social.report_projection(r platform_social.reports,a uuid,v text) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',r.id,'targetId',r.target_id,'targetKind',r.target_kind,'targetVersion',r.target_version,'version',r.version,'category',r.category,'risk',r.risk,'state',r.state,'updatedAt',platform_content.utc(r.updated_at),
 'detail',CASE WHEN v IN ('mine','review') THEN r.detail END,'evidence',CASE WHEN v='review' THEN r.evidence END,
 'decisionReason',CASE WHEN v IN ('received','review') THEN r.decision_reason END,
 'appealReason',CASE WHEN v IN ('received','review') THEN r.appeal_reason END,'finalReason',CASE WHEN v IN ('received','review') THEN r.final_reason END,
 'canClaim',v='review' AND (r.assigned_to IS NULL OR NOT platform_social.live_report_reviewer(r.assigned_to)) AND (r.state IN ('pending','investigating') OR r.state='appealed' AND r.first_reviewer<>a),
 'canClassify',v='review' AND coalesce(r.assigned_to=a,false) AND r.state IN ('investigating','appealed'),
 'canDecide',v='review' AND coalesce(r.assigned_to=a,false) AND r.state IN ('investigating','appealed'),
 'canRestrict',v='review' AND coalesce(r.assigned_to=a,false) AND r.state='investigating' AND EXISTS(SELECT 1 FROM platform_social.entries e WHERE e.id=r.target_id AND e.version=r.target_version AND e.state='published') AND NOT EXISTS(SELECT 1 FROM platform_social.moderation_holds h WHERE h.target_id=r.target_id),
 'canAppeal',v='received' AND r.author_id=a AND r.state='restricted')
$$;
CREATE FUNCTION platform_social.report_read(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v text;sf text;rf text;k text;n integer;cur text;at timestamptz;after_id uuid;result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR octet_length(q::text)>2048 OR NOT platform_content.keys(q,ARRAY['view','state','risk','kind','limit','cursor']) OR EXISTS(SELECT 1 FROM unnest(ARRAY['view','state','risk','kind']) z WHERE jsonb_typeof(q->z) IS DISTINCT FROM 'string') OR jsonb_typeof(q->'limit') IS DISTINCT FROM 'number' OR (q->>'limit')!~'^[1-9][0-9]?$' OR jsonb_typeof(q->'cursor') NOT IN ('null','string') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report query';END IF;
 v:=q->>'view';sf:=q->>'state';rf:=q->>'risk';k:=q->>'kind';n:=(q->>'limit')::int;cur:=q->>'cursor';
 IF v NOT IN ('mine','received','review') OR sf NOT IN ('all','pending','investigating','dismissed','restricted','appealed','restored','upheld') OR rf NOT IN ('all','general','important','urgent') OR v<>'review' AND rf<>'all' OR k NOT IN ('all','post','comment') OR n NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report filter';END IF;
 IF v='review' THEN PERFORM platform_social.require_reviewer(a,s);END IF;
 IF cur IS NOT NULL THEN
  IF cur!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[a-f0-9-]{36}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid cursor';END IF;
  at:=split_part(cur,'~',1)::timestamptz;after_id:=split_part(cur,'~',2)::uuid;
 END IF;
 WITH page AS (
 SELECT r.id,r.updated_at,platform_social.report_projection(r,a,v) item FROM platform_social.reports r
 WHERE (v='mine' AND r.reporter_id=a OR v='received' AND r.author_id=a AND r.state IN ('restricted','appealed','restored','upheld') OR v='review' AND a NOT IN(r.reporter_id,r.author_id))
 AND (sf='all' OR r.state=sf) AND (rf='all' OR r.risk=rf) AND (k='all' OR r.target_kind=k) AND (at IS NULL OR (r.updated_at,r.id)<(at,after_id))
 ORDER BY r.updated_at DESC,r.id DESC LIMIT n+1
 ),ranked AS(SELECT *,row_number() OVER(ORDER BY updated_at DESC,id DESC) rn FROM page)
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY rn) FILTER(WHERE rn<=n),'[]'::jsonb),'nextCursor',CASE WHEN count(*)>n THEN max(platform_content.utc(updated_at)||'~'||id::text) FILTER(WHERE rn=n) END) INTO result FROM ranked;
 RETURN result;
END$$;
CREATE FUNCTION platform_social.report_mutate(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE act text;case_id uuid;target uuid;tv integer;expected integer;r platform_social.reports%ROWTYPE;e platform_social.entries%ROWTYPE;p platform_social.entries%ROWTYPE;parent uuid;reason text;decision text;new_risk text;category text;stamp timestamptz;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR jsonb_typeof(q)<>'object' OR octet_length(q::text)>8192 OR jsonb_typeof(q->'action') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'id') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report action';END IF;
 act:=q->>'action';case_id:=(q->>'id')::uuid;stamp:=date_trunc('milliseconds',clock_timestamp());
 IF act='create' THEN
  IF NOT platform_content.keys(q,ARRAY['action','id','targetId','targetVersion','category','detail']) OR jsonb_typeof(q->'targetId') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'targetVersion') IS DISTINCT FROM 'number' OR (q->>'targetVersion')!~'^[1-9][0-9]{0,9}$' OR jsonb_typeof(q->'category') IS DISTINCT FROM 'string' OR q->>'category' NOT IN ('culture','rights','privacy','harassment','spam','other') OR jsonb_typeof(q->'detail') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'detail',1,1000,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report';END IF;
  target:=(q->>'targetId')::uuid;tv:=(q->>'targetVersion')::int;category:=q->>'category';
  IF case_id=target THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report id';END IF;
  SELECT * INTO r FROM platform_social.reports WHERE id=case_id;
  IF FOUND THEN
   IF r.reporter_id<>a OR r.target_id<>target OR r.target_version<>tv OR r.category<>category OR r.detail<>q->>'detail' THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='report identifier conflict';END IF;
   RETURN jsonb_build_object('id',r.id,'version',r.version,'state',r.state,'changed',false);
  END IF;
  SELECT parent_id INTO parent FROM platform_social.entries WHERE id=target;IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;
  IF parent IS NOT NULL THEN SELECT * INTO p FROM platform_social.entries WHERE id=parent AND parent_id IS NULL FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;END IF;
  SELECT * INTO e FROM platform_social.entries WHERE id=target FOR UPDATE;
  IF NOT FOUND OR e.author_id=a OR e.state<>'published' THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;
  IF NOT (CASE WHEN e.parent_id IS NULL THEN platform_social.eligible_post(e,a) ELSE platform_social.eligible_post(p,a) AND e.parent_version=p.version AND platform_social.visible_comment(e,a) AND platform_social.eligible_post(p,e.author_id) END) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='content unavailable';END IF;
  IF tv<>e.version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='reported version changed';END IF;
  IF (SELECT count(*) FROM platform_social.reports WHERE reporter_id=a AND created_at>clock_timestamp()-interval '1 hour')>=10 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='report limit';END IF;
  INSERT INTO platform_social.reports(id,reporter_id,target_id,author_id,target_kind,target_version,category,risk,detail,evidence,state)
   VALUES(case_id,a,target,e.author_id,CASE WHEN e.parent_id IS NULL THEN 'post' ELSE 'comment' END,tv,category,CASE WHEN category IN ('culture','rights','privacy') THEN 'important' ELSE 'general' END,q->>'detail',e.body,'pending') RETURNING * INTO r;
 ELSE
  IF jsonb_typeof(q->'expectedVersion') IS DISTINCT FROM 'number' OR (q->>'expectedVersion')!~'^[1-9][0-9]{0,9}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid case version';END IF;
  expected:=(q->>'expectedVersion')::int;
  IF act NOT IN ('claim','classify','decide','appeal') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report action';END IF;
  -- Check the reviewer role before looking up a case; ordinary members cannot probe existence.
  IF act<>'appeal' THEN PERFORM platform_social.require_reviewer(a,s);END IF;
  SELECT * INTO r FROM platform_social.reports WHERE id=case_id FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='case unavailable';END IF;
  IF act='appeal' THEN
   IF r.author_id<>a OR r.state<>'restricted' THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='appeal unavailable';END IF;
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion','reason']) OR jsonb_typeof(q->'reason') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'reason',1,1000,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid appeal';END IF;
  ELSE
   IF a IN(r.reporter_id,r.author_id) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='conflicted reviewer';END IF;
  END IF;
  IF expected<>r.version OR expected=2147483647 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='case version conflict';END IF;
  IF act IN ('claim','classify') THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion','risk']) OR jsonb_typeof(q->'risk') IS DISTINCT FROM 'string' OR q->>'risk' NOT IN ('general','important','urgent') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid risk classification';END IF;
   new_risk:=q->>'risk';
   IF act='claim' THEN
    IF (r.assigned_to IS NOT NULL AND platform_social.live_report_reviewer(r.assigned_to)) OR NOT (r.state IN ('pending','investigating') OR r.state='appealed' AND r.first_reviewer<>a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='claim unavailable';END IF;
    UPDATE platform_social.reports SET assigned_to=a,risk=new_risk,state=CASE WHEN state='pending' THEN 'investigating' ELSE state END,version=version+1,updated_at=stamp WHERE id=case_id RETURNING * INTO r;
   ELSE
    IF r.assigned_to IS DISTINCT FROM a OR r.state NOT IN ('investigating','appealed') THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='classification unavailable';END IF;
    UPDATE platform_social.reports SET risk=new_risk,version=version+1,updated_at=stamp WHERE id=case_id RETURNING * INTO r;
   END IF;
  ELSIF act='decide' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion','decision','reason']) OR jsonb_typeof(q->'decision') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'reason') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'reason',1,500,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid decision';END IF;
   decision:=q->>'decision';reason:=q->>'reason';
   IF r.assigned_to IS DISTINCT FROM a OR NOT(r.state='investigating' AND decision IN ('dismiss','restrict') OR r.state='appealed' AND r.first_reviewer<>a AND decision IN ('restore','uphold')) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='decision unavailable';END IF;
   IF decision='restrict' THEN
    SELECT * INTO e FROM platform_social.entries WHERE id=r.target_id FOR UPDATE;
    IF NOT FOUND OR e.version<>r.target_version OR e.state<>'published' OR EXISTS(SELECT 1 FROM platform_social.moderation_holds WHERE target_id=r.target_id) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='reported content changed or already held';END IF;
    INSERT INTO platform_social.moderation_holds(target_id,report_id) VALUES(r.target_id,r.id);
   ELSIF decision='restore' OR decision='uphold' THEN
    PERFORM 1 FROM platform_social.moderation_holds WHERE target_id=r.target_id AND report_id=r.id FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='hold changed';END IF;
    IF decision='restore' THEN DELETE FROM platform_social.moderation_holds WHERE target_id=r.target_id AND report_id=r.id;END IF;
   END IF;
   IF r.state='investigating' THEN
    UPDATE platform_social.reports SET state=CASE decision WHEN 'restrict' THEN 'restricted' ELSE 'dismissed' END,first_reviewer=a,decision_reason=reason,version=version+1,updated_at=stamp WHERE id=case_id RETURNING * INTO r;
   ELSE
    UPDATE platform_social.reports SET state=CASE decision WHEN 'restore' THEN 'restored' ELSE 'upheld' END,final_reason=reason,version=version+1,updated_at=stamp WHERE id=case_id RETURNING * INTO r;
   END IF;
  ELSIF act='appeal' THEN
   reason:=q->>'reason';
   UPDATE platform_social.reports SET state='appealed',appeal_reason=reason,assigned_to=NULL,version=version+1,updated_at=stamp WHERE id=case_id RETURNING * INTO r;
  ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid report action';END IF;
 END IF;
 INSERT INTO platform_social.report_history(report_id,version,actor_id,operation,state,risk,reason) VALUES(r.id,r.version,a,act,r.state,r.risk,reason);
 RETURN jsonb_build_object('id',r.id,'version',r.version,'state',r.state,'changed',true);
END$$;
REVOKE ALL ON platform_social.reports,platform_social.moderation_holds,platform_social.report_history FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON FUNCTION platform_social.live_report_reviewer(uuid),platform_social.report_projection(platform_social.reports,uuid,text),platform_social.report_read(uuid,uuid,jsonb),platform_social.report_mutate(uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION platform_social.report_read(uuid,uuid,jsonb),platform_social.report_mutate(uuid,uuid,jsonb) TO pinu_identity_runtime;
COMMIT;
