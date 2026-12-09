-- Temporary tables only. PostgreSQL itself confirms the expected NULL semantics.
CREATE TEMP TABLE reconciliation_fk_parent(a integer,b integer,PRIMARY KEY(a,b));
INSERT INTO reconciliation_fk_parent VALUES(1,2);
CREATE TEMP TABLE reconciliation_fk_simple(a integer,b integer,FOREIGN KEY(a,b) REFERENCES reconciliation_fk_parent MATCH SIMPLE);
CREATE TEMP TABLE reconciliation_fk_full(a integer,b integer,FOREIGN KEY(a,b) REFERENCES reconciliation_fk_parent MATCH FULL);
INSERT INTO reconciliation_fk_simple VALUES(NULL,NULL),(NULL,2),(1,NULL),(1,2);
INSERT INTO reconciliation_fk_full VALUES(NULL,NULL),(1,2);
DO $$
DECLARE denied boolean;
BEGIN
 denied:=false;
 BEGIN INSERT INTO reconciliation_fk_full VALUES(NULL,2);EXCEPTION WHEN foreign_key_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'native MATCH FULL accepted mixed NULL';END IF;
 denied:=false;
 BEGIN INSERT INTO reconciliation_fk_simple VALUES(1,3);EXCEPTION WHEN foreign_key_violation THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'native MATCH SIMPLE accepted complete orphan';END IF;
 RAISE NOTICE 'PASS native PostgreSQL nullable composite FK semantics';
END$$;
