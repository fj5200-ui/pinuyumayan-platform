\getenv role_password PINU_STATUS_ROLE_PASSWORD
BEGIN;
CREATE ROLE status_reader_writer LOGIN PASSWORD :'role_password' NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION;
REVOKE CONNECT ON DATABASE pinu_status FROM PUBLIC;
GRANT CONNECT ON DATABASE pinu_status TO status_reader_writer;
GRANT USAGE ON SCHEMA monitoring TO status_reader_writer;
GRANT SELECT,INSERT ON monitoring.service_observations TO status_reader_writer;
GRANT USAGE,SELECT ON SEQUENCE monitoring.service_observations_observation_id_seq TO status_reader_writer;
COMMIT;
