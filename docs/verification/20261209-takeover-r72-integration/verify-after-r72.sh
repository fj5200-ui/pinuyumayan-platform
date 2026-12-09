#!/usr/bin/env bash
set -euo pipefail
cd /srv/pinuyumayan/worktrees/main-takeover-integrated
stage=/srv/pinuyumayan-validation/main-takeover-integrated-20261209/after-r72
mkdir -p "$stage"
test "$(git rev-parse HEAD)" = "$1"
git rev-parse HEAD > "$stage/source-commit.txt"
date -Iseconds > "$stage/started-at.txt"
node --version > "$stage/runtime.txt"
npm --version >> "$stage/runtime.txt"
node --test tests/*.test.mjs > "$stage/node-full.log" 2>&1
./node_modules/.bin/tsc -p apps/api/tsconfig.json --noEmit > "$stage/api-types.log" 2>&1
npm run build:web > "$stage/web-build.log" 2>&1
python3 -m unittest discover -s tests -p 'test_progress_receipts.py' > "$stage/progress-receipts.log" 2>&1
git diff --check > "$stage/diff-check.log" 2>&1
test "$(git rev-parse HEAD)" = "$1"
date -Iseconds > "$stage/finished-at.txt"
echo FINAL_INTEGRATED_VALIDATION_PASS
