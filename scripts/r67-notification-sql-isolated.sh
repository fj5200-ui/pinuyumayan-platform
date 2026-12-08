#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
d="${PINU_FIXTURE_OUTPUT_DIR:-$(mktemp -d /tmp/pinu-r67-notify.XXXXXXXX)}"
mkdir -p "$d"
d="$(realpath "$d")"
[ -d "$root/node_modules" ] || { echo "Install locked dependencies in isolated source first"; exit 1; }
deps="$(realpath "$root/node_modules")"
stage=$(mktemp -d "$d/http.XXXXXXXX")
tag=pinu-r67-notify-test-${stage##*.}
umask 077
mkdir -m700 "$stage/secrets"
for n in owner status identity bff totp; do openssl rand -hex 32 > "$stage/secrets/$n"; done
chown -R 1000:1000 "$stage/secrets"
cleanup(){ rc=$?; trap - EXIT; for suffix in api db; do c="$tag-$suffix"; if [ "$(docker inspect "$c" --format '{{index .Config.Labels "pinu.fixture"}}' 2>/dev/null || true)" = "$tag" ]; then docker rm -f "$c" >/dev/null 2>&1 || true; fi; done; if [ "$(docker network inspect "$tag-net" --format '{{index .Labels "pinu.fixture"}}' 2>/dev/null || true)" = "$tag" ]; then docker network rm "$tag-net" >/dev/null 2>&1 || true; fi; rm -f "$stage/secrets/"{owner,status,identity,bff,totp}; rmdir "$stage/secrets"; printf 'fixture_exit=%s\n' "$rc" > "$stage/cleanup.txt"; exit "$rc"; }
trap cleanup EXIT
echo "HTTP_STAGE=$stage"
img=sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
pgimg=sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8
docker network create --internal --label pinu.fixture="$tag" "$tag-net" >/dev/null
docker run -d --pull=never --name "$tag-db" --label pinu.fixture="$tag" --network "$tag-net" --network-alias status-db --memory 1g --cpus 1 --pids-limit 256 --tmpfs /var/lib/postgresql/data:rw,size=512m --mount type=bind,src="$stage/secrets",dst=/run/secrets,readonly -e POSTGRES_USER=pinu_owner -e POSTGRES_DB=pinu_status -e POSTGRES_PASSWORD_FILE=/run/secrets/owner --entrypoint sh "$pgimg" -ec 'export POSTGRES_PASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; unset POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres' >/dev/null
for i in $(seq 1 40); do docker exec "$tag-db" pg_isready -h 127.0.0.1 -U pinu_owner -d pinu_status >/dev/null 2>&1 && break; sleep 1; done
docker exec "$tag-db" psql -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS postgis;' > "$stage/migrations.log" 2>&1
for file in "$root/apps/api/migrations/"*.sql; do printf 'MIGRATION %s\n' "$(basename "$file")" >> "$stage/migrations.log"; docker exec -i --user root "$tag-db" sh -c 'export PINU_STATUS_ROLE_PASSWORD="$(cat /run/secrets/status)"; export PINU_IDENTITY_DB_PASSWORD="$(cat /run/secrets/identity)"; exec psql -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1' < "$file" >> "$stage/migrations.log" 2>&1; done
echo "HTTP_MIGRATIONS=$(grep -c '^MIGRATION ' "$stage/migrations.log")"

# The historical inbox suite needs its original eight-event historical fixture.
# These two suites create their own rollback-only accounts/events in a clean database.
for suite in support-notifications-database.sql notifications-realtime-database.sql; do
 echo "SQL_SUITE=$suite"
 docker exec -i "$tag-db" psql -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1 -f - < "$root/tests/$suite" > "$stage/$suite.log" 2>&1 || { tail -20 "$stage/$suite.log"; exit 1; }
 grep 'PASS ' "$stage/$suite.log"
done
