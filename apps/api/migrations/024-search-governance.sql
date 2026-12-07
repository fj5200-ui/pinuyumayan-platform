BEGIN;
-- Administrative counts are computed from the same current public projection as search.
-- No record IDs, private text, alias strings or evidence references are returned.
CREATE FUNCTION platform_search.governance_summary(a uuid,s uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 PERFORM 1 FROM identity.sessions i JOIN identity.accounts u ON u.id=i.account_id
 WHERE i.id=s AND i.account_id=a AND u.active AND u.validation_only
 AND i.revoked_at IS NULL AND i.expires_at>clock_timestamp()
 AND i.last_seen_at>clock_timestamp()-interval '30 minutes' AND i.level IN ('totp','passkey')
 FOR SHARE OF i,u;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='strong session required';END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='member' AND scope='self' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='member grant required';END IF;
 PERFORM 1 FROM identity.grants WHERE account_id=a AND role='system-operator' AND scope='system' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='system scope required';END IF;
 WITH kinds AS (SELECT unnest(ARRAY['culture','places','language','events','news','knowledge']) AS kind),
 docs AS MATERIALIZED (SELECT kind,id FROM platform_search.documents),
 aliases AS (
 SELECT x.kind,count(*) FILTER (WHERE x.state='pending') AS pending,
 count(*) FILTER (WHERE x.state='approved' AND x.approved_at<=statement_timestamp() AND (x.revoked_at IS NULL OR x.revoked_at>statement_timestamp()) AND d.id IS NOT NULL) AS effective,
 count(*) FILTER (WHERE x.state='denied' OR (x.revoked_at IS NOT NULL AND x.revoked_at<=statement_timestamp())) AS denied
 FROM platform_search.reviewed_aliases x LEFT JOIN docs d ON d.kind=x.kind AND d.id=x.record_id
 GROUP BY x.kind
 ),
 totals AS (SELECT kind,count(*) AS public_count FROM docs GROUP BY kind)
 SELECT jsonb_build_object('kinds',jsonb_agg(jsonb_build_object('kind',k.kind,'publicCount',coalesce(t.public_count,0),
 'pendingAliases',coalesce(a1.pending,0),'effectiveAliases',coalesce(a1.effective,0),'deniedOrRevokedAliases',coalesce(a1.denied,0)) ORDER BY k.kind))
 INTO result FROM kinds k LEFT JOIN totals t USING(kind) LEFT JOIN aliases a1 USING(kind);
 RETURN result;
END$$;
REVOKE ALL ON FUNCTION platform_search.governance_summary(uuid,uuid) FROM PUBLIC,status_reader_writer;
GRANT USAGE ON SCHEMA platform_search TO pinu_identity_runtime;
GRANT EXECUTE ON FUNCTION platform_search.governance_summary(uuid,uuid) TO pinu_identity_runtime;
COMMIT;
