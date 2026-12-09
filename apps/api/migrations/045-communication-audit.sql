-- MAIN takeover 2026-12-09: preserve the existing communication service.
-- 042-044 are unmerged Z.ai candidates in a different private-message schema.
-- This migration depends on 015 and identity.audit, not on those candidates.
-- No message text, contact handle, token or recipient is stored in audit.
BEGIN;
SET LOCAL statement_timeout='12s';
SET LOCAL lock_timeout='3s';
DO $$
DECLARE cons record; evs text[]; addl text[] := ARRAY[
 'communication_preferences_updated','communication_followed','communication_unfollowed',
 'communication_blocked','communication_unblocked','communication_invitation_started',
 'communication_invitation_accepted','communication_invitation_declined',
 'communication_message_saved','communication_read_updated'];
BEGIN
 SELECT conname,pg_get_constraintdef(oid) AS def INTO STRICT cons
 FROM pg_constraint
 WHERE conrelid='identity.audit'::regclass AND contype='c'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='identity.audit'::regclass AND attname='event')]::smallint[];
 SELECT array_agg(DISTINCT m[1]) INTO evs
 FROM regexp_matches(cons.def,'''([^'']+)''::text','g') AS m;
 IF evs IS NULL OR cardinality(evs)<4 OR NOT('login_success'=ANY(evs))
 OR EXISTS(SELECT 1 FROM unnest(evs) AS e WHERE e!~'^[a-z][a-z0-9_]*$')
 THEN RAISE EXCEPTION 'unexpected audit event constraint'; END IF;
 IF addl<@evs THEN RETURN; END IF;
 SELECT array_agg(DISTINCT e ORDER BY e) INTO evs FROM unnest(evs||addl) AS e;
 EXECUTE format('ALTER TABLE identity.audit DROP CONSTRAINT %I',cons.conname);
 EXECUTE format('ALTER TABLE identity.audit ADD CONSTRAINT %I CHECK(event IN (%s))',cons.conname,
  (SELECT string_agg(quote_literal(e),',') FROM unnest(evs) AS e));
END$$;
COMMIT;
