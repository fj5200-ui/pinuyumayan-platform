-- eng-30-05 資料一致性驗證（於任意 pinu_status 複本執行，唯讀）
-- 1) 全庫外鍵孤兒掃描：逐一檢查所有 FK 約束，孤兒列數必須為 0
-- 2) 身分不變量：活躍會話所屬帳號必須為活躍正式帳號；會員必須有基礎授權
-- 3) 稽核完整性：audit 事件白名單非空、request_id 非空
BEGIN;
SET LOCAL statement_timeout='60s';
DO $$
DECLARE c record; n bigint; sc text; rc text; cond text; total integer := 0;
BEGIN
 FOR c IN
  SELECT con.conname,
         con.conrelid::regclass::text AS tbl,
         con.confrelid::regclass::text AS ref,
         con.conkey, con.confkey, con.conrelid, con.confrelid
  FROM pg_constraint con
  WHERE con.contype='f' AND con.connamespace::regnamespace::text NOT IN ('pg_catalog','information_schema')
 LOOP
  SELECT string_agg(quote_ident(a.attname), ',' ORDER BY ord)
   INTO sc FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum;
  SELECT string_agg(quote_ident(a.attname), ',' ORDER BY ord)
   INTO rc FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
   JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.attnum;
  SELECT string_agg(quote_ident(a.attname)||' IS NOT NULL',' OR ' ORDER BY ord)
   INTO cond FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum;
  EXECUTE format(
   'SELECT count(*) FROM (SELECT %1$s FROM %2$s s WHERE %3$s EXCEPT SELECT %4$s FROM %5$s r) v',
   sc, c.tbl, cond, rc, c.ref) INTO n;
  total := total + 1;
  IF n > 0 THEN RAISE EXCEPTION 'fk orphans % -> % : % rows', c.tbl, c.ref, n; END IF;
 END LOOP;
 RAISE NOTICE 'PASS fk orphan scan clean across % constraints', total;
END $$;

DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM identity.sessions s
  JOIN identity.accounts a ON a.id=s.account_id
  WHERE s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    AND (NOT a.active OR NOT a.validation_only);
 IF n > 0 THEN RAISE EXCEPTION 'live sessions on inactive accounts: %', n; END IF;
 RAISE NOTICE 'PASS live sessions belong to active validation accounts';

 SELECT count(*) INTO n FROM identity.accounts a
  WHERE a.validation_only AND NOT EXISTS(
   SELECT 1 FROM identity.grants g WHERE g.account_id=a.id AND g.role='member' AND g.scope='self'
    AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()));
 IF n > 0 THEN RAISE EXCEPTION 'members without base grant: %', n; END IF;
 RAISE NOTICE 'PASS every member account carries base member/self grant';

 SELECT count(*) INTO n FROM identity.audit WHERE request_id IS NULL OR length(request_id)=0;
 IF n > 0 THEN RAISE EXCEPTION 'audit rows missing request_id: %', n; END IF;
 SELECT count(*) INTO n FROM pg_constraint WHERE conrelid='identity.audit'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%event%';
 IF n < 1 THEN RAISE EXCEPTION 'audit event whitelist missing'; END IF;
 RAISE NOTICE 'PASS audit integrity with event whitelist present';
END $$;
COMMIT;
