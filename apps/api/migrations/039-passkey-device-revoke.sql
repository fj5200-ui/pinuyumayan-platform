-- R62: close the pending device/credential authorization gap in the unmerged 039 candidate.
-- Account, session, member grant, step-up, target mutation and audit are transaction-bound.
BEGIN;
SET LOCAL statement_timeout='20s';
SET LOCAL lock_timeout='4s';

CREATE FUNCTION identity.device_actor_valid(p_account uuid,p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM identity.accounts a WHERE a.id=p_account AND a.active AND a.validation_only FOR NO KEY UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM identity.sessions s WHERE s.id=p_session AND s.account_id=p_account AND s.revoked_at IS NULL
  AND s.expires_at>clock_timestamp() AND s.last_seen_at>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM identity.grants g WHERE g.account_id=p_account AND g.role='member' AND g.scope='self'
  AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()) FOR SHARE;
 RETURN FOUND;
END$$;

CREATE FUNCTION identity.member_device_inventory(p_account uuid,p_session uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE requests jsonb; credentials jsonb;
BEGIN
 IF NOT identity.device_actor_valid(p_account,p_session) THEN RETURN jsonb_build_object('ok',false,'reason','actor-denied'); END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',d.id,'kind','request','label',d.label,'status',d.status,
  'requestedAt',to_char(d.requested_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'lastUsedAt',NULL)
  ORDER BY d.requested_at DESC,d.id),'[]'::jsonb) INTO requests
 FROM (SELECT r.id,r.label,r.status,r.requested_at FROM identity.device_requests r WHERE r.account_id=p_account
       ORDER BY r.requested_at DESC,r.id LIMIT 50) d;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',c.credential_id,'kind','passkey','label',COALESCE(c.device_label,'passkey'),'status','active',
  'requestedAt',to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'lastUsedAt',to_char(c.last_used_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  ORDER BY c.created_at DESC,c.credential_id),'[]'::jsonb) INTO credentials
 FROM (SELECT k.credential_id,k.device_label,k.created_at,k.last_used_at FROM identity.passkey_credentials k WHERE k.account_id=p_account
       ORDER BY k.created_at DESC,k.credential_id LIMIT 50) c;
 RETURN jsonb_build_object('ok',true,'devices',requests||credentials);
END$$;

CREATE FUNCTION identity.request_member_device(p_account uuid,p_session uuid,p_hash text,p_label text,p_request_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target uuid;
BEGIN
 IF p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' OR p_label IS NULL OR length(p_label) NOT BETWEEN 1 AND 120
 OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid device request';
 END IF;
 IF NOT identity.device_actor_valid(p_account,p_session) THEN RETURN jsonb_build_object('ok',false,'reason','actor-denied'); END IF;
 SELECT d.id INTO target FROM identity.device_requests d WHERE d.account_id=p_account AND d.device_hash=p_hash AND d.status='pending' FOR UPDATE;
 IF target IS NULL THEN
  INSERT INTO identity.device_requests(account_id,device_hash,label) VALUES(p_account,p_hash,p_label) RETURNING id INTO target;
  INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES('device_requested',p_account,p_session,p_request_id);
 END IF;
 RETURN jsonb_build_object('ok',true,'deviceId',target);
END$$;

CREATE FUNCTION identity.decide_member_device(p_account uuid,p_session uuid,p_device text,p_step_hash text,p_action text,p_request_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE request_target uuid; request_status text; credential_target bigint; event_name text; result_id text;
BEGIN
 IF p_device IS NULL OR length(p_device) NOT BETWEEN 32 AND 1024 OR p_device!~'^[A-Za-z0-9_-]+$'
 OR p_step_hash IS NULL OR p_step_hash!~'^[a-f0-9]{64}$'
 OR p_action IS NULL OR p_action NOT IN ('approved','revoked')
 OR p_request_id IS NULL OR length(p_request_id) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid device decision input';
 END IF;
 IF NOT identity.device_actor_valid(p_account,p_session) THEN RETURN jsonb_build_object('ok',false,'reason','actor-denied'); END IF;
 PERFORM 1 FROM identity.step_ups u WHERE u.token_hash=p_step_hash AND u.account_id=p_account AND u.session_id=p_session
  AND u.purpose='device-approve' AND u.consumed_at IS NULL AND u.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','step-up-required'); END IF;
 IF p_device~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  SELECT d.id,d.status INTO request_target,request_status FROM identity.device_requests d
   WHERE d.id=p_device::uuid AND d.account_id=p_account FOR UPDATE;
 END IF;
 IF request_target IS NOT NULL THEN
  IF (p_action='approved' AND request_status<>'pending') OR (p_action='revoked' AND request_status NOT IN ('pending','approved')) THEN
   RETURN jsonb_build_object('ok',false,'reason','device-not-found');
  END IF;
 ELSIF p_action='revoked' THEN
  SELECT c.id INTO credential_target FROM identity.passkey_credentials c WHERE c.account_id=p_account AND c.credential_id=p_device FOR UPDATE;
  IF credential_target IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','device-not-found'); END IF;
 ELSE
  RETURN jsonb_build_object('ok',false,'reason','device-not-found');
 END IF;
 UPDATE identity.step_ups u SET consumed_at=clock_timestamp() WHERE u.token_hash=p_step_hash AND u.account_id=p_account
  AND u.session_id=p_session AND u.purpose='device-approve' AND u.consumed_at IS NULL AND u.expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','step-up-required'); END IF;
 IF request_target IS NOT NULL THEN
  UPDATE identity.device_requests d SET status=p_action,decided_at=clock_timestamp(),decided_by=p_account
   WHERE d.id=request_target AND d.account_id=p_account AND d.status=request_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'device changed during decision'; END IF;
  event_name=CASE WHEN p_action='approved' THEN 'device_approved' ELSE 'device_revoked' END;
  result_id=request_target::text;
 ELSE
  DELETE FROM identity.passkey_credentials c WHERE c.id=credential_target AND c.account_id=p_account AND c.credential_id=p_device;
  IF NOT FOUND THEN RAISE EXCEPTION 'credential changed during decision'; END IF;
  event_name='passkey_removed'; result_id=p_device;
 END IF;
 INSERT INTO identity.audit(event,account_id,session_id,request_id) VALUES(event_name,p_account,p_session,p_request_id);
 RETURN jsonb_build_object('ok',true,'deviceId',result_id,'status',p_action);
END$$;

REVOKE ALL ON FUNCTION identity.device_actor_valid(uuid,uuid),
 identity.member_device_inventory(uuid,uuid),identity.request_member_device(uuid,uuid,text,text,text),
 identity.decide_member_device(uuid,uuid,text,text,text,text)
 FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION identity.member_device_inventory(uuid,uuid),
 identity.request_member_device(uuid,uuid,text,text,text),
 identity.decide_member_device(uuid,uuid,text,text,text,text) TO pinu_identity_runtime;
REVOKE ALL ON identity.device_requests FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
COMMIT;
