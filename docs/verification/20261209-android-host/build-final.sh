#!/usr/bin/env bash
set -euo pipefail
exec 9>/run/lock/pinu-main-r23-android.lock
flock -n 9
repo=/srv/pinuyumayan/worktrees/main-takeover-android-host
stage=/srv/pinuyumayan-validation/takeover-android-host-20261209
cd "$repo/apps/android"
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
export ANDROID_HOME=/opt/pinuyumayan-emulator/sdk
export PDS_RD_MAVEN=/srv/pinuyumayan-validation/main-rebuild-20261207-v29-android-language-r13/local-maven
python3 - <<'PY'
from pathlib import Path
import subprocess,hashlib,json,datetime
repo=Path('/srv/pinuyumayan/worktrees/main-takeover-android-host')
stage=Path('/srv/pinuyumayan-validation/takeover-android-host-20261209')
assert not subprocess.check_output(['git','-C',str(repo),'status','--porcelain']).strip()
files=subprocess.check_output(['git','-C',str(repo),'ls-files','apps/android','tests/android-host'],text=True).splitlines()
record={'sourceCommit':subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip(),'startedAt':datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(),'files':{f:hashlib.sha256((repo/f).read_bytes()).hexdigest() for f in files}}
(stage/'final-build-inputs.json').write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n')
PY
/root/.gradle/wrapper/dists/gradle-8.13-bin/5xuhj0ry160q40clulazy9h7d/gradle-8.13/bin/gradle --offline --no-daemon --max-workers=1 :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease > "$stage/build-final.log" 2>&1
TZ=Asia/Taipei date --iso-8601=seconds > "$stage/build-final-finished.txt"
