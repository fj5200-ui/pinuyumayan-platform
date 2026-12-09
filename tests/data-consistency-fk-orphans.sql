-- A NOT VALID FK represents an imported, not-yet-validated temporary fixture.
CREATE TEMP TABLE reconciliation_fk_parent(a integer,b integer,PRIMARY KEY(a,b));
INSERT INTO reconciliation_fk_parent VALUES(1,2);
CREATE TEMP TABLE reconciliation_fk_orphans(a integer,b integer);
INSERT INTO reconciliation_fk_orphans VALUES(1,3),(1,3);
ALTER TABLE reconciliation_fk_orphans ADD CONSTRAINT deliberate_orphans FOREIGN KEY(a,b) REFERENCES reconciliation_fk_parent MATCH SIMPLE NOT VALID;
