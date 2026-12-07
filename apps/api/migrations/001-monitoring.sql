BEGIN;
CREATE SCHEMA monitoring;
CREATE TABLE monitoring.service_observations (
 observation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 service_id text NOT NULL CHECK (service_id IN ('web','identity','content-search','gis','media','language','social-message','notification','object-storage','android-api')),
 state text NOT NULL CHECK(state IN ('operational','degraded','partial','outage','maintenance','unknown')),
 detail text NOT NULL CHECK(detail IN ('readiness_passed','readiness_failed','invalid_evidence')),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((state='operational' AND detail='readiness_passed') OR (state='outage' AND detail='readiness_failed') OR (state='unknown' AND detail='invalid_evidence'))
);
CREATE INDEX service_observations_latest ON monitoring.service_observations(service_id,checked_at DESC,observation_id DESC);
REVOKE ALL ON SCHEMA monitoring FROM PUBLIC;
COMMIT;
