#!/usr/bin/env bash
# eng-30-05: restore a fixed, verified local backup into a disposable offline database.
# This checks table data and integrity, NOT production ownership, ACLs, or deployment readiness.
set -euo pipefail
umask 077
if [ "$#" -ne 4 ]; then
  echo "usage: $0 BACKUP_PATH BACKUP_SHA256 EXPECTED_COUNTS_TSV EXPECTED_SHA256" >&2; exit 2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
backup="$(realpath -e -- "$1")"
expected="$(realpath -e -- "$3")"
[[ "$backup" == /srv/pinuyumayan/backups/*.dump && -f "$backup" && ! -L "$1" ]] || { echo "refused backup path"; exit 2; }
[[ -f "$expected" && ! -L "$3" && "$2" =~ ^[a-f0-9]{64}$ && "$4" =~ ^[a-f0-9]{64}$ ]] || exit 2
[[ "$(sha256sum "$backup" | cut -d' ' -f1)" == "$2" && "$(sha256sum "$expected" | cut -d' ' -f1)" == "$4" ]] || { echo "input hash mismatch"; exit 2; }
out="$(mktemp -d "${PINU_RESTORE_OUTPUT_PARENT:-/tmp}/pinu-restore.XXXXXXXX")"
tag="pinu-r63-restore-${out##*.}"
echo "RESTORE_STAGE=$out"
image=sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8
mkdir -m700 "$out/secrets"
openssl rand -hex 32 > "$out/secrets/owner"
chmod 600 "$out/secrets/owner"
cleanup(){
  rc=$?; trap - EXIT
  if [[ "$(docker inspect "$tag" --format '{{index .Config.Labels "pinu.fixture"}}' 2>/dev/null || true)" == "$tag" ]]; then
    docker rm -f "$tag" >/dev/null || rc=1
  fi
  rm -f "$out/secrets/owner"
  rmdir "$out/secrets"
  printf 'fixture_exit=%s\n' "$rc" > "$out/cleanup.txt"
  exit "$rc"
}
trap cleanup EXIT
docker run -d --pull=never --name "$tag" --label pinu.fixture="$tag" --network none --memory 1g --cpus 1 --pids-limit 256 --tmpfs /var/lib/postgresql/data:rw,size=512m --mount type=bind,src="$backup",dst=/backup.dump,readonly --mount type=bind,src="$out/secrets",dst=/run/secrets,readonly -e POSTGRES_USER=pinu_owner -e POSTGRES_DB=pinu_status -e POSTGRES_PASSWORD_FILE=/run/secrets/owner --entrypoint sh "$image" -ec 'export POSTGRES_PASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"; unset POSTGRES_PASSWORD_FILE; exec docker-entrypoint.sh postgres' >/dev/null
ready=0
for i in $(seq 1 40); do
  if docker exec "$tag" pg_isready -h 127.0.0.1 -U pinu_owner -d pinu_status >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]]
docker exec "$tag" psql -U pinu_owner -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE pinu_restore TEMPLATE template0" > "$out/create.log" 2>&1
docker exec "$tag" pg_restore -U pinu_owner -d pinu_restore --no-owner --no-acl --exit-on-error /backup.dump > "$out/restore.log" 2>&1
# Derive queries only from validated identifiers in the separately hash-pinned expected counts file.
python3 - "$expected" "$out/counts.sql" <<'PY'
import pathlib,re,sys
rows=pathlib.Path(sys.argv[1]).read_text().splitlines()
seen=set()
with open(sys.argv[2],'w') as f:
 for row in rows:
  name,count=row.split('\t')
  assert re.fullmatch(r'[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*',name) and re.fullmatch(r'[0-9]+',count) and name not in seen
  seen.add(name)
  schema,table=name.split('.')
  f.write(f"SELECT '{name}',count(*) FROM \"{schema}\".\"{table}\";\n")
assert seen
PY
docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' "$tag" psql -U pinu_owner -d pinu_restore -v ON_ERROR_STOP=1 -AtF $'\t' < "$out/counts.sql" > "$out/actual.tsv"
cmp "$expected" "$out/actual.tsv"
docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' "$tag" psql -U pinu_owner -d pinu_restore -v ON_ERROR_STOP=1 -f - < "$root/tests/data-consistency.sql" > "$out/consistency.log" 2>&1
[[ "$(sha256sum "$backup" | cut -d' ' -f1)" == "$2" && "$(sha256sum "$expected" | cut -d' ' -f1)" == "$4" ]]
echo "RESTORED_TABLE_COUNTS=$(wc -l < "$out/actual.tsv")"
grep 'PASS ' "$out/consistency.log"
echo "SOURCE_HASH_UNCHANGED; NO_PRODUCTION_DATABASE_WRITES; ACL_NOT_TESTED"
