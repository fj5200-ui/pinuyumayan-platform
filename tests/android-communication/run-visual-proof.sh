#!/usr/bin/env bash
set -euo pipefail
stage=/srv/pinuyumayan-validation/takeover-android-communication-20261209
adb=/opt/pinuyumayan-android-rd-sdk/platform-tools/adb
serial=emulator-5554
pkg=tw.pinuyumayan.validation.communication
exec 9>/run/lock/pinu-android-rd-smoke.lock
flock -n 9
exec 8>/run/lock/pinu-emulator-recovery.lock
flock -n 8
if "$adb" -s "$serial" shell pm list packages "$pkg" | grep -q "$pkg"; then
  echo "Preserving existing package"; exit 76
fi
timeout 90 "$adb" -s "$serial" install --no-streaming "$stage/lab/build/outputs/apk/debug/lab-debug.apk"
TZ=Asia/Taipei date --iso-8601=seconds > "$stage/visual-start.txt"
set +e
timeout 150 "$adb" -s "$serial" shell am instrument -w -r "$pkg/.CommunicationVisualRunner" > "$stage/device-visual-instrumentation.log" 2>&1
status=$?
set -e
"$adb" -s "$serial" exec-out run-as "$pkg" cat files/communication-visual-runtime.json > "$stage/communication-visual-runtime.json"
for shot in communication-visual-light.png communication-visual-dark.png communication-visual-tap.png communication-visual-failure.png; do
  "$adb" -s "$serial" exec-out run-as "$pkg" cat "files/$shot" > "$stage/$shot" || true
done
cat "$stage/device-visual-instrumentation.log"
if test "$status" -ne 0; then exit "$status"; fi
python3 - "$stage/communication-visual-runtime.json" <<'PY'
import json,sys
j=json.load(open(sys.argv[1]));print("VISUAL_RUNTIME_STATUS",j.get("status"))
if j.get("status")!="PASS":sys.exit(1)
PY
"$adb" -s "$serial" uninstall "$pkg"
TZ=Asia/Taipei date --iso-8601=seconds > "$stage/visual-complete.txt"
