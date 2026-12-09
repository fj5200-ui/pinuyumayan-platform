#!/usr/bin/env bash
# Parse the complete job before starting it: a later support edit must not alter
# the unread tail of a long-running interoperability session.
main() {
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
d="${PINU_FIXTURE_OUTPUT_DIR:-$(mktemp -d /tmp/pinu-native-identity.XXXXXXXX)}"
mkdir -p "$d"
d="$(realpath "$d")"
[ -d "$root/node_modules" ] || { echo "Install locked dependencies in isolated source first"; exit 1; }
deps="$(realpath "$root/node_modules")"
stage=$(mktemp -d "$d/http.XXXXXXXX")
tag=pinu-native-identity-${stage##*.}
umask 077
mkdir -m700 "$stage/secrets"
for n in owner status identity bff totp; do openssl rand -hex 32 > "$stage/secrets/$n"; done
chown -R 1000:1000 "$stage/secrets"
cleanup(){ rc=$?; trap - EXIT; touch "$stage/interop.complete"; if [ -n "${bridge_pid:-}" ]; then wait "$bridge_pid" || true; fi; for suffix in api db; do c="$tag-$suffix"; if [ "$(docker inspect "$c" --format '{{index .Config.Labels "pinu.fixture"}}' 2>/dev/null || true)" = "$tag" ]; then docker rm -f "$c" >/dev/null 2>&1 || true; fi; done; if [ "$(docker network inspect "$tag-net" --format '{{index .Labels "pinu.fixture"}}' 2>/dev/null || true)" = "$tag" ]; then docker network rm "$tag-net" >/dev/null 2>&1 || true; fi; rm -f "$stage/secrets/"{owner,status,identity,bff,totp}; rmdir "$stage/secrets"; rm -f "$stage/handoff/native-fixture.json"; printf 'fixture_exit=%s\n' "$rc" > "$stage/cleanup.txt"; exit "$rc"; }
trap cleanup EXIT
interop_args=()
bridge_pid=""
if [ "${PINU_NATIVE_IDENTITY_INTEROP:-0}" = 1 ]; then
 mkdir -m700 "$stage/handoff"
 chown 1000:1000 "$stage/handoff"
 interop_args=(--mount "type=bind,src=$stage/handoff,dst=/handoff" -e PINU_NATIVE_IDENTITY_INTEROP=1)
fi
echo "HTTP_STAGE=$stage"
img=sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
pgimg=sha256:9a7a49a83c6f54af32019874c8f7728f180c9f4f3a2d8f6ac3c64bce22d24bcf
docker network create --internal --label pinu.fixture="$tag" "$tag-net" >/dev/null
docker run -d --pull=never --name "$tag-db" --label pinu.fixture="$tag" --network "$tag-net" --network-alias status-db --memory 1g --cpus 1 --pids-limit 256 --tmpfs /var/lib/postgresql/data:rw,size=512m --mount type=bind,src="$stage/secrets",dst=/run/secrets,readonly -e POSTGRES_USER=pinu_owner -e POSTGRES_DB=pinu_status -e POSTGRES_PASSWORD_FILE=/run/secrets/owner --entrypoint sh "$pgimg" -ec 'export POSTGRES_PASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; unset POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres' >/dev/null
for i in $(seq 1 40); do docker exec "$tag-db" pg_isready -h 127.0.0.1 -U pinu_owner -d pinu_status >/dev/null 2>&1 && break; sleep 1; done
docker exec "$tag-db" psql -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS postgis;' > "$stage/migrations.log" 2>&1
for file in "$root/apps/api/migrations/"*.sql; do printf 'MIGRATION %s\n' "$(basename "$file")" >> "$stage/migrations.log"; docker exec -i --user root "$tag-db" sh -c 'export PINU_STATUS_ROLE_PASSWORD="$(cat /run/secrets/status)"; export PINU_IDENTITY_DB_PASSWORD="$(cat /run/secrets/identity)"; exec psql -U pinu_owner -d pinu_status -v ON_ERROR_STOP=1' < "$file" >> "$stage/migrations.log" 2>&1; done
echo "HTTP_MIGRATIONS=$(grep -c '^MIGRATION ' "$stage/migrations.log")"
docker run -d --pull=never --name "$tag-api" --label pinu.fixture="$tag" --network "$tag-net" --network-alias r55-api --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,size=128m --memory 1g --cpus 1 --pids-limit 256 --user 1000:1000 --mount type=bind,src="$root",dst=/work,readonly --mount type=bind,src=$deps,dst=/work/node_modules,readonly --mount type=bind,src="$stage/secrets/status",dst=/run/secrets/status,readonly --mount type=bind,src="$stage/secrets/identity",dst=/run/secrets/identity,readonly --mount type=bind,src="$stage/secrets/bff",dst=/run/secrets/bff,readonly --mount type=bind,src="$stage/secrets/totp",dst=/run/secrets/totp,readonly -e WEB_READINESS_URL=http://unavailable-isolated-web:4280/api/healthz -e DB_HOST=status-db -e DB_PASSWORD_FILE=/run/secrets/status -e IDENTITY_DB_PASSWORD_FILE=/run/secrets/identity -e IDENTITY_BFF_KEY_FILE=/run/secrets/bff -e IDENTITY_TOTP_KEY_FILE=/run/secrets/totp -e IDENTITY_VALIDATION_GENERATION=rebuild-20261206-1820 -e IDENTITY_NATIVE_LOGIN_GENERATION=rebuild-20261206-1820 -e MAIL_PROVIDERS=log -w /work --entrypoint node "$img" apps/api/src/server.ts >/dev/null
ready=0
for i in $(seq 1 20); do
 if [ "$(docker inspect "$tag-api" --format '{{.State.Running}}')" != true ]; then break; fi
 if docker exec "$tag-api" node --input-type=module -e 'fetch("http://127.0.0.1:4281/api/v1/identity/me").then(r=>process.exit(r.status===403?0:1)).catch(()=>process.exit(1))' >/dev/null 2>&1; then ready=1; break; fi
 sleep 1
done
docker inspect "$tag-api" --format 'API_STATE={{.State.Status}} API_EXIT={{.State.ExitCode}}'
docker logs "$tag-api" > "$stage/api-private.log" 2>&1
chmod 600 "$stage/api-private.log"
if [ "$ready" != 1 ]; then
 python3 - "$stage/api-private.log" <<'PYLOG'
import sys,re
s=open(sys.argv[1]).read()
for pattern in [r"ERR_[A-Z_]+",r"EACCES",r"ENOENT",r"ECONNREFUSED",r"SyntaxError",r"TypeError",r"password authentication failed",r"Cannot find package '[a-zA-Z0-9@/_-]+'",r"Cannot find module '[a-zA-Z0-9@/._-]+'"]:
 for m in sorted(set(re.findall(pattern,s))): print("API_DIAGNOSTIC",m)
PYLOG
 exit 1
fi
docker run --rm --pull=never --network "$tag-net" --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,size=128m --memory 512m --cpus 1 --pids-limit 128 --user 1000:1000 --mount type=bind,src=$deps,dst=/work/node_modules,readonly --mount type=bind,src="$stage/secrets",dst=/run/secrets,readonly --mount type=bind,src="$root",dst=/work,readonly  "${interop_args[@]}" --entrypoint node "$img" /work/tests/native-identity-http-fixture.mjs | tee "$stage/http.log" || { rc=$?; docker logs "$tag-api" 2>&1 | grep "^R56_DIAGNOSTIC " | tail -10 || true; exit "$rc"; }
sha256sum "$stage/http.log"

if [ "${PINU_NATIVE_IDENTITY_INTEROP:-0}" = 1 ]; then
 printf '%s\n' "$tag-api" > "$stage/handoff/api-container.txt"
 chmod 600 "$stage/handoff/"*
 container_ip=$(docker inspect "$tag-api" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')
 python3 "$root/tests/native-identity-loopback.py" --target "$container_ip" --port 4285 --stop-file "$stage/interop.complete" --seconds 3600 > "$stage/loopback.log" 2>&1 &
 bridge_pid=$!
 echo "INTEROP_READY=$stage/handoff PORT=127.0.0.1:4285"
 deadline=$((SECONDS+3600))
 while [ "$SECONDS" -lt "$deadline" ] && [ ! -e "$stage/interop.complete" ]; do sleep 5; done
 echo "INTEROP_CLOSED"
 rm -f "$stage/handoff/native-fixture.json"
fi
}
main "$@"; exit $?
