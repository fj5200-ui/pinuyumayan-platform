BEGIN;
ALTER TABLE identity.grants DROP CONSTRAINT grants_check;
ALTER TABLE identity.grants ADD CONSTRAINT grants_check CHECK((role='member' AND scope='self') OR (role IN ('content-editor','content-reviewer','content-publisher') AND scope IN ('home','news','events')) OR (role='content-reviewer' AND scope='social') OR (role='system-operator' AND scope='system'));
CREATE SCHEMA platform_social;
REVOKE ALL ON SCHEMA platform_social FROM PUBLIC;
CREATE TABLE platform_social.entries(
 id uuid PRIMARY KEY,author_id uuid NOT NULL REFERENCES identity.accounts(id),parent_id uuid REFERENCES platform_social.entries(id),parent_version integer,
 body text NOT NULL CHECK(platform_member.safe_text(body,1,3000,true)),
 topic text,audience text NOT NULL,comments_enabled boolean NOT NULL,
 state text NOT NULL CHECK(state IN ('draft','pending','returned','published','withdrawn')),
 version integer NOT NULL CHECK(version>0),initial_command jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 published_at timestamptz,ever_published boolean NOT NULL DEFAULT false,review_reason text,
 CHECK((parent_id IS NULL AND parent_version IS NULL AND topic IS NOT NULL AND topic IN ('culture','history','language','songs','ritual','clothing','life','general') AND audience IN ('private','followers','public')) OR (parent_id IS NOT NULL AND parent_version IS NOT NULL AND parent_version>0 AND parent_id<>id AND topic IS NULL AND audience='inherit' AND NOT comments_enabled AND length(body)<=2000)),
 CHECK((state='published')=(published_at IS NOT NULL)),
 CHECK(state<>'published' OR ever_published),
 CHECK(audience<>'private' OR state IN ('draft','withdrawn')),
 CHECK(review_reason IS NULL OR (state='returned' AND platform_member.safe_text(review_reason,1,500,true)))
);
CREATE INDEX social_feed_order ON platform_social.entries(updated_at DESC,id DESC) WHERE parent_id IS NULL AND state='published';
CREATE INDEX social_author_order ON platform_social.entries(author_id,updated_at DESC,id DESC);
CREATE INDEX social_review_order ON platform_social.entries(updated_at DESC,id DESC) WHERE state='pending';
CREATE INDEX social_thread_order ON platform_social.entries(parent_id,updated_at DESC,id DESC) WHERE parent_id IS NOT NULL;
CREATE TABLE platform_social.history(
 entry_id uuid NOT NULL REFERENCES platform_social.entries(id),version integer NOT NULL,actor_id uuid NOT NULL REFERENCES identity.accounts(id),
 operation text NOT NULL,snapshot jsonb NOT NULL,review_evidence text,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(entry_id,version)
);
CREATE TRIGGER social_history_immutable BEFORE UPDATE OR DELETE ON platform_social.history FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE TABLE platform_social.reactions(
 post_id uuid NOT NULL REFERENCES platform_social.entries(id),account_id uuid NOT NULL REFERENCES identity.accounts(id),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(post_id,account_id)
);
CREATE FUNCTION platform_social.public_profile(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT platform_communication.live_member(a) AND EXISTS(SELECT 1 FROM platform_member.profiles p WHERE p.account_id=a AND p.visibility='public')
$$;
-- This generation has validation-only accounts. No anonymous or cross-generation publication.
CREATE FUNCTION platform_social.eligible_post(p platform_social.entries,a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(p.parent_id IS NULL AND p.state='published' AND p.audience IN ('public','followers') AND platform_social.public_profile(p.author_id) AND platform_communication.live_member(a) AND NOT platform_communication.blocked(a,p.author_id) AND (p.audience='public' OR p.author_id=a OR EXISTS(SELECT 1 FROM platform_communication.follows f WHERE f.follower=a AND f.followed=p.author_id)),false)
$$;
CREATE FUNCTION platform_social.visible_comment(c platform_social.entries,a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(c.parent_id IS NOT NULL AND (c.author_id=a OR c.state='published' AND platform_social.public_profile(c.author_id) AND NOT platform_communication.blocked(a,c.author_id)),false)
$$;
CREATE FUNCTION platform_social.require_reviewer(a uuid,s uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM identity.sessions WHERE id=s AND account_id=a AND level IN ('totp','passkey') AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='strong social reviewer session required';END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='content-reviewer' AND scope='social' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='social reviewer scope required';END IF;
END$$;
CREATE FUNCTION platform_social.valid_post(p jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(platform_content.keys(p,ARRAY['body','topic','audience','commentsEnabled']) AND jsonb_typeof(p->'body')='string' AND platform_member.safe_text(p->>'body',1,3000,true) AND jsonb_typeof(p->'topic')='string' AND p->>'topic' IN ('culture','history','language','songs','ritual','clothing','life','general') AND jsonb_typeof(p->'audience')='string' AND p->>'audience' IN ('private','followers','public') AND jsonb_typeof(p->'commentsEnabled')='boolean',false)
$$;
CREATE FUNCTION platform_social.pending_eligible(e platform_social.entries) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(e.state='pending' AND platform_social.public_profile(e.author_id) AND (e.parent_id IS NULL AND e.audience IN ('public','followers') OR e.parent_id IS NOT NULL AND EXISTS(SELECT 1 FROM platform_social.entries p WHERE p.id=e.parent_id AND p.version=e.parent_version AND p.comments_enabled AND platform_social.eligible_post(p,e.author_id))),false)
$$;
CREATE FUNCTION platform_social.project(e platform_social.entries,a uuid,review boolean DEFAULT false) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',e.id,'parentId',e.parent_id,'author',p.handle,'own',e.author_id=a,'body',e.body,'topic',e.topic,'audience',e.audience,'commentsEnabled',e.comments_enabled,'state',e.state,'version',e.version,'updatedAt',platform_content.utc(e.updated_at),'publishedAt',platform_content.utc(e.published_at),'reviewReason',CASE WHEN e.author_id=a AND e.state='returned' THEN e.review_reason END,'reviewContext',CASE WHEN review AND e.parent_id IS NOT NULL THEN (SELECT body FROM platform_social.entries WHERE id=e.parent_id AND state='published') END,
 'likes',CASE WHEN platform_social.eligible_post(e,a) THEN (SELECT count(*)::int FROM platform_social.reactions r WHERE r.post_id=e.id AND platform_social.public_profile(r.account_id) AND platform_social.eligible_post(e,r.account_id) AND NOT platform_communication.blocked(a,r.account_id)) ELSE 0 END,
 'liked',platform_social.eligible_post(e,a) AND platform_social.public_profile(a) AND EXISTS(SELECT 1 FROM platform_social.reactions r WHERE r.post_id=e.id AND r.account_id=a),
 'commentCount',CASE WHEN platform_social.eligible_post(e,a) THEN (SELECT count(*)::int FROM platform_social.entries c WHERE c.parent_id=e.id AND c.parent_version=e.version AND c.state='published' AND platform_social.visible_comment(c,a) AND platform_social.eligible_post(e,c.author_id) AND platform_social.public_profile(c.author_id)) ELSE 0 END,
 'canReact',platform_social.eligible_post(e,a) AND platform_social.public_profile(a),
 'canComment',platform_social.eligible_post(e,a) AND platform_social.public_profile(a) AND e.comments_enabled)
 FROM platform_member.profiles p WHERE p.account_id=e.author_id
$$;
CREATE FUNCTION platform_social.read(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v text;f text;topic_filter text;n integer;cur text;at timestamptz;after_id uuid;post platform_social.entries%ROWTYPE;result jsonb;root jsonb:=NULL;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR jsonb_typeof(q)<>'object' OR octet_length(q::text)>2048 OR jsonb_typeof(q->'view') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'limit') IS DISTINCT FROM 'number' OR (q->>'limit')!~'^[1-9][0-9]?$' OR jsonb_typeof(q->'cursor') NOT IN ('null','string') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid social query';END IF;
 v:=q->>'view';n:=(q->>'limit')::int;cur:=q->>'cursor';
 IF n NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid limit';END IF;
 IF cur IS NOT NULL THEN
  IF cur!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[a-f0-9-]{36}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid cursor';END IF;
  at:=split_part(cur,'~',1)::timestamptz;after_id:=split_part(cur,'~',2)::uuid;
 END IF;
 IF v='feed' AND platform_content.keys(q,ARRAY['view','filter','topic','limit','cursor']) THEN
  f:=q->>'filter';topic_filter:=q->>'topic';
  IF jsonb_typeof(q->'filter') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'topic') IS DISTINCT FROM 'string' OR f NOT IN ('latest','following','mine') OR topic_filter NOT IN ('all','culture','history','language','songs','ritual','clothing','life','general') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid social filter';END IF;
 ELSIF v='thread' AND platform_content.keys(q,ARRAY['view','id','limit','cursor']) AND jsonb_typeof(q->'id')='string' THEN
  SELECT * INTO post FROM platform_social.entries p WHERE p.id=(q->>'id')::uuid AND p.parent_id IS NULL;
  IF NOT FOUND OR NOT(post.author_id=a OR platform_social.eligible_post(post,a)) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;
  root:=platform_social.project(post,a);
 ELSIF v='review' AND platform_content.keys(q,ARRAY['view','limit','cursor']) THEN
  PERFORM platform_social.require_reviewer(a,s);
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid social query';END IF;
 WITH page AS (
  SELECT e.id,e.updated_at,platform_social.project(e,a,v='review') item FROM platform_social.entries e
  WHERE (at IS NULL OR (e.updated_at,e.id)<(at,after_id)) AND (
   v='feed' AND (topic_filter='all' OR e.topic=topic_filter) AND (f='mine' AND e.author_id=a OR f IN ('latest','following') AND platform_social.eligible_post(e,a) AND (f='latest' OR EXISTS(SELECT 1 FROM platform_communication.follows x WHERE x.follower=a AND x.followed=e.author_id)))
   OR v='thread' AND e.parent_id=post.id AND platform_social.eligible_post(post,a) AND platform_social.visible_comment(e,a) AND (e.author_id=a OR e.parent_version=post.version AND platform_social.eligible_post(post,e.author_id) AND platform_social.public_profile(e.author_id))
   OR v='review' AND e.author_id<>a AND platform_social.pending_eligible(e))
  ORDER BY e.updated_at DESC,e.id DESC LIMIT n+1
 ), ranked AS (SELECT *,row_number() OVER(ORDER BY updated_at DESC,id DESC) rn FROM page)
 SELECT jsonb_build_object('post',root,'items',coalesce(jsonb_agg(item ORDER BY rn) FILTER(WHERE rn<=n),'[]'::jsonb),'nextCursor',CASE WHEN count(*)>n THEN max(platform_content.utc(updated_at)||'~'||id::text) FILTER(WHERE rn=n) END) INTO result FROM ranked;
 RETURN result;
END$$;
CREATE FUNCTION platform_social.mutate(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE act text;target uuid;expected integer;e platform_social.entries%ROWTYPE;p platform_social.entries%ROWTYPE;input jsonb;new_state text;reason text;changed integer:=0;stamp timestamptz;parent uuid;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR jsonb_typeof(q)<>'object' OR octet_length(q::text)>16000 OR jsonb_typeof(q->'action') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'id') IS DISTINCT FROM 'string' OR NOT EXISTS(SELECT 1 FROM platform_member.profiles WHERE account_id=a) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid action or profile required';END IF;
 act:=q->>'action';target:=(q->>'id')::uuid;
 IF act='createPost' OR act='createComment' THEN
  IF act='createPost' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','post']) OR NOT platform_social.valid_post(q->'post') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid post';END IF;
  ELSE
   IF NOT platform_content.keys(q,ARRAY['action','id','parentId','body']) OR jsonb_typeof(q->'parentId') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'body') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'body',1,2000,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid comment';END IF;
  END IF;
  SELECT * INTO e FROM platform_social.entries WHERE id=target;
  IF FOUND THEN
   IF e.author_id<>a OR e.initial_command<>q THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='creation identifier conflict';END IF;
   RETURN jsonb_build_object('id',target,'version',e.version,'state',e.state,'changed',false);
  END IF;
  IF act='createPost' THEN
   IF (SELECT count(*) FROM platform_social.entries WHERE author_id=a AND parent_id IS NULL AND created_at>clock_timestamp()-interval '1 minute')>=5 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='post rate limit';END IF;
   input:=q->'post';
   INSERT INTO platform_social.entries(id,author_id,body,topic,audience,comments_enabled,state,version,initial_command) VALUES(target,a,input->>'body',input->>'topic',input->>'audience',(input->>'commentsEnabled')::boolean,'draft',1,q) RETURNING * INTO e;
  ELSE
   parent:=(q->>'parentId')::uuid;
   SELECT * INTO p FROM platform_social.entries WHERE id=parent AND parent_id IS NULL FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;
   IF a<>p.author_id THEN PERFORM platform_communication.pair_lock(a,p.author_id);END IF;
   IF NOT(platform_social.eligible_post(p,a) AND p.comments_enabled AND platform_social.public_profile(a)) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;
   IF (SELECT count(*) FROM platform_social.entries WHERE author_id=a AND parent_id IS NOT NULL AND created_at>clock_timestamp()-interval '1 minute')>=20 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='comment rate limit';END IF;
   INSERT INTO platform_social.entries(id,author_id,parent_id,parent_version,body,topic,audience,comments_enabled,state,version,initial_command) VALUES(target,a,parent,p.version,q->>'body',NULL,'inherit',false,'pending',1,q) RETURNING * INTO e;
  END IF;
 ELSE
  -- Always lock parent first, then the target; serialize audience or publication changes with comments.
  SELECT parent_id INTO parent FROM platform_social.entries WHERE id=target;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='entry unavailable';END IF;
  IF parent IS NOT NULL THEN SELECT * INTO p FROM platform_social.entries WHERE id=parent AND parent_id IS NULL FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;END IF;
  SELECT * INTO e FROM platform_social.entries WHERE id=target FOR UPDATE;
  IF act='react' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','liked']) OR jsonb_typeof(q->'liked') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid reaction';END IF;
   IF e.parent_id IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;
   IF a<>e.author_id THEN PERFORM platform_communication.pair_lock(a,e.author_id);END IF;
   IF NOT(platform_social.eligible_post(e,a) AND platform_social.public_profile(a)) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;
   IF (q->>'liked')::boolean THEN INSERT INTO platform_social.reactions(post_id,account_id) VALUES(target,a) ON CONFLICT DO NOTHING;ELSE DELETE FROM platform_social.reactions WHERE post_id=target AND account_id=a;END IF;
   GET DIAGNOSTICS changed=ROW_COUNT;
   RETURN jsonb_build_object('id',target,'version',e.version,'state',e.state,'changed',changed>0);
  END IF;
  IF act='review' THEN
   PERFORM platform_social.require_reviewer(a,s);
   IF e.author_id=a OR NOT platform_social.pending_eligible(e) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='review unavailable';END IF;
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion','decision','reason']) OR jsonb_typeof(q->'decision') IS DISTINCT FROM 'string' OR q->>'decision' NOT IN ('approve','return') OR jsonb_typeof(q->'reason') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'reason',1,500,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid review';END IF;
  ELSIF e.author_id<>a THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='entry unavailable';
  END IF;
  IF jsonb_typeof(q->'expectedVersion') IS DISTINCT FROM 'number' OR (q->>'expectedVersion')!~'^[1-9][0-9]{0,9}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid version';END IF;
  expected:=(q->>'expectedVersion')::int;
  IF expected<>e.version OR expected=2147483647 THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='entry version conflict';END IF;
  stamp:=date_trunc('milliseconds',clock_timestamp());
  IF act='savePost' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion','post']) OR e.parent_id IS NOT NULL OR NOT platform_social.valid_post(q->'post') OR e.state='withdrawn' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid edit';END IF;
   input:=q->'post';
   IF e.ever_published AND array_position(ARRAY['private','followers','public'],input->>'audience')>array_position(ARRAY['private','followers','public'],e.audience) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='published audience cannot be widened';END IF;
   UPDATE platform_social.entries SET body=input->>'body',topic=input->>'topic',audience=input->>'audience',comments_enabled=(input->>'commentsEnabled')::boolean,state='draft',version=version+1,updated_at=stamp,published_at=NULL,review_reason=NULL WHERE id=target RETURNING * INTO e;
  ELSIF act='saveComment' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion','body']) OR e.parent_id IS NULL OR e.state='withdrawn' OR jsonb_typeof(q->'body') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'body',1,2000,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid comment edit';END IF;
   IF a<>p.author_id THEN PERFORM platform_communication.pair_lock(a,p.author_id);END IF;
   IF NOT(platform_social.eligible_post(p,a) AND p.comments_enabled AND platform_social.public_profile(a)) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='post unavailable';END IF;
   UPDATE platform_social.entries SET body=q->>'body',parent_version=p.version,state='pending',version=version+1,updated_at=stamp,published_at=NULL,review_reason=NULL WHERE id=target RETURNING * INTO e;
  ELSIF act='submit' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion']) OR e.parent_id IS NOT NULL OR e.state NOT IN ('draft','returned') OR e.audience='private' OR NOT platform_social.public_profile(a) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='submission requires consent and nonprivate draft';END IF;
   UPDATE platform_social.entries SET state='pending',version=version+1,updated_at=stamp,published_at=NULL,review_reason=NULL WHERE id=target RETURNING * INTO e;
  ELSIF act='withdraw' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','expectedVersion']) OR e.state='withdrawn' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid withdrawal';END IF;
   UPDATE platform_social.entries SET state='withdrawn',version=version+1,updated_at=stamp,published_at=NULL,review_reason=NULL WHERE id=target RETURNING * INTO e;
  ELSIF act='review' THEN
   reason:=q->>'reason';new_state:=CASE q->>'decision' WHEN 'approve' THEN 'published' ELSE 'returned' END;
   UPDATE platform_social.entries SET state=new_state,version=version+1,updated_at=stamp,published_at=CASE WHEN new_state='published' THEN stamp END,ever_published=ever_published OR new_state='published',review_reason=CASE WHEN new_state='returned' THEN reason END WHERE id=target RETURNING * INTO e;
  ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid social action';END IF;
 END IF;
 INSERT INTO platform_social.history(entry_id,version,actor_id,operation,snapshot,review_evidence) VALUES(e.id,e.version,a,act,to_jsonb(e)-'initial_command',reason);
 RETURN jsonb_build_object('id',e.id,'version',e.version,'state',e.state,'changed',true);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_social FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_social FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_social TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_social.read(uuid,uuid,jsonb),platform_social.mutate(uuid,uuid,jsonb) TO pinu_identity_runtime;
COMMIT;
