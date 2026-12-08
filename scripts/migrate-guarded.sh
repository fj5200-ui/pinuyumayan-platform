#!/usr/bin/env bash
# eng-30-05 受守衛遷移：無新鮮已驗證備份即拒絕套用；單一交易套用；套用後跑一致性掃描。
# 用法：migrate-guarded.sh <migration.sql> [一致性輸出檔]
set -euo pipefail
Z1=202.6.204.99
CONTAINER=pinu-rebuild-status-db-r01
DB_USER=pinu_owner
DB_NAME=pinu_status
BACKUP_DIR=/srv/pinuyumayan/backups
MAX_AGE_MINUTES=${MAX_AGE_MINUTES:-120}
MIGRATION_FILE=${1:?usage: migrate-guarded.sh <migration.sql>}
OUT=${2:-/tmp/migrate-guarded-consistency.out}

z1() { ssh -o BatchMode=yes -o ConnectTimeout=15 root@$Z1 "$@"; }

echo "== 守衛：最近備份新鮮度 =="
LATEST=$(z1 "ls -1 $BACKUP_DIR/pinu_status-*.dump 2>/dev/null | tail -1 || true")
if [ -z "$LATEST" ]; then echo "REFUSED: no verified backup present"; exit 2; fi
AGE_MIN=$(( ( $(date +%s) - $(z1 "stat -c %Y $LATEST") ) / 60 ))
if [ "$AGE_MIN" -gt "$MAX_AGE_MINUTES" ]; then echo "REFUSED: latest backup is ${AGE_MIN}min old (limit ${MAX_AGE_MINUTES}min)"; exit 2; fi
echo "latest backup: $LATEST (${AGE_MIN}min old) — guard passed"

echo "== 套用（單一交易）: $MIGRATION_FILE =="
z1 "docker exec -i $CONTAINER psql -U $DB_USER -d $DB_NAME -v ON_ERROR_STOP=1 -1" < "$MIGRATION_FILE"

echo "== 套用後一致性掃描 =="
scp -q -o BatchMode=yes "$(dirname "$0")/../tests/data-consistency.sql" "root@$Z1:/tmp/consistency-guarded.sql"
z1 "cat /tmp/consistency-guarded.sql | docker exec -i $CONTAINER psql -U $DB_USER -d $DB_NAME -v ON_ERROR_STOP=1 -f -" 2>&1 | tee "$OUT"
grep -q 'PASS fk orphan scan' "$OUT" || { echo "CONSISTENCY FAILED"; exit 3; }
z1 "rm -f /tmp/consistency-guarded.sql"
echo "MIGRATE-GUARDED-OK"
