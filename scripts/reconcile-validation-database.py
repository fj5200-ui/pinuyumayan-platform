#!/usr/bin/env python3
"""Reconcile the known partial validation schema on an offline, disposable copy.

The source database is never connected to. A hash-pinned private pg_dump is the
only input. This is not a production migration command or a legacy-data mapper.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time

IMAGE = "sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8"
GENERATION = "rebuild-20261206-1820"
RECONCILE_NUMBERS = tuple(range(19, 42)) + (45,)
SCHEMAS = "(n.nspname IN ('identity','monitoring','home_workflow') OR n.nspname LIKE 'platform_%') AND n.nspname<>'platform_migrations'"
ROLE_SQL = """
CREATE ROLE status_reader_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE pinu_identity_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
"""
DATABASE_ACL_SQL = """
REVOKE CONNECT ON DATABASE pinu_status FROM PUBLIC;
GRANT CONNECT ON DATABASE pinu_status TO status_reader_writer,pinu_identity_runtime;
"""
# These objects are absent in the reviewed R73 snapshot, not guessed from a
# maximum migration number. The full postcondition is canonical schema equality.
MISSING = {
    "functions": [
        "platform_notifications.valid_id(text)",
        "home_workflow.list_home_revisions(uuid,uuid,bigint)",
        "platform_heritage.public_places_in_viewport(double precision,double precision,double precision,double precision)",
        "platform_search.governance_summary(uuid,uuid)",
        "platform_identity_admin.require_admin(uuid,uuid)",
        "identity.complete_registration(uuid,text)",
        "identity.complete_passkey_login(uuid,bigint,bigint,bigint,text,text)",
        "identity.device_actor_valid(uuid,uuid)",
    ],
    "tables": [
        "platform_content.knowledge_feedback", "identity.pending_registrations",
        "identity.mail_deliveries", "identity.recovery_codes", "identity.step_ups",
        "identity.passkey_credentials", "identity.passkey_challenges",
        "identity.device_requests", "platform_geo.tribes", "platform_geo.layers",
        "platform_geo.audit", "platform_heritage.official_badges",
        "platform_heritage.badge_grants",
    ],
}


class Failure(Exception):
    pass


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def stamp() -> str:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat()


def literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def json_write(path: Path, data: object) -> None:
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    path.chmod(0o600)


class Runner:
    def __init__(self, repo: Path, stage: Path, backup: Path, expected: str):
        self.repo, self.stage, self.backup, self.expected = repo, stage, backup, expected
        self.tag = "pinu-schema-copy-" + secrets.token_hex(6)
        self.containers: list[str] = []
        self.phase = "initialize"
        self.secrets = stage / "secrets"
        self.secrets.mkdir(mode=0o700)
        for name in ("owner", "status", "identity"):
            p = self.secrets / name
            p.write_text(secrets.token_hex(32) + "\n")
            p.chmod(0o600)

    def run(self, args: list[str], *, data: bytes | None = None, log: str | None = None,
            timeout: int = 90) -> bytes:
        result = subprocess.run(args, input=data, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, timeout=timeout)
        if log:
            p = self.stage / log
            p.write_bytes(result.stdout + result.stderr)
            p.chmod(0o600)
        if result.returncode:
            # PostgreSQL errors can contain private row values. They stay in the
            # 0700 stage, never in stdout, a public receipt or an exception text.
            if not log:
                private_log = self.stage / "failed-command.private.log"
                private_log.write_bytes(result.stdout + result.stderr)
                private_log.chmod(0o600)
            raise Failure(f"{self.phase}: command exited {result.returncode}; private log retained")
        return result.stdout

    def sql(self, container: str, sql: str, log: str | None = None) -> str:
        return self.run(["docker", "exec", "-i", container, "psql", "-X", "-qAt",
                         "-U", "pinu_owner", "-d", "pinu_status", "-v", "ON_ERROR_STOP=1"],
                        data=sql.encode(), log=log).decode().strip()

    def json_sql(self, container: str, sql: str) -> object:
        return json.loads(self.sql(container, sql))

    def start(self, suffix: str) -> str:
        name = self.tag + "-" + suffix
        self.run(["docker", "run", "-d", "--pull=never", "--name", name,
                  "--label", "pinu.fixture=" + self.tag, "--network", "none",
                  "--memory", "1536m", "--cpus", "1", "--pids-limit", "256",
                  "--tmpfs", "/var/lib/postgresql/data:rw,size=1024m",
                  "--mount", f"type=bind,src={self.secrets},dst=/run/secrets,readonly",
                  "--mount", f"type=bind,src={self.backup},dst=/input.dump,readonly",
                  "-e", "POSTGRES_USER=pinu_owner", "-e", "POSTGRES_DB=reconcile_bootstrap",
                  "-e", "POSTGRES_INITDB_ARGS=--auth-local=trust --auth-host=scram-sha-256",
                  "-e", "POSTGRES_PASSWORD_FILE=/run/secrets/owner", "--entrypoint", "sh",
                  IMAGE, "-ec", 'export POSTGRES_PASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; unset POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres'],
                 log=suffix + "-start.log")
        self.containers.append(name)
        for _ in range(60):
            result = subprocess.run(["docker", "exec", name, "pg_isready", "-h", "127.0.0.1",
                                     "-U", "pinu_owner", "-d", "reconcile_bootstrap"],
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if result.returncode == 0:
                break
            time.sleep(1)
        else:
            raise Failure("database final TCP readiness timed out")
        self.run(["docker", "exec", name, "psql", "-X", "-U", "pinu_owner", "-d", "postgres",
                  "-v", "ON_ERROR_STOP=1", "-c", "CREATE DATABASE pinu_status TEMPLATE template0"],
                 log=suffix + "-create.log")
        return name

    def migration(self, container: str, file: Path, prefix: str) -> None:
        self.phase = prefix + ":" + file.name
        self.run(["docker", "exec", "-i", "--user", "root", container, "sh", "-ec",
                  'export PINU_STATUS_ROLE_PASSWORD="$(cat /run/secrets/status)"; '
                  'export PINU_IDENTITY_DB_PASSWORD="$(cat /run/secrets/identity)"; '
                  'exec psql -X -q -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1'],
                 data=file.read_bytes(), log=prefix + "-" + file.name + ".log")

    def catalog(self, container: str) -> dict:
        rows: dict[str, object] = {}
        selects = {
            "schemas": f"SELECT n.nspname name,pg_get_userbyid(n.nspowner) owner FROM pg_namespace n WHERE {SCHEMAS} ORDER BY 1",
            "relations": f"SELECT n.nspname schema,c.relname name,c.relkind kind,pg_get_userbyid(c.relowner) owner,c.relrowsecurity rls,c.relforcerowsecurity force_rls,c.reloptions options,CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid,true) END view FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} AND c.relkind IN ('r','p','v','m','S') ORDER BY 1,2",
            "columns": f"SELECT n.nspname schema,c.relname table_name,a.attname name,a.attnum position,format_type(a.atttypid,a.atttypmod) type,a.attnotnull not_null,a.attidentity identity_kind,a.attgenerated generated,pg_get_expr(d.adbin,d.adrelid) default_expression FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE {SCHEMAS} AND c.relkind IN ('r','p','v','m') AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1,2,4",
            "constraints": f"SELECT n.nspname schema,c.relname table_name,k.conname name,k.contype kind,pg_get_constraintdef(k.oid) definition,k.convalidated validated,k.condeferrable is_deferrable,k.condeferred is_deferred FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} ORDER BY 1,2,3",
            "indexes": f"SELECT n.nspname schema,c.relname table_name,i.relname name,pg_get_indexdef(x.indexrelid) definition,x.indisvalid valid,x.indisready ready FROM pg_index x JOIN pg_class c ON c.oid=x.indrelid JOIN pg_class i ON i.oid=x.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} ORDER BY 1,2,3",
            "functions": f"SELECT n.nspname schema,p.proname name,pg_get_function_identity_arguments(p.oid) args,pg_get_function_arguments(p.oid) full_args,pg_get_function_result(p.oid) result,p.prosrc source,pg_get_userbyid(p.proowner) owner,p.prosecdef security_definer,p.proconfig config,p.provolatile volatility,p.proisstrict strict,p.proleakproof leakproof,p.proparallel parallel,l.lanname language FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang WHERE {SCHEMAS} ORDER BY 1,2,3",
            "triggers": f"SELECT n.nspname schema,c.relname table_name,t.tgname name,pg_get_triggerdef(t.oid,true) definition,t.tgenabled enabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} AND NOT t.tgisinternal ORDER BY 1,2,3",
            "sequences": f"SELECT n.nspname schema,c.relname name,format_type(s.seqtypid,NULL) type,s.seqstart start,s.seqincrement increment,s.seqmax maximum,s.seqmin minimum,s.seqcache cache,s.seqcycle cycle FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} ORDER BY 1,2",
            "policies": f"SELECT n.nspname schema,c.relname table_name,p.polname name,p.polpermissive permissive,p.polcmd command,ARRAY(SELECT CASE WHEN x=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x) END FROM unnest(p.polroles) x ORDER BY 1) roles,pg_get_expr(p.polqual,p.polrelid) using_expression,pg_get_expr(p.polwithcheck,p.polrelid) check_expression FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} ORDER BY 1,2,3",
            "customTypes": f"SELECT n.nspname schema,t.typname name,t.typtype kind,pg_get_userbyid(t.typowner) owner,format_type(t.typbasetype,t.typtypmod) base_type,t.typnotnull not_null,t.typdefault default_expression,ARRAY(SELECT e.enumlabel FROM pg_enum e WHERE e.enumtypid=t.oid ORDER BY e.enumsortorder) enum_labels,ARRAY(SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.contypid=t.oid ORDER BY c.conname) domain_constraints FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE {SCHEMAS} AND t.typtype IN ('d','e','r','m') ORDER BY 1,2",
            "roles": "SELECT rolname name,rolsuper superuser,rolinherit inherit,rolcreaterole create_role,rolcreatedb create_db,rolcanlogin login,rolreplication replication,rolbypassrls bypass_rls FROM pg_roles WHERE rolname IN ('status_reader_writer','pinu_identity_runtime') ORDER BY 1",
        }
        for kind, query in selects.items():
            rows[kind] = self.json_sql(container, "SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (" + query + ") x;")
        acl_sql = f"""
WITH objects AS (
 SELECT 'schema' kind,n.nspname::text name,coalesce(n.nspacl,acldefault('n',n.nspowner)) acl FROM pg_namespace n WHERE {SCHEMAS}
 UNION ALL SELECT 'relation',n.nspname||'.'||c.relname,coalesce(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 'S'::"char" ELSE 'r'::"char" END,c.relowner)) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} AND c.relkind IN ('r','p','v','m','S')
 UNION ALL SELECT 'function',n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',coalesce(p.proacl,acldefault('f',p.proowner)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE {SCHEMAS}
 UNION ALL SELECT 'column',n.nspname||'.'||c.relname||'.'||a.attname,coalesce(a.attacl,'{{}}'::aclitem[]) FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE {SCHEMAS} AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'database','pinu_status',coalesce(datacl,acldefault('d',datdba)) FROM pg_database WHERE datname='pinu_status'
), flattened AS (
 SELECT kind,name,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END grantee,pg_get_userbyid(a.grantor) grantor,a.privilege_type privilege,a.is_grantable grantable FROM objects CROSS JOIN LATERAL aclexplode(CASE WHEN cardinality(acl)>0 THEN acl ELSE NULL::aclitem[] END) a
) SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (SELECT * FROM flattened ORDER BY kind,name,grantee,grantor,privilege,grantable) x;
"""
        rows["acl"] = self.json_sql(container, acl_sql)
        rows["defaultAcl"] = self.json_sql(container, """
SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
 SELECT pg_get_userbyid(d.defaclrole) owner,coalesce(n.nspname,'GLOBAL') schema,d.defaclobjtype object_type,
 CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END grantee,
 pg_get_userbyid(a.grantor) grantor,a.privilege_type privilege,a.is_grantable grantable
 FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace CROSS JOIN LATERAL aclexplode(CASE WHEN cardinality(d.defaclacl)>0 THEN d.defaclacl ELSE NULL::aclitem[] END) a
 WHERE pg_get_userbyid(d.defaclrole) IN ('pinu_owner','status_reader_writer','pinu_identity_runtime')
 ORDER BY 1,2,3,4,5,6,7
) x;
""")
        rows["roleMemberships"] = self.json_sql(container, """
SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
 SELECT pg_get_userbyid(roleid) granted_role,pg_get_userbyid(member) member,pg_get_userbyid(grantor) grantor,
 admin_option,inherit_option,set_option FROM pg_auth_members
 WHERE pg_get_userbyid(member) IN ('pinu_owner','status_reader_writer','pinu_identity_runtime')
 ORDER BY 1,2,3
) x;
""")
        return rows

    def provision_runtime_passwords(self, container: str) -> None:
        # Passwords remain inside the fixture secret files and psql variables;
        # they are not command arguments, source files, Git artifacts or output.
        sql = "\\getenv status_password PINU_STATUS_ROLE_PASSWORD\n\\getenv identity_password PINU_IDENTITY_DB_PASSWORD\nALTER ROLE status_reader_writer PASSWORD :'status_password';\nALTER ROLE pinu_identity_runtime PASSWORD :'identity_password';\n"
        self.run(["docker", "exec", "-i", "--user", "root", container, "sh", "-ec",
                  'export PINU_STATUS_ROLE_PASSWORD="$(cat /run/secrets/status)"; '
                  'export PINU_IDENTITY_DB_PASSWORD="$(cat /run/secrets/identity)"; '
                  'exec psql -X -q -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1'],
                 data=sql.encode(), log="copy-runtime-passwords.private.log")

    def runtime_probe(self, container: str) -> list[dict]:
        result = []
        # Resolve catalog OIDs as owner: denied schema USAGE must not turn an
        # ACL inspection into name-resolution failure under the runtime role.
        objects = self.json_sql(container, "SELECT jsonb_build_object('messages','platform_communication.messages'::regclass::oid::bigint,'read','platform_communication.read(uuid,uuid,jsonb)'::regprocedure::oid::bigint,'ledger','platform_migrations.verified_history'::regclass::oid::bigint);")
        if not all(type(v) is int and v > 0 for v in objects.values()):
            raise Failure("runtime probe object lookup failed")
        for role, secret in [("status_reader_writer", "status"), ("pinu_identity_runtime", "identity")]:
            query = f"BEGIN READ ONLY; SELECT jsonb_build_object('currentUser',current_user,'database',current_database(),'superuser',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user),'privateMessagesSelect',has_table_privilege(current_user,{objects['messages']},'SELECT'),'privateMessagesInsert',has_table_privilege(current_user,{objects['messages']},'INSERT'),'communicationExecute',has_function_privilege(current_user,{objects['read']},'EXECUTE'),'ledgerRead',has_table_privilege(current_user,{objects['ledger']},'SELECT')); ROLLBACK;"
            command = 'export PGPASSWORD="$(cat /run/secrets/' + secret + ')"; exec psql -X -qAt -h 127.0.0.1 -U ' + role + ' -d pinu_status -v ON_ERROR_STOP=1'
            raw = self.run(["docker", "exec", "-i", "--user", "root", container, "sh", "-ec", command], data=query.encode(), log="runtime-tcp-" + role + ".log")
            value = json.loads(raw.decode())
            expected = {"currentUser": role, "database": "pinu_status", "superuser": False, "privateMessagesSelect": False, "privateMessagesInsert": False, "communicationExecute": role == "pinu_identity_runtime", "ledgerRead": False}
            if value != expected:
                raise Failure("actual runtime TCP role boundary mismatch: " + role)
            denied = subprocess.run(["docker", "exec", "-i", "--user", "root", container, "sh", "-ec",
                                     "export PGPASSWORD=deliberately-incorrect-reconciliation-password; exec psql -X -qAt -h 127.0.0.1 -U " + role + " -d pinu_status -v ON_ERROR_STOP=1"],
                                    input=b"SELECT current_user;", stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
            (self.stage / ("runtime-invalid-password-" + role + ".private.log")).write_bytes(denied.stdout + denied.stderr)
            if denied.returncode == 0 or b"password authentication failed" not in denied.stderr:
                raise Failure("runtime TCP did not enforce password authentication: " + role)
            private_query = subprocess.run(["docker", "exec", "-i", "--user", "root", container, "sh", "-ec", command],
                                           input=b"BEGIN READ ONLY; SELECT * FROM platform_communication.messages LIMIT 1; ROLLBACK;", stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15)
            (self.stage / ("runtime-private-read-" + role + ".private.log")).write_bytes(private_query.stdout + private_query.stderr)
            if private_query.returncode == 0 or b"permission denied" not in private_query.stderr:
                raise Failure("runtime direct private-table read was not denied: " + role)
            result.append({"role": role, "tcpAuthentication": "passed", "incorrectPasswordRejected": True, "directPrivateReadRejected": True, "boundaries": value})
        return result

    def correct_reviewed_legacy_drift(self, container: str) -> list[dict]:
        corrections = []
        signature = "platform_identity_admin.revoke_role(uuid,uuid,uuid,uuid,text)"
        body_hash = self.sql(container, "SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure(" + literal(signature) + ");")
        if body_hash:
            if body_hash != "1d0b5a522d2b0706f6e23d700d2357e1da8ee0f4b0659b0fe700c14454383a54":
                raise Failure("unreviewed legacy revoke_role overload")
            # MAIN identity-admin.ts casts grantId to bigint. 032 already revoked
            # this old UUID overload's runtime/PUBLIC grants. RESTRICT refuses
            # removal if any catalog-tracked dependent object remains.
            self.sql(container, "DROP FUNCTION " + signature + " RESTRICT;", "remove-reviewed-uuid-overload.log")
            corrections.append({"object": signature, "action": "drop-restrict", "priorBodySha256": body_hash, "reason": "obsolete UUID grant signature; current API and 028/032 use bigint"})
        original = "CHECK (((length(btrim(alias)) >= 1) AND (length(btrim(alias)) <= 160) AND (alias !~ '[[:cntrl:]]'::text)))"
        canonical = "CHECK ((((length(btrim(alias)) >= 1) AND (length(btrim(alias)) <= 160)) AND (alias !~ '[[:cntrl:]]'::text)))"
        actual = self.sql(container, "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='platform_search.reviewed_aliases'::regclass AND conname='reviewed_aliases_alias_check';")
        if actual not in (original, canonical):
            raise Failure("unreviewed alias constraint definition")
        if actual == original:
            self.sql(container, """BEGIN;
ALTER TABLE platform_search.reviewed_aliases DROP CONSTRAINT reviewed_aliases_alias_check;
ALTER TABLE platform_search.reviewed_aliases ADD CONSTRAINT reviewed_aliases_alias_check CHECK(length(btrim(alias)) BETWEEN 1 AND 160 AND alias!~'[[:cntrl:]]');
COMMIT;""", "restore-original-between-constraint.log")
            corrections.append({"object": "platform_search.reviewed_aliases.reviewed_aliases_alias_check", "action": "recreate-validated-original-010-definition", "reason": "pg_dump/reparse flattens the equivalent BETWEEN-expanded AND parse tree"})
        return corrections

    def sequence_values(self, container: str, names: list[dict] | None = None) -> list[dict]:
        if names is None:
            names = self.json_sql(container, "SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (SELECT n.nspname schema,c.relname name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='S' AND " + SCHEMAS + " ORDER BY 1,2) x;")
        return [{"schema": x["schema"], "name": x["name"], **self.json_sql(container,
                 "SELECT jsonb_build_object('lastValue',last_value,'isCalled',is_called) FROM " + identifier(x["schema"]) + "." + identifier(x["name"]) + ";")} for x in names]

    def original_columns(self, container: str) -> list[dict]:
        return self.json_sql(container, """
SELECT jsonb_agg(to_jsonb(x)) FROM (
 SELECT n.nspname schema,c.relname name,jsonb_agg(a.attname ORDER BY a.attnum) columns
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
 WHERE c.relkind IN ('r','p') AND n.nspname !~ '^pg_' AND n.nspname NOT IN ('information_schema','topology','platform_migrations') AND a.attnum>0 AND NOT a.attisdropped
 GROUP BY n.nspname,c.relname ORDER BY 1,2
) x;
""")

    def data_fingerprint(self, container: str, tables: list[dict]) -> list[dict]:
        result = []
        for t in tables:
            cols = ",".join(identifier(c) for c in t["columns"])
            table = identifier(t["schema"]) + "." + identifier(t["name"])
            sql = "SELECT jsonb_build_object('count',count(*),'sha256',encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex')) FROM (SELECT encode(sha256(convert_to(row_to_json(t)::text,'UTF8')),'hex') h FROM (SELECT " + cols + " FROM " + table + ") t) hashes;"
            result.append({"table": t["schema"] + "." + t["name"], **self.json_sql(container, sql)})
        return result

    def preconditions(self, container: str) -> None:
        for kind, names in MISSING.items():
            fn = "to_regprocedure" if kind == "functions" else "to_regclass"
            for name in names:
                if self.sql(container, "SELECT " + fn + "(" + literal(name) + ") IS NULL;") != "t":
                    raise Failure("reviewed partial-schema precondition differs: " + kind + ":" + name)
        if self.sql(container, "SELECT to_regnamespace('platform_migrations') IS NULL;") != "t":
            raise Failure("existing migration history requires a separate reviewed upgrade plan")

    def foreign_key_regression(self, container: str) -> list[dict]:
        validator = (self.repo / "tests/data-consistency.sql").read_text()
        outcomes = []
        cases = [("valid", 0, None), ("orphans", 3, b" : 2 rows"), ("full-null", 3, b" : 1 rows")]
        for name, expected_code, expected_error in cases:
            self.phase = "foreign-key-regression:" + name
            fixture = (self.repo / ("tests/data-consistency-fk-" + name + ".sql")).read_text()
            result = subprocess.run(["docker", "exec", "-i", container, "psql", "-X", "-qAt", "-U", "pinu_owner", "-d", "pinu_status", "-v", "ON_ERROR_STOP=1"],
                                    input=(fixture + "\n" + validator).encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
            log = self.stage / ("fk-regression-" + name + ".log")
            log.write_bytes(result.stdout + result.stderr)
            if result.returncode != expected_code or (expected_error is not None and (b"fk orphans reconciliation_fk_" not in result.stderr or expected_error not in result.stderr)):
                raise Failure("foreign-key regression did not produce the expected actual database result: " + name)
            outcomes.append({"case": name, "expectedExitCode": expected_code, "actualExitCode": result.returncode, "passed": True, "logSha256": digest(log.read_bytes())})
        return outcomes

    def cleanup(self) -> None:
        problems = []
        for name in reversed(self.containers):
            r = subprocess.run(["docker", "inspect", name, "--format", '{{index .Config.Labels "pinu.fixture"}}'],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            if r.returncode == 0 and r.stdout.strip() == self.tag:
                removed = subprocess.run(["docker", "rm", "-f", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                if removed.returncode:
                    problems.append(name)
            elif r.returncode == 0:
                problems.append(name + ":label-mismatch")
        for name in ("owner", "status", "identity"):
            (self.secrets / name).unlink(missing_ok=True)
        self.secrets.rmdir()
        json_write(self.stage / "cleanup.json", {"at": stamp(), "ownedContainersRemoved": not problems, "problems": problems, "secretsRemoved": True})
        if problems:
            raise Failure("owned container cleanup incomplete")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--backup", type=Path, required=True)
    ap.add_argument("--backup-sha256", required=True)
    ap.add_argument("--output-parent", type=Path, required=True)
    ap.add_argument("--through", choices=["045"], required=True,
                    help="explicit reviewed target; later migrations are recorded as excluded, never claimed applied")
    args = ap.parse_args()
    os.umask(0o077)
    repo = Path(__file__).resolve().parents[1]
    backup = args.backup.resolve(strict=True)
    if args.backup.is_symlink() or not backup.is_file() or not str(backup).startswith(("/srv/pinuyumayan/backups/", "/srv/pinuyumayan-validation/")):
        raise Failure("backup must be an existing nonsymlink private server dump")
    if not re.fullmatch(r"[a-f0-9]{64}", args.backup_sha256) or digest(backup.read_bytes()) != args.backup_sha256:
        raise Failure("backup hash mismatch")
    if backup.stat().st_mode & 0o007:
        raise Failure("backup is world accessible")
    if not args.output_parent.is_dir():
        raise Failure("output parent must already exist")
    stage = Path(tempfile.mkdtemp(prefix="reconcile.", dir=args.output_parent))
    print("RECONCILIATION_STAGE=" + str(stage), flush=True)
    source = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    dirty = subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain"], text=True).strip()
    if dirty:
        raise Failure("commit the exact reconciliation source before executing")
    all_files = sorted((repo / "apps/api/migrations").glob("*.sql"))
    files = [p for p in all_files if int(p.name[:3]) <= int(args.through)]
    excluded = [{"file": p.name, "sha256": digest(p.read_bytes())} for p in all_files if p not in files]
    if [int(p.name[:3]) for p in files] != list(range(1, 42)) + [45]:
        raise Failure("migration set changed; review the plan before running")
    migrations = [{"file": p.name, "sha256": digest(p.read_bytes()), "operation": "execute" if int(p.name[:3]) in RECONCILE_NUMBERS else "verify-current-equivalence"} for p in files]
    runner_sha = digest(Path(__file__).read_bytes())
    plan = {"sourceCommit": source, "generation": GENERATION, "backupSha256": args.backup_sha256, "image": IMAGE,
            "sourceDatabaseConnected": False, "expectedMissingObjects": MISSING, "migrations": migrations,
            "targetSchemaThrough": args.through, "excludedLaterMigrations": excluded}
    json_write(stage / "plan.json", plan)
    runner = Runner(repo, stage, backup, args.backup_sha256)
    started = stamp()
    try:
        runner.phase = "reference-start"
        reference = runner.start("reference")
        runner.sql(reference, "CREATE EXTENSION IF NOT EXISTS postgis;", "reference-extension.log")
        for file in files:
            runner.migration(reference, file, "reference")
        runner.phase = "copy-start"
        clone = runner.start("copy")
        runner.sql(clone, ROLE_SQL, "copy-roles.log")
        runner.provision_runtime_passwords(clone)
        runner.phase = "owner-acl-restore"
        runner.run(["docker", "exec", clone, "pg_restore", "-U", "pinu_owner", "-d", "pinu_status", "--exit-on-error", "/input.dump"], log="copy-restore.log")
        # pg_dump without --create does not restore database-level CONNECT ACL.
        runner.sql(clone, DATABASE_ACL_SQL, "copy-database-acl.log")
        runner.phase = "preconditions"
        runner.preconditions(clone)
        columns = runner.original_columns(clone)
        before = runner.data_fingerprint(clone, columns)
        sequences_before = runner.sequence_values(clone)
        json_write(stage / "original-columns.json", columns)
        json_write(stage / "data-before.json", before)
        json_write(stage / "sequences-before.json", sequences_before)
        for file in files:
            if int(file.name[:3]) in RECONCILE_NUMBERS:
                runner.migration(clone, file, "reconcile")
        runner.phase = "reviewed-legacy-drift"
        known_corrections = runner.correct_reviewed_legacy_drift(clone)
        json_write(stage / "reviewed-legacy-corrections.json", known_corrections)
        runner.phase = "canonical-schema-comparison"
        canonical = runner.catalog(reference)
        actual = runner.catalog(clone)
        json_write(stage / "canonical-catalog.json", canonical)
        json_write(stage / "reconciled-catalog.json", actual)
        differences = {k: {"canonical": canonical[k], "actual": actual[k]} for k in canonical if canonical[k] != actual[k]}
        json_write(stage / "catalog-differences.json", differences)
        if differences:
            raise Failure("canonical schema mismatch in: " + ",".join(differences))
        after = runner.data_fingerprint(clone, columns)
        json_write(stage / "data-after.json", after)
        if before != after:
            raise Failure("original table values changed during reconciliation")
        sequences_after = runner.sequence_values(clone, sequences_before)
        json_write(stage / "sequences-after.json", sequences_after)
        if sequences_before != sequences_after:
            raise Failure("original sequence values changed during reconciliation")
        schema_hash = digest(json.dumps(canonical, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode())
        runner.phase = "verified-history"
        ledger = """BEGIN;
CREATE SCHEMA platform_migrations;
REVOKE ALL ON SCHEMA platform_migrations FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
CREATE TABLE platform_migrations.verified_history(
 migration text PRIMARY KEY,sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 provenance text NOT NULL CHECK(provenance IN ('executed-in-reconciliation','verified-current-equivalence')),
 source_commit text NOT NULL CHECK(source_commit ~ '^[a-f0-9]{40}$'),
 backup_sha256 text NOT NULL CHECK(backup_sha256 ~ '^[a-f0-9]{64}$'),
 canonical_schema_sha256 text NOT NULL CHECK(canonical_schema_sha256 ~ '^[a-f0-9]{64}$'),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON platform_migrations.verified_history FROM PUBLIC,status_reader_writer,pinu_identity_runtime;
"""
        for m in migrations:
            provenance = "executed-in-reconciliation" if m["operation"] == "execute" else "verified-current-equivalence"
            ledger += "INSERT INTO platform_migrations.verified_history(migration,sha256,provenance,source_commit,backup_sha256,canonical_schema_sha256) VALUES(" + ",".join(map(literal, [m["file"], m["sha256"], provenance, source, args.backup_sha256, schema_hash])) + ");\n"
        runner.sql(clone, ledger + "COMMIT;", "verified-history.log")
        runner.phase = "actual-runtime-tcp-boundaries"
        runtime_probes = runner.runtime_probe(clone)
        runner.phase = "candidate-snapshot"
        # Freeze before test transactions, since sequence increments do not roll back.
        candidate = runner.run(["docker", "exec", clone, "pg_dump", "-U", "pinu_owner", "-d", "pinu_status", "--format=custom"], timeout=120)
        candidate_path = stage / "reconciled.private.dump"
        candidate_path.write_bytes(candidate)
        candidate_path.chmod(0o600)
        test_names = ["data-consistency.sql", "r60-passkey-login-runtime-database.sql", "r61-passkey-registration-database.sql",
                      "identity-device-revoke-database.sql", "r57-transaction-authorization-database.sql", "support-notifications-database.sql", "communication-database.sql"]
        test_results = []
        for name in test_names:
            runner.phase = "functional:" + name
            log = "test-" + name + ".log"
            runner.sql(clone, (repo / "tests" / name).read_text(), log)
            raw = (stage / log).read_bytes()
            test_results.append({"file": name, "exitCode": 0, "passNotices": raw.count(b"PASS "), "logSha256": digest(raw)})
        fk_regressions = runner.foreign_key_regression(clone)
        runner.phase = "final-data-preservation"
        final = runner.data_fingerprint(clone, columns)
        json_write(stage / "data-after-tests.json", final)
        if final != before:
            raise Failure("test transactions changed original table values")
        if digest(backup.read_bytes()) != args.backup_sha256:
            raise Failure("input backup changed")
        if subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip() != source or subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain"], text=True).strip():
            raise Failure("source checkout changed during validation")
        if digest(Path(__file__).read_bytes()) != runner_sha or any(digest((repo / "apps/api/migrations" / m["file"]).read_bytes()) != m["sha256"] for m in migrations):
            raise Failure("runner or migration bytes changed during validation")
        receipt = {"schema": 1, "generation": GENERATION, "sourceCommit": source, "startedAt": started, "finishedAt": stamp(),
                   "sourceDatabaseConnected": False, "backupSha256": args.backup_sha256,
                   "referenceMigrations": len(files), "reconciliationMigrations": len(RECONCILE_NUMBERS),
                   "canonicalSchemaMatches": True, "canonicalSchemaSha256": schema_hash,
                   "catalogCounts": {k: len(v) for k, v in canonical.items()},
                   "originalTablesPreserved": len(before), "originalRowsPreserved": sum(t["count"] for t in before),
                   "originalColumnValuesPreserved": True, "functionalTests": test_results,
                   "originalSequenceValuesPreserved": len(sequences_before),
                   "runtimeTcpAuthenticationAndBoundaries": runtime_probes,
                   "sourceAndMigrationHashesUnchanged": True,
                   "reviewedLegacyCorrections": known_corrections,
                   "targetSchemaThrough": args.through, "excludedLaterMigrations": excluded,
                   "foreignKeyRegressionTests": fk_regressions,
                   "candidatePrivateDump": {"path": str(candidate_path), "sha256": digest(candidate), "bytes": len(candidate), "containsValidationData": True, "productionDataMappingVerified": False},
                   "ledger": {"entries": len(files), "historicalApplicationClaimed": False},
                   "productionDatabaseModified": False, "publicRoutingModified": False, "completedWorkItems": []}
        json_write(stage / "verification.json", receipt)
        print("RECONCILIATION_PASS " + json.dumps({"sourceCommit": source, "referenceMigrations": len(files), "reconciliationMigrations": len(RECONCILE_NUMBERS), "originalTablesPreserved": len(before), "functionalSqlFiles": len(test_results)}, ensure_ascii=False), flush=True)
        return 0
    except (Failure, subprocess.TimeoutExpired, subprocess.CalledProcessError) as exc:
        json_write(stage / "failure.json", {"at": stamp(), "phase": runner.phase, "type": type(exc).__name__, "reason": str(exc) if isinstance(exc, Failure) else "command failed or timed out; inspect private stage", "sourceDatabaseConnected": False})
        print("RECONCILIATION_FAILED phase=" + runner.phase + "; inspect private stage logs", file=sys.stderr)
        return 1
    finally:
        runner.cleanup()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Failure as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(2)
