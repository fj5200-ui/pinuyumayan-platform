-- R18: backward-compatible authenticated inbox peer-handle search. Existing grants and ownership retained by CREATE OR REPLACE.
CREATE OR REPLACE FUNCTION platform_communication.read(a uuid,s uuid,q jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v text:=q->>'view';b uuid;c platform_communication.conversations%ROWTYPE;n integer;f text;cur text;at timestamptz;after_id uuid;before_seq bigint;needle text;result jsonb;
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
 ELSIF v='inbox' AND (platform_content.keys(q,ARRAY['view','filter','limit','cursor']) OR platform_content.keys(q,ARRAY['view','filter','limit','cursor','q'])) THEN
  f:=q->>'filter';n:=(q->>'limit')::int;cur:=q->>'cursor';
  IF q?'q' THEN
   needle:=q->>'q';
   IF jsonb_typeof(q->'q') IS DISTINCT FROM 'string' OR needle IS NULL OR needle!~'^[a-z0-9-]{1,32}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox search';END IF;
  END IF;
  IF f NOT IN ('all','requests','unread') OR n NOT BETWEEN 1 AND 30 OR f IS NULL OR n IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox query';END IF;
  IF cur IS NOT NULL THEN
   IF cur!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z~[a-f0-9-]{36}$' THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid inbox cursor';END IF;
   at:=split_part(cur,'~',1)::timestamptz;after_id:=split_part(cur,'~',2)::uuid;
  END IF;
  WITH rows AS (
   SELECT c0.id,c0.updated_at,platform_communication.summary(c0,a) AS item FROM platform_communication.conversations c0
   WHERE a IN(c0.low_id,c0.high_id) AND (at IS NULL OR (c0.updated_at,c0.id)<(at,after_id))
   AND (f<>'requests' OR (c0.state='pending' AND c0.initiator<>a))
  ), scoped AS (SELECT * FROM rows WHERE (f<>'unread' OR (item->>'unread')::int>0) AND (needle IS NULL OR strpos(item->>'peer',needle)>0)),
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
