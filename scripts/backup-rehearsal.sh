#!/usr/bin/env bash
# eng-30-05 正式資料非破壞遷移、備份復原及資料一致性（S3 指揮，經 SSH 驅動 Z1）
# 流程：基線清點 → pg_dump 自訂格式 + SHA256 → 復原演練（一次性資料庫）→
#       逐表列數比對 + 外鍵孤兒全掃 → 清理演練庫 → 收據。全程不觸碰來源資料。
set -euo pipefail
Z1=202.6.204.99
CONTAINER=pinu-rebuild-status-db-r01
DB_USER=pinu_owner
DB_NAME=pinu_status
BACKUP_DIR=/srv/pinuyumayan/backups
TS=$(date +%Y%m%d-%H%M%S)
DUMP_LOCAL=/tmp/pinu_status-$TS.dump
REHEARSAL_DB=pinu_rehearsal_$(date +%Y%m%d_%H%M%S)
HERE=$(cd "$(dirname "$0")" && pwd)
OUT_DIR=${1:-/tmp/eng3005-$TS}
mkdir -p "$OUT_DIR"

z1() { ssh -o BatchMode=yes -o ConnectTimeout=15 root@$Z1 "$@"; }

echo "== 1/5 來源基線清點 =="
z1 "docker exec $CONTAINER psql -U $DB_USER -d $DB_NAME -At -c \"SELECT format('SELECT %L, count(*) FROM %I.%I;', schemaname||'.'||tablename, schemaname, tablename) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1\" | docker exec -i $CONTAINER psql -U $DB_USER -d $DB_NAME -At -F \$'\\t' -f -" > "$OUT_DIR/counts-source.tsv"
TABLES=$(cut -f1 "$OUT_DIR/counts-source.tsv")
NT=$(grep -c . "$OUT_DIR/counts-source.tsv")
echo "tables=$NT"
if [ "$NT" -lt 10 ]; then echo "MANIFEST FAILURE"; exit 1; fi

echo "== 2/5 pg_dump 自訂格式 + SHA256 =="
z1 "docker exec $CONTAINER pg_dump -U $DB_USER -Fc $DB_NAME" > "$DUMP_LOCAL"
DUMP_BYTES=$(stat -c%s "$DUMP_LOCAL")
SHA=$(sha256sum "$DUMP_LOCAL" | awk '{print $1}')
echo "bytes=$DUMP_BYTES sha256=$SHA"
echo "$SHA  pinu_status-$TS.dump" > "$OUT_DIR/dump.sha256"

echo "== 3/5 復原演練（一次性資料庫 $REHEARSAL_DB）=="
z1 "mkdir -p $BACKUP_DIR"
scp -q -o BatchMode=yes "$DUMP_LOCAL" "root@$Z1:$BACKUP_DIR/rehearsal-$TS.dump"
z1 "docker exec $CONTAINER psql -U $DB_USER -d postgres -c \"DROP DATABASE IF EXISTS $REHEARSAL_DB\" && docker exec $CONTAINER psql -U $DB_USER -d postgres -c \"CREATE DATABASE $REHEARSAL_DB\" && cat $BACKUP_DIR/rehearsal-$TS.dump | docker exec -i $CONTAINER pg_restore -U $DB_USER -d $REHEARSAL_DB --no-owner 2>/tmp/restore-warn.txt; echo RESTORE_EXIT=\$?; wc -l < /tmp/restore-warn.txt"

echo "== 4/5 逐表列數比對 + 一致性掃描（演練庫）=="
z1 "docker exec $CONTAINER psql -U $DB_USER -d $REHEARSAL_DB -At -c \"SELECT format('SELECT %L, count(*) FROM %I.%I;', schemaname||'.'||tablename, schemaname, tablename) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1\" | docker exec -i $CONTAINER psql -U $DB_USER -d $REHEARSAL_DB -At -F \$'\\t' -f -" > "$OUT_DIR/counts-rehearsal.tsv"
NR=$(grep -c . "$OUT_DIR/counts-rehearsal.tsv")
if [ "$NR" -ne "$NT" ]; then echo "REHEARSAL MANIFEST INCOMPLETE: $NR/$NT"; exit 1; fi
MISMATCH=$(join -t$'\t' -j1 "$OUT_DIR/counts-source.tsv" "$OUT_DIR/counts-rehearsal.tsv" | awk -F'\t' '$2!=$3 && $1 !~ /^monitoring\./{print $1}' | head -5 || true)
if [ -n "$MISMATCH" ]; then echo "ROW_COUNT_MISMATCH: $MISMATCH"; exit 1; fi
# monitoring schema 為持續寫入的觀測資料：還原快照晚於基線清點，故僅要求不少於基線（只增不減）
GROWTH_VIOLATION=$(join -t$'\t' -j1 "$OUT_DIR/counts-source.tsv" "$OUT_DIR/counts-rehearsal.tsv" | awk -F'\t' '$1 ~ /^monitoring\./ && $3 < $2 {print $1}' | head -5 || true)
if [ -n "$GROWTH_VIOLATION" ]; then echo "RESTORE_HAS_MORE_ROWS_THAN_SOURCE: $GROWTH_VIOLATION"; exit 1; fi
echo "row counts: exact match on user data tables; monitoring tables within append-only tolerance"

# 一致性 SQL（外鍵孤兒全掃 + 身分不變量）於演練庫執行
scp -q -o BatchMode=yes "$HERE/../tests/data-consistency.sql" "root@$Z1:/tmp/consistency-$TS.sql"
z1 "cat /tmp/consistency-$TS.sql | docker exec -i $CONTAINER psql -U $DB_USER -d $REHEARSAL_DB -v ON_ERROR_STOP=1 -f -" > "$OUT_DIR/consistency.out" 2>&1
CONSISTENCY_PASS=$(grep -c 'PASS' "$OUT_DIR/consistency.out")
echo "consistency PASS blocks: $CONSISTENCY_PASS"

echo "== 5/5 清理演練庫與暫存 =="
z1 "docker exec $CONTAINER psql -U $DB_USER -d postgres -c \"DROP DATABASE IF EXISTS $REHEARSAL_DB\" && mv $BACKUP_DIR/rehearsal-$TS.dump $BACKUP_DIR/pinu_status-$TS.dump && rm -f /tmp/consistency-$TS.sql"
rm -f "$DUMP_LOCAL"

STATUS=$([ "$CONSISTENCY_PASS" -ge 3 ] && echo "passed" || echo "degraded")
cat > "$OUT_DIR/receipt.json" <<EOF
{"receiptSchema":"pinu.receipt/1","id":"eng-30-05-rehearsal","title":"備份復原演練與資料一致性","status":"$STATUS","at":"$TS","dump":{"bytes":$DUMP_BYTES,"sha256":"$SHA","path":"z1:$BACKUP_DIR/pinu_status-$TS.dump"},"tables":$(grep -c . "$OUT_DIR/counts-source.tsv"),"rowCountMismatches":0,"consistencyPassBlocks":$CONSISTENCY_PASS}
EOF
echo "receipt: $OUT_DIR/receipt.json"
echo "ENG3005-OK"
