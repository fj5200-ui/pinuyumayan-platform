BEGIN;
ALTER TABLE identity.grants DROP CONSTRAINT grants_check;
ALTER TABLE identity.grants ADD CONSTRAINT grants_check CHECK((role='member' AND scope='self') OR (role IN ('content-editor','content-reviewer','content-publisher') AND scope IN ('home','news','events')) OR (role='content-reviewer' AND scope='social') OR (role='system-operator' AND scope='system') OR (role='support-agent' AND scope='support'));
CREATE SCHEMA platform_support;
REVOKE ALL ON SCHEMA platform_support FROM PUBLIC;
CREATE FUNCTION platform_support.valid_detail(c text,d text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(CASE c WHEN 'website' THEN d IN ('首頁','文化探索','部落地圖','影音典藏','族語學習','活動消息','最新消息','搜尋','社群','會員','其他') WHEN 'language' THEN d IN ('南王','知本','建和','西群','不確定') WHEN 'accessibility' THEN d IN ('鍵盤操作','螢幕閱讀器','文字閱讀','觸控操作','動態效果','其他') ELSE d IS NULL END,false)
$$;
CREATE TABLE platform_support.cases(
 id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES identity.accounts(id),
 category text NOT NULL CHECK(category IN ('website','language','culture','account','media','suggestion','accessibility','other')),
 subject text NOT NULL CHECK(platform_member.safe_text(subject,1,120)),
 detail text,reference text CHECK(reference IS NULL OR platform_member.safe_text(reference,1,500)),source text CHECK(source IS NULL OR platform_member.safe_text(source,1,500)),
 consent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL CHECK(state IN ('received','processing','waiting','resolved','closed','withdrawn')),
 priority text NOT NULL DEFAULT 'general' CHECK(priority IN ('general','important','urgent')),
 assigned_to uuid REFERENCES identity.accounts(id),version integer NOT NULL CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),resolved_at timestamptz,closed_at timestamptz,
 CHECK(platform_support.valid_detail(category,detail)),CHECK(assigned_to IS NULL OR assigned_to<>owner_id)
);
CREATE INDEX support_owner ON platform_support.cases(owner_id,updated_at DESC,id DESC);
CREATE INDEX support_queue ON platform_support.cases(state,assigned_to,updated_at DESC,id DESC);
CREATE TABLE platform_support.history(
 case_id uuid NOT NULL REFERENCES platform_support.cases(id),version integer NOT NULL,
 actor_id uuid NOT NULL REFERENCES identity.accounts(id),op_id uuid NOT NULL,
 request_hash text NOT NULL CHECK(request_hash~'^[a-f0-9]{64}$'),
 action text NOT NULL CHECK(action IN ('create','claim','reply','note','close','reopen','withdraw')),
 actor_kind text NOT NULL CHECK(actor_kind IN ('member','staff')),
 state text NOT NULL CHECK(state IN ('received','processing','waiting','resolved','closed','withdrawn')),
 message text CHECK(message IS NULL OR platform_member.safe_text(message,1,CASE WHEN action='create' THEN 4000 ELSE 2000 END,true)),
 internal boolean NOT NULL CHECK(internal=(action='note')),
 occurred_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 PRIMARY KEY(case_id,version),UNIQUE(actor_id,op_id)
);
CREATE TRIGGER support_history_immutable BEFORE UPDATE OR DELETE ON platform_support.history FOR EACH ROW EXECUTE FUNCTION platform_config.reject_version_change();
CREATE INDEX support_actor_time ON platform_support.history(actor_id,occurred_at DESC);
CREATE FUNCTION platform_support.live_agent(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(EXISTS(SELECT 1 FROM identity.accounts WHERE id=a AND active AND validation_only) AND EXISTS(SELECT 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>statement_timestamp())) AND EXISTS(SELECT 1 FROM identity.grants WHERE account_id=a AND role='support-agent' AND scope='support' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>statement_timestamp())),false)
$$;
CREATE FUNCTION platform_support.require_agent(a uuid,s uuid) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM identity.sessions WHERE id=s AND account_id=a AND level IN ('totp','passkey') AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='strong support session required';END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='support-agent' AND scope='support' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='support scope required';END IF;
END$$;
CREATE FUNCTION platform_support.can_view(c platform_support.cases,a uuid,v text) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(v='mine' AND c.owner_id=a OR v='queue' AND c.owner_id<>a AND (c.assigned_to=a OR (c.assigned_to IS NULL OR NOT platform_support.live_agent(c.assigned_to)) AND c.state NOT IN ('closed','withdrawn')),false)
$$;
CREATE FUNCTION platform_support.actions(c platform_support.cases,a uuid,v text) RETURNS text[] LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN v='mine' THEN
  CASE WHEN c.state IN ('received','processing','waiting') THEN ARRAY['reply','withdraw'] WHEN c.state='resolved' THEN ARRAY['close']||CASE WHEN c.resolved_at>statement_timestamp()-interval '30 days' THEN ARRAY['reopen'] ELSE ARRAY[]::text[] END WHEN c.state='closed' AND c.closed_at>statement_timestamp()-interval '30 days' THEN ARRAY['reopen'] ELSE ARRAY[]::text[] END
 ELSE CASE WHEN c.state IN ('closed','withdrawn') THEN ARRAY[]::text[] WHEN c.assigned_to IS NULL OR NOT platform_support.live_agent(c.assigned_to) THEN ARRAY['claim'] WHEN c.assigned_to=a AND c.state IN ('received','processing','waiting') THEN ARRAY['reply','note'] WHEN c.assigned_to=a AND c.state='resolved' THEN ARRAY['note','close'] ELSE ARRAY[]::text[] END END
$$;
CREATE FUNCTION platform_support.project(c platform_support.cases,a uuid,v text) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',c.id,'category',c.category,'subject',c.subject,'detail',c.detail,'reference',c.reference,'source',c.source,'state',c.state,'priority',c.priority,'version',c.version,'createdAt',platform_content.utc(c.created_at),'updatedAt',platform_content.utc(c.updated_at),'assigned',c.assigned_to IS NOT NULL AND platform_support.live_agent(c.assigned_to),'actions',to_jsonb(platform_support.actions(c,a,v)))
$$;
CREATE FUNCTION platform_support.read(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v text;sf text;cat text;n integer;target uuid;c platform_support.cases%ROWTYPE;cur text;at timestamptz;after_id uuid;prior integer;result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR NOT platform_content.keys(q,ARRAY['view','state','category','limit','cursor','id','before']) OR octet_length(q::text)>2048 OR jsonb_typeof(q->'view')<>'string' OR jsonb_typeof(q->'state')<>'string' OR jsonb_typeof(q->'category')<>'string' OR jsonb_typeof(q->'limit')<>'number' OR (q->>'limit')!~'^[1-9][0-9]?$' OR jsonb_typeof(q->'cursor') NOT IN ('null','string') OR jsonb_typeof(q->'id') NOT IN ('null','string') OR jsonb_typeof(q->'before') NOT IN ('null','number') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid support query';END IF;
 v:=q->>'view';sf:=q->>'state';cat:=q->>'category';n:=(q->>'limit')::int;cur:=q->>'cursor';target:=(q->>'id')::uuid;
 IF v NOT IN ('mine','queue') OR sf NOT IN ('all','received','processing','waiting','resolved','closed','withdrawn') OR cat NOT IN ('all','website','language','culture','account','media','suggestion','accessibility','other') OR n NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid filter';END IF;
 IF v='queue' THEN PERFORM platform_support.require_agent(a,s);END IF;
 IF q->>'before' IS NOT NULL THEN IF (q->>'before')!~'^[1-9][0-9]{0,9}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid timeline cursor';END IF;prior:=(q->>'before')::int;END IF;
 IF target IS NOT NULL THEN
  IF cur IS NOT NULL OR sf<>'all' OR cat<>'all' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid detail query';END IF;
  SELECT * INTO c FROM platform_support.cases WHERE id=target;
  IF NOT FOUND OR NOT platform_support.can_view(c,a,v) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='case unavailable';END IF;
  -- Lock the selected row for a consistent case revision and timeline; no direct table access.
  PERFORM 1 FROM platform_support.cases WHERE id=target FOR SHARE;
  SELECT * INTO c FROM platform_support.cases WHERE id=target;
  IF NOT platform_support.can_view(c,a,v) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='case unavailable';END IF;
  WITH p AS(SELECT h.*,row_number() OVER(ORDER BY version DESC) rn FROM platform_support.history h WHERE case_id=c.id AND version<=c.version AND (prior IS NULL OR version<prior) AND (v='queue' OR NOT internal) ORDER BY version DESC LIMIT n+1)
  SELECT jsonb_build_object('items','[]'::jsonb,'nextCursor',NULL,'case',platform_support.project(c,a,v),'events',coalesce(jsonb_agg(jsonb_build_object('version',version,'action',action,'actor',actor_kind,'message',message,'state',state,'createdAt',platform_content.utc(occurred_at),'internal',internal) ORDER BY rn) FILTER(WHERE rn<=n),'[]'::jsonb),'nextBefore',CASE WHEN count(*)>n THEN max(version) FILTER(WHERE rn=n) END) INTO result FROM p;
 ELSE
  IF prior IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid cursor';END IF;
  IF cur IS NOT NULL THEN IF cur!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[a-f0-9-]{36}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid cursor';END IF;at:=split_part(cur,'~',1)::timestamptz;after_id:=split_part(cur,'~',2)::uuid;END IF;
  WITH p AS(SELECT x.id,x.updated_at,platform_support.project(x,a,v) item,row_number() OVER(ORDER BY x.updated_at DESC,x.id DESC) rn FROM platform_support.cases x WHERE platform_support.can_view(x,a,v) AND (sf='all' OR x.state=sf) AND (cat='all' OR x.category=cat) AND (at IS NULL OR (x.updated_at,x.id)<(at,after_id)) ORDER BY x.updated_at DESC,x.id DESC LIMIT n+1)
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY rn) FILTER(WHERE rn<=n),'[]'::jsonb),'nextCursor',CASE WHEN count(*)>n THEN max(platform_content.utc(updated_at)||'~'||id::text) FILTER(WHERE rn=n) END,'case',NULL,'events','[]'::jsonb,'nextBefore',NULL) INTO result FROM p;
 END IF;
 RETURN result;
END$$;
CREATE FUNCTION platform_support.mutate(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v text;act text;target uuid;operation uuid;expected integer;c platform_support.cases%ROWTYPE;h platform_support.history%ROWTYPE;msg text;next_state text;request_digest text;stamp timestamptz;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR jsonb_typeof(q)<>'object' OR octet_length(q::text)>12000 OR jsonb_typeof(q->'view') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'action') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'id') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'opId') IS DISTINCT FROM 'string' OR jsonb_typeof(q->'expectedVersion') IS DISTINCT FROM 'number' OR (q->>'expectedVersion')!~'^(0|[1-9][0-9]{0,9})$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid command';END IF;
 v:=q->>'view';act:=q->>'action';target:=(q->>'id')::uuid;operation:=(q->>'opId')::uuid;expected:=(q->>'expectedVersion')::int;stamp:=date_trunc('milliseconds',clock_timestamp());request_digest:=encode(sha256(convert_to(q::text,'UTF8')),'hex');
 IF v NOT IN ('mine','queue') OR act NOT IN ('create','claim','reply','note','close','reopen','withdraw') OR expected>2147483646 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid operation';END IF;
 IF v='queue' THEN PERFORM platform_support.require_agent(a,s);END IF;
 SELECT * INTO h FROM platform_support.history WHERE actor_id=a AND op_id=operation;
 IF FOUND THEN
  SELECT * INTO c FROM platform_support.cases WHERE id=h.case_id;
  IF h.case_id<>target OR h.request_hash<>request_digest OR NOT platform_support.can_view(c,a,v) THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='request conflict';END IF;
  RETURN jsonb_build_object('id',h.case_id,'opId',h.op_id,'version',h.version,'state',h.state,'changed',false);
 END IF;
 IF act='create' THEN
  IF v<>'mine' OR expected<>0 OR NOT platform_content.keys(q,ARRAY['view','action','id','opId','expectedVersion','category','subject','body','detail','reference','source','consent']) OR jsonb_typeof(q->'category')<>'string' OR q->>'category' NOT IN ('website','language','culture','account','media','suggestion','accessibility','other') OR jsonb_typeof(q->'subject')<>'string' OR NOT platform_member.safe_text(q->>'subject',1,120) OR jsonb_typeof(q->'body')<>'string' OR NOT platform_member.safe_text(q->>'body',1,4000,true) OR jsonb_typeof(q->'detail') NOT IN ('null','string') OR NOT platform_support.valid_detail(q->>'category',q->>'detail') OR jsonb_typeof(q->'reference') NOT IN ('null','string') OR jsonb_typeof(q->'source') NOT IN ('null','string') OR q->'consent'<>'true'::jsonb THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid case';END IF;
  IF (SELECT count(*) FROM platform_support.cases WHERE owner_id=a AND created_at>clock_timestamp()-interval '1 hour')>=10 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='case limit';END IF;
  INSERT INTO platform_support.cases(id,owner_id,category,subject,detail,reference,source,state,version,created_at,updated_at) VALUES(target,a,q->>'category',q->>'subject',q->>'detail',q->>'reference',q->>'source','received',1,stamp,stamp) RETURNING * INTO c;
  msg:=q->>'body';
 ELSE
  SELECT * INTO c FROM platform_support.cases WHERE id=target FOR UPDATE;
  IF NOT FOUND OR NOT platform_support.can_view(c,a,v) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='case unavailable';END IF;
  IF expected<>c.version THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='case version conflict';END IF;
  IF NOT act=ANY(platform_support.actions(c,a,v)) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='action unavailable';END IF;
  IF (SELECT count(*) FROM platform_support.history WHERE actor_id=a AND occurred_at>clock_timestamp()-interval '1 hour')>=120 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='operation limit';END IF;
  IF act='claim' THEN
   IF NOT platform_content.keys(q,ARRAY['view','action','id','opId','expectedVersion','priority']) OR jsonb_typeof(q->'priority')<>'string' OR q->>'priority' NOT IN ('general','important','urgent') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid priority';END IF;
   UPDATE platform_support.cases SET assigned_to=a,priority=q->>'priority',state=CASE WHEN state='received' THEN 'processing' ELSE state END,version=version+1,updated_at=stamp WHERE id=target RETURNING * INTO c;
  ELSE
   IF jsonb_typeof(q->'message') IS DISTINCT FROM 'string' OR NOT platform_member.safe_text(q->>'message',1,2000,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid message';END IF;
   msg:=q->>'message';
   IF act='reply' THEN
    IF NOT platform_content.keys(q,ARRAY['view','action','id','opId','expectedVersion','message','nextState']) OR (v='mine' AND q->'nextState'<>'null'::jsonb) OR (v='queue' AND (jsonb_typeof(q->'nextState')<>'string' OR q->>'nextState' NOT IN ('processing','waiting','resolved'))) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid reply';END IF;
    next_state:=CASE WHEN v='queue' THEN q->>'nextState' WHEN c.state='waiting' THEN 'processing' ELSE c.state END;
    UPDATE platform_support.cases SET state=next_state,resolved_at=CASE WHEN next_state='resolved' THEN stamp ELSE NULL END,version=version+1,updated_at=stamp WHERE id=target RETURNING * INTO c;
   ELSE
    IF NOT platform_content.keys(q,ARRAY['view','action','id','opId','expectedVersion','message']) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid action';END IF;
    IF act='note' THEN UPDATE platform_support.cases SET version=version+1,updated_at=stamp WHERE id=target RETURNING * INTO c;
    ELSIF act='close' THEN UPDATE platform_support.cases SET state='closed',closed_at=stamp,version=version+1,updated_at=stamp WHERE id=target RETURNING * INTO c;
    ELSIF act='withdraw' THEN UPDATE platform_support.cases SET state='withdrawn',closed_at=stamp,version=version+1,updated_at=stamp WHERE id=target RETURNING * INTO c;
    ELSIF act='reopen' THEN UPDATE platform_support.cases SET state=CASE WHEN platform_support.live_agent(assigned_to) THEN 'processing' ELSE 'received' END,assigned_to=CASE WHEN platform_support.live_agent(assigned_to) THEN assigned_to ELSE NULL END,resolved_at=NULL,closed_at=NULL,version=version+1,updated_at=stamp WHERE id=target RETURNING * INTO c;
    ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid action';END IF;
   END IF;
  END IF;
 END IF;
 INSERT INTO platform_support.history(case_id,version,actor_id,op_id,request_hash,action,actor_kind,state,message,internal,occurred_at) VALUES(c.id,c.version,a,operation,request_digest,act,CASE WHEN v='mine' THEN 'member' ELSE 'staff' END,c.state,msg,act='note',stamp);
 RETURN jsonb_build_object('id',c.id,'opId',operation,'version',c.version,'state',c.state,'changed',true);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_support FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_support FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_support TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_support.read(uuid,uuid,jsonb),platform_support.mutate(uuid,uuid,jsonb) TO pinu_identity_runtime;
COMMIT;
