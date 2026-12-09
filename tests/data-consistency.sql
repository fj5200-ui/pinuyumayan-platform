-- eng-30-05 資料一致性驗證（於任意 pinu_status 複本執行，唯讀）
-- 1) 全庫外鍵孤兒掃描，依 PostgreSQL MATCH SIMPLE／FULL 的 NULL 語義逐列計數。
-- 2) 身分不變量：活躍會話所屬帳號必須為活躍驗證帳號；會員必須有基礎授權。
-- 3) 稽核完整性：audit 事件白名單非空、request_id 非空。
BEGIN;
SET LOCAL statement_timeout='60s';
DO $$
DECLARE c record; n bigint; all_nonnull text; any_nonnull text; join_predicate text;
 predicate text; total integer := 0;
BEGIN
 FOR c IN
  SELECT con.conname,con.conrelid::regclass::text AS tbl,
         con.confrelid::regclass::text AS ref,con.conkey,con.confkey,
         con.conrelid,con.confrelid,con.confmatchtype
  FROM pg_constraint con
  WHERE con.contype='f' AND con.connamespace::regnamespace::text NOT IN ('pg_catalog','information_schema')
 LOOP
  SELECT string_agg(format('s.%I IS NOT NULL',a.attname),' AND ' ORDER BY k.ord),
         string_agg(format('s.%I IS NOT NULL',a.attname),' OR ' ORDER BY k.ord),
         string_agg(format('s.%I=r.%I',a.attname,b.attname),' AND ' ORDER BY k.ord)
   INTO all_nonnull,any_nonnull,join_predicate
   FROM unnest(c.conkey,c.confkey) WITH ORDINALITY AS k(source_attnum,target_attnum,ord)
   JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.source_attnum
   JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=k.target_attnum;
  IF c.confmatchtype='s' THEN
   -- MATCH SIMPLE exempts the row if ANY referencing column is NULL.
   predicate:=format('(%s) AND NOT EXISTS(SELECT 1 FROM %s r WHERE %s)',all_nonnull,c.ref,join_predicate);
  ELSIF c.confmatchtype='f' THEN
   -- MATCH FULL permits all NULL, rejects mixed NULL, and checks complete keys.
   predicate:=format('(%s) AND (NOT (%s) OR NOT EXISTS(SELECT 1 FROM %s r WHERE %s))',any_nonnull,all_nonnull,c.ref,join_predicate);
  ELSE
   RAISE EXCEPTION 'unsupported foreign key match type % for %.%',c.confmatchtype,c.tbl,c.conname;
  END IF;
  -- NOT EXISTS preserves duplicate orphan rows; EXCEPT would collapse keys.
  EXECUTE format('SELECT count(*) FROM %s s WHERE %s',c.tbl,predicate) INTO n;
  total:=total+1;
  IF n>0 THEN RAISE EXCEPTION 'fk orphans % -> % : % rows',c.tbl,c.ref,n;END IF;
 END LOOP;
 RAISE NOTICE 'PASS fk orphan scan clean across % constraints',total;
END $$;

DO $$
DECLARE n bigint;
BEGIN
 SELECT count(*) INTO n FROM identity.sessions s
  JOIN identity.accounts a ON a.id=s.account_id
  WHERE s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
    AND (NOT a.active OR NOT a.validation_only);
 IF n>0 THEN RAISE EXCEPTION 'live sessions on inactive accounts: %',n;END IF;
 RAISE NOTICE 'PASS live sessions belong to active validation accounts';
 SELECT count(*) INTO n FROM identity.accounts a
  WHERE a.validation_only AND NOT EXISTS(
   SELECT 1 FROM identity.grants g WHERE g.account_id=a.id AND g.role='member' AND g.scope='self'
    AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp()));
 IF n>0 THEN RAISE EXCEPTION 'members without base grant: %',n;END IF;
 RAISE NOTICE 'PASS every member account carries base member/self grant';
 SELECT count(*) INTO n FROM identity.audit WHERE request_id IS NULL OR length(request_id)=0;
 IF n>0 THEN RAISE EXCEPTION 'audit rows missing request_id: %',n;END IF;
 SELECT count(*) INTO n FROM pg_constraint WHERE conrelid='identity.audit'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%event%';
 IF n<1 THEN RAISE EXCEPTION 'audit event whitelist missing';END IF;
 RAISE NOTICE 'PASS audit integrity with event whitelist present';
END $$;
COMMIT;
