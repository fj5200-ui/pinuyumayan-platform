-- A mixed NULL violates MATCH FULL even though MATCH SIMPLE would exempt it.
CREATE TEMP TABLE reconciliation_fk_parent(a integer,b integer,PRIMARY KEY(a,b));
INSERT INTO reconciliation_fk_parent VALUES(1,2);
CREATE TEMP TABLE reconciliation_fk_full_null(a integer,b integer);
INSERT INTO reconciliation_fk_full_null VALUES(NULL,2);
ALTER TABLE reconciliation_fk_full_null ADD CONSTRAINT deliberate_mixed_null FOREIGN KEY(a,b) REFERENCES reconciliation_fk_parent MATCH FULL NOT VALID;
