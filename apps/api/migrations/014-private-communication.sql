BEGIN;
CREATE SCHEMA platform_communication;
REVOKE ALL ON SCHEMA platform_communication FROM PUBLIC;
-- Retain one member authorization procedure. NO KEY UPDATE serializes same-account
-- changes while remaining compatible with FK KEY SHARE for peer references.
CREATE OR REPLACE FUNCTION platform_member.require_self(a uuid,s uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE name text;
BEGIN
 SELECT display_name INTO name FROM identity.accounts WHERE id=a AND active AND validation_only FOR NO KEY UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member authorization required';END IF;
 PERFORM 1 FROM identity.sessions WHERE id=s AND account_id=a AND revoked_at IS NULL AND expires_at>clock_timestamp() AND last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member authorization required';END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member authorization required';END IF;
 RETURN name;
END$$;
CREATE TABLE platform_communication.preferences(
 account_id uuid PRIMARY KEY REFERENCES identity.accounts(id),discoverable boolean NOT NULL DEFAULT false,
 mode text NOT NULL DEFAULT 'invite' CHECK(mode IN ('invite','direct','mutual','closed')),share_read boolean NOT NULL DEFAULT false,
 version integer NOT NULL CHECK(version>0),updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE platform_communication.follows(
 follower uuid NOT NULL REFERENCES identity.accounts(id),followed uuid NOT NULL REFERENCES identity.accounts(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(follower,followed),CHECK(follower<>followed)
);
CREATE TABLE platform_communication.blocks(
 blocker uuid NOT NULL REFERENCES identity.accounts(id),blocked uuid NOT NULL REFERENCES identity.accounts(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(blocker,blocked),CHECK(blocker<>blocked)
);
CREATE TABLE platform_communication.conversations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),low_id uuid NOT NULL REFERENCES identity.accounts(id),high_id uuid NOT NULL REFERENCES identity.accounts(id),
 initiator uuid NOT NULL REFERENCES identity.accounts(id),state text NOT NULL CHECK(state IN ('pending','active','declined','closed')),
 created_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),updated_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 CHECK(low_id<high_id),CHECK(initiator IN (low_id,high_id)),UNIQUE(low_id,high_id)
);
CREATE INDEX communication_initiator ON platform_communication.conversations(initiator,created_at);
CREATE INDEX communication_low ON platform_communication.conversations(low_id,updated_at DESC,id DESC);
CREATE INDEX communication_high ON platform_communication.conversations(high_id,updated_at DESC,id DESC);
CREATE TABLE platform_communication.messages(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,conversation_id uuid NOT NULL REFERENCES platform_communication.conversations(id),
 sender_id uuid NOT NULL REFERENCES identity.accounts(id),client_id uuid NOT NULL,
 body text NOT NULL CHECK(platform_member.safe_text(body,1,2000,true)),sent_at timestamptz NOT NULL DEFAULT date_trunc('milliseconds',clock_timestamp()),
 UNIQUE(conversation_id,sender_id,client_id)
);
CREATE INDEX communication_message_order ON platform_communication.messages(conversation_id,seq DESC);
CREATE INDEX communication_message_rate ON platform_communication.messages(sender_id,sent_at DESC);
CREATE TABLE platform_communication.read_state(
 account_id uuid NOT NULL REFERENCES identity.accounts(id),conversation_id uuid NOT NULL REFERENCES platform_communication.conversations(id),
 through_seq bigint NOT NULL CHECK(through_seq>0),PRIMARY KEY(account_id,conversation_id)
);
CREATE FUNCTION platform_communication.live_member(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM identity.accounts x WHERE x.id=a AND x.active AND x.validation_only AND EXISTS(SELECT 1 FROM identity.grants g WHERE g.account_id=a AND g.role='member' AND g.scope='self' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>statement_timestamp())))
$$;
CREATE FUNCTION platform_communication.blocked(a uuid,b uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM platform_communication.blocks x WHERE (x.blocker=a AND x.blocked=b) OR (x.blocker=b AND x.blocked=a))
$$;
CREATE FUNCTION platform_communication.pair_lock(a uuid,b uuid) RETURNS void LANGUAGE sql SET search_path=pg_catalog AS $$
 SELECT pg_advisory_xact_lock(hashtextextended('pinu-communication:'||least(a,b)::text||':'||greatest(a,b)::text,0))
$$;
CREATE FUNCTION platform_communication.settings(a uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('version',coalesce(p.version,0),'ownHandle',m.handle,'preferences',jsonb_build_object('discoverable',coalesce(p.discoverable,false),'mode',coalesce(p.mode,'invite'),'shareRead',coalesce(p.share_read,false)))
 FROM (SELECT a AS account_id) x LEFT JOIN platform_communication.preferences p USING(account_id) LEFT JOIN platform_member.profiles m USING(account_id)
$$;
CREATE FUNCTION platform_communication.discoverable(a uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT platform_communication.live_member(a) AND EXISTS(SELECT 1 FROM platform_member.profiles m JOIN platform_communication.preferences p USING(account_id) WHERE m.account_id=a AND p.discoverable)
$$;
CREATE FUNCTION platform_communication.summary(c platform_communication.conversations,a uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',c.id,'peer',p.handle,'state',c.state,'direction',CASE WHEN c.initiator=a THEN 'outgoing' ELSE 'incoming' END,
 'updatedAt',platform_content.utc(c.updated_at),'unread',(SELECT count(*)::int FROM platform_communication.messages m WHERE m.conversation_id=c.id AND m.sender_id<>a AND m.seq>coalesce(r.through_seq,0)),
 'canSend',c.state='active' AND platform_communication.live_member(peer.id) AND NOT platform_communication.blocked(a,peer.id),
 'blockedBySelf',EXISTS(SELECT 1 FROM platform_communication.blocks b WHERE b.blocker=a AND b.blocked=peer.id))
 FROM (SELECT CASE WHEN c.low_id=a THEN c.high_id ELSE c.low_id END AS id) peer
 JOIN platform_member.profiles p ON p.account_id=peer.id LEFT JOIN platform_communication.read_state r ON r.account_id=a AND r.conversation_id=c.id
$$;
CREATE FUNCTION platform_communication.read(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v text:=q->>'view';b uuid;c platform_communication.conversations%ROWTYPE;n integer;f text;cur text;at timestamptz;after_id uuid;before_seq bigint;result jsonb;
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR jsonb_typeof(q)<>'object' OR octet_length(q::text)>2048 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid communication query';END IF;
 IF v='settings' AND platform_content.keys(q,ARRAY['view']) THEN RETURN platform_communication.settings(a);
 ELSIF v='people' AND platform_content.keys(q,ARRAY['view']) THEN
  RETURN jsonb_build_object('following',coalesce((SELECT jsonb_agg(p.handle ORDER BY p.handle) FROM platform_communication.follows x JOIN platform_member.profiles p ON p.account_id=x.followed WHERE x.follower=a AND NOT platform_communication.blocked(a,x.followed)),'[]'::jsonb),
   'blocked',coalesce((SELECT jsonb_agg(p.handle ORDER BY p.handle) FROM platform_communication.blocks x JOIN platform_member.profiles p ON p.account_id=x.blocked WHERE x.blocker=a),'[]'::jsonb));
 ELSIF v='lookup' AND platform_content.keys(q,ARRAY['view','handle']) AND platform_member.valid_handle(q->>'handle') THEN
  SELECT account_id INTO b FROM platform_member.profiles WHERE handle=q->>'handle';
  IF b IS NULL OR b=a OR NOT platform_communication.discoverable(b) OR platform_communication.blocked(a,b) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
  RETURN jsonb_build_object('handle',q->>'handle','following',EXISTS(SELECT 1 FROM platform_communication.follows x WHERE x.follower=a AND x.followed=b),'blocked',false);
 ELSIF v='inbox' AND platform_content.keys(q,ARRAY['view','filter','limit','cursor']) THEN
  f:=q->>'filter';n:=(q->>'limit')::int;cur:=q->>'cursor';
  IF f NOT IN ('all','requests','unread') OR n NOT BETWEEN 1 AND 30 OR f IS NULL OR n IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox query';END IF;
  IF cur IS NOT NULL THEN
   IF cur!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[a-f0-9-]{36}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox cursor';END IF;
   at:=split_part(cur,'~',1)::timestamptz;after_id:=split_part(cur,'~',2)::uuid;
  END IF;
  WITH rows AS (
   SELECT c0.id,c0.updated_at,platform_communication.summary(c0,a) AS item FROM platform_communication.conversations c0
   WHERE a IN(c0.low_id,c0.high_id) AND (at IS NULL OR (c0.updated_at,c0.id)<(at,after_id))
   AND (f<>'requests' OR (c0.state='pending' AND c0.initiator<>a))
  ), scoped AS (SELECT * FROM rows WHERE f<>'unread' OR (item->>'unread')::int>0),
  ranked AS (SELECT *,row_number() OVER(ORDER BY updated_at DESC,id DESC) AS rn FROM scoped ORDER BY updated_at DESC,id DESC LIMIT n+1)
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY rn) FILTER(WHERE rn<=n),'[]'::jsonb),'nextCursor',CASE WHEN count(*)>n THEN max(platform_content.utc(updated_at)||'~'||id::text) FILTER(WHERE rn=n) END) INTO result FROM ranked;
  RETURN result;
 ELSIF v='thread' AND platform_content.keys(q,ARRAY['view','id','limit','before']) THEN
  n:=(q->>'limit')::int;before_seq:=(q->>'before')::bigint;
  IF n IS NULL OR n NOT BETWEEN 1 AND 30 OR (before_seq IS NOT NULL AND before_seq<=0) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid thread query';END IF;
  SELECT * INTO c FROM platform_communication.conversations WHERE id=(q->>'id')::uuid AND a IN(low_id,high_id);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='conversation unavailable';END IF;
  b:=CASE WHEN c.low_id=a THEN c.high_id ELSE c.low_id END;
  WITH page AS (
   SELECT m.seq,jsonb_build_object('seq',m.seq::text,'clientId',m.client_id,'own',m.sender_id=a,'text',m.body,'sentAt',platform_content.utc(m.sent_at),
    'status',CASE WHEN m.sender_id<>a THEN NULL WHEN coalesce(p.share_read,false) AND NOT platform_communication.blocked(a,b) AND coalesce(rs.through_seq,0)>=m.seq THEN 'read' ELSE 'saved' END) AS item
   FROM platform_communication.messages m LEFT JOIN platform_communication.preferences p ON p.account_id=b LEFT JOIN platform_communication.read_state rs ON rs.account_id=b AND rs.conversation_id=c.id
   WHERE m.conversation_id=c.id AND (before_seq IS NULL OR m.seq<before_seq) ORDER BY m.seq DESC LIMIT n+1
  ), ranked AS (SELECT *,row_number() OVER(ORDER BY seq DESC) rn FROM page)
  SELECT jsonb_build_object('conversation',platform_communication.summary(c,a),'items',coalesce(jsonb_agg(item ORDER BY seq) FILTER(WHERE rn<=n),'[]'::jsonb),'nextBefore',CASE WHEN count(*)>n THEN (min(seq) FILTER(WHERE rn<=n))::text END) INTO result FROM ranked;
  RETURN result;
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid communication query';END IF;
END$$;
CREATE FUNCTION platform_communication.mutate(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE act text:=q->>'action';op text;b uuid;c platform_communication.conversations%ROWTYPE;pref jsonb;expected integer;current_version integer;mode text;msg platform_communication.messages%ROWTYPE;through_seq bigint;changed integer:=0;out_id uuid;out_seq text;stamp timestamptz:=date_trunc('milliseconds',clock_timestamp());
BEGIN
 PERFORM platform_member.require_self(a,s);
 IF q IS NULL OR jsonb_typeof(q)<>'object' OR octet_length(q::text)>12288 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid communication mutation';END IF;
 IF act='preferences' AND platform_content.keys(q,ARRAY['action','expectedVersion','preferences']) THEN
  expected:=(q->>'expectedVersion')::int;pref:=q->'preferences';
  IF expected IS NULL OR expected<0 OR expected=2147483647 OR NOT coalesce(platform_content.keys(pref,ARRAY['discoverable','mode','shareRead']),false) OR jsonb_typeof(pref->'discoverable')<>'boolean' OR jsonb_typeof(pref->'shareRead')<>'boolean' OR jsonb_typeof(pref->'mode')<>'string' OR pref->>'mode' NOT IN('invite','direct','mutual','closed') THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid contact settings';END IF;
  IF (pref->>'discoverable')::boolean AND NOT EXISTS(SELECT 1 FROM platform_member.profiles WHERE account_id=a) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='profile handle required';END IF;
  SELECT version INTO current_version FROM platform_communication.preferences WHERE account_id=a;
  IF coalesce(current_version,0)<>expected THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='settings conflict';END IF;
  INSERT INTO platform_communication.preferences(account_id,discoverable,mode,share_read,version) VALUES(a,(pref->>'discoverable')::boolean,pref->>'mode',(pref->>'shareRead')::boolean,1)
  ON CONFLICT(account_id) DO UPDATE SET discoverable=EXCLUDED.discoverable,mode=EXCLUDED.mode,share_read=EXCLUDED.share_read,version=platform_communication.preferences.version+1,updated_at=clock_timestamp();
  changed:=1;
 ELSIF act IN('relationship','start') AND platform_member.valid_handle(q->>'handle') AND ((act='relationship' AND platform_content.keys(q,ARRAY['action','handle','operation'])) OR (act='start' AND platform_content.keys(q,ARRAY['action','handle']))) THEN
  SELECT account_id INTO b FROM platform_member.profiles WHERE handle=q->>'handle';
  IF act='relationship' AND q->>'operation' IN ('unfollow','unblock') AND (b IS NULL OR b=a) THEN RETURN jsonb_build_object('changed',false,'conversationId',NULL,'messageSeq',NULL);END IF;
  IF b IS NULL OR b=a OR NOT EXISTS(SELECT 1 FROM platform_member.profiles WHERE account_id=a) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
  PERFORM platform_communication.pair_lock(a,b);
  SELECT * INTO c FROM platform_communication.conversations WHERE low_id=least(a,b) AND high_id=greatest(a,b) FOR UPDATE;
  op:=q->>'operation';
  IF act='relationship' THEN
   IF op='unblock' THEN
    DELETE FROM platform_communication.blocks WHERE blocker=a AND blocked=b;GET DIAGNOSTICS changed=ROW_COUNT;
   ELSIF op='unfollow' THEN
    DELETE FROM platform_communication.follows WHERE follower=a AND followed=b;GET DIAGNOSTICS changed=ROW_COUNT;
   ELSIF op='follow' THEN
    IF NOT platform_communication.discoverable(a) OR NOT platform_communication.discoverable(b) OR platform_communication.blocked(a,b) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
    IF (SELECT count(*) FROM platform_communication.follows WHERE follower=a)>=500 AND NOT EXISTS(SELECT 1 FROM platform_communication.follows WHERE follower=a AND followed=b) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='following limit';END IF;
    INSERT INTO platform_communication.follows(follower,followed) VALUES(a,b) ON CONFLICT DO NOTHING;GET DIAGNOSTICS changed=ROW_COUNT;
   ELSIF op='block' THEN
    IF c.id IS NULL AND NOT platform_communication.discoverable(b) AND NOT EXISTS(SELECT 1 FROM platform_communication.follows WHERE follower=a AND followed=b) AND NOT EXISTS(SELECT 1 FROM platform_communication.blocks WHERE blocker=a AND blocked=b) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
    IF (SELECT count(*) FROM platform_communication.blocks WHERE blocker=a)>=500 AND NOT EXISTS(SELECT 1 FROM platform_communication.blocks WHERE blocker=a AND blocked=b) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='block limit';END IF;
    INSERT INTO platform_communication.blocks(blocker,blocked) VALUES(a,b) ON CONFLICT DO NOTHING;GET DIAGNOSTICS changed=ROW_COUNT;
    DELETE FROM platform_communication.follows WHERE (follower=a AND followed=b) OR(follower=b AND followed=a);
    UPDATE platform_communication.conversations SET state='closed',updated_at=greatest(updated_at,date_trunc('milliseconds',clock_timestamp())) WHERE id=c.id AND state IN('active','pending');
   ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid relationship';END IF;
  ELSE
   IF platform_communication.blocked(a,b) OR NOT platform_communication.live_member(b) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
   IF c.id IS NOT NULL THEN out_id:=c.id;
   ELSE
    IF NOT platform_communication.discoverable(a) OR NOT platform_communication.discoverable(b) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
    SELECT coalesce(p.mode,'invite') INTO mode FROM platform_communication.preferences p WHERE p.account_id=b FOR SHARE;
    mode:=coalesce(mode,'invite');
    IF mode='closed' OR (mode='mutual' AND NOT(EXISTS(SELECT 1 FROM platform_communication.follows WHERE follower=a AND followed=b) AND EXISTS(SELECT 1 FROM platform_communication.follows WHERE follower=b AND followed=a))) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='contact unavailable';END IF;
    IF (SELECT count(*) FROM platform_communication.conversations WHERE initiator=a AND created_at>clock_timestamp()-interval '24 hours')>=8 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='contact rate limit';END IF;
    INSERT INTO platform_communication.conversations(low_id,high_id,initiator,state) VALUES(least(a,b),greatest(a,b),a,CASE WHEN mode='invite' THEN 'pending' ELSE 'active' END) RETURNING id INTO out_id;changed:=1;
   END IF;
  END IF;
 ELSIF act IN('decide','send','read') THEN
  SELECT * INTO c FROM platform_communication.conversations WHERE id=(q->>'id')::uuid AND a IN(low_id,high_id);
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='conversation unavailable';END IF;
  b:=CASE WHEN c.low_id=a THEN c.high_id ELSE c.low_id END;out_id:=c.id;
  PERFORM platform_communication.pair_lock(a,b);
  SELECT * INTO STRICT c FROM platform_communication.conversations WHERE id=out_id FOR UPDATE;
  IF act='decide' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','accept']) OR jsonb_typeof(q->'accept')<>'boolean' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid invitation decision';END IF;
   IF c.state<>'pending' OR c.initiator=a OR platform_communication.blocked(a,b) OR NOT platform_communication.live_member(b) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='invitation unavailable';END IF;
   UPDATE platform_communication.conversations SET state=CASE WHEN (q->>'accept')::boolean THEN 'active' ELSE 'declined' END,updated_at=greatest(updated_at,date_trunc('milliseconds',clock_timestamp())) WHERE id=c.id;changed:=1;
  ELSIF act='send' THEN
   IF NOT platform_content.keys(q,ARRAY['action','id','clientId','text']) OR jsonb_typeof(q->'text')<>'string' OR NOT platform_member.safe_text(q->>'text',1,2000,true) THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid message';END IF;
   IF c.state<>'active' OR platform_communication.blocked(a,b) OR NOT platform_communication.live_member(b) THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='conversation unavailable';END IF;
   SELECT * INTO msg FROM platform_communication.messages WHERE conversation_id=c.id AND sender_id=a AND client_id=(q->>'clientId')::uuid;
   IF FOUND THEN
    IF msg.body<>q->>'text' THEN RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='message identity conflict';END IF;
    out_seq:=msg.seq::text;
   ELSE
    IF (SELECT count(*) FROM platform_communication.messages WHERE sender_id=a AND sent_at>clock_timestamp()-interval '1 minute')>=30 OR (SELECT count(*) FROM platform_communication.messages WHERE sender_id=a AND sent_at>clock_timestamp()-interval '24 hours')>=300 THEN RAISE EXCEPTION USING ERRCODE='54000',MESSAGE='message rate limit';END IF;
    INSERT INTO platform_communication.messages(conversation_id,sender_id,client_id,body) VALUES(c.id,a,(q->>'clientId')::uuid,q->>'text') RETURNING seq::text INTO out_seq;
    UPDATE platform_communication.conversations SET updated_at=greatest(updated_at,date_trunc('milliseconds',clock_timestamp())) WHERE id=c.id;changed:=1;
   END IF;
  ELSE
   IF NOT platform_content.keys(q,ARRAY['action','id','through']) OR jsonb_typeof(q->'through')<>'string' OR q->>'through' !~ '^[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid read watermark';END IF;
   through_seq:=(q->>'through')::bigint;
   IF NOT EXISTS(SELECT 1 FROM platform_communication.messages WHERE conversation_id=c.id AND seq=through_seq) THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='message unavailable';END IF;
   INSERT INTO platform_communication.read_state(account_id,conversation_id,through_seq) VALUES(a,c.id,through_seq)
   ON CONFLICT(account_id,conversation_id) DO UPDATE SET through_seq=EXCLUDED.through_seq WHERE platform_communication.read_state.through_seq<EXCLUDED.through_seq;
   GET DIAGNOSTICS changed=ROW_COUNT;
  END IF;
 ELSE RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid communication mutation';END IF;
 RETURN jsonb_build_object('changed',changed>0,'conversationId',out_id,'messageSeq',out_seq);
END$$;
REVOKE ALL ON ALL TABLES IN SCHEMA platform_communication FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA platform_communication FROM PUBLIC;
GRANT USAGE ON SCHEMA platform_communication TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_communication.read(uuid,uuid,jsonb),platform_communication.mutate(uuid,uuid,jsonb) TO pinu_identity_runtime;
COMMIT;
