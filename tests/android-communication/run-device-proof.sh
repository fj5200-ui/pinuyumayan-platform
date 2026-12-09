#!/usr/bin/env bash
set -euo pipefail
stage=/srv/pinuyumayan-validation/takeover-android-communication-20261209
adb=/opt/pinuyumayan-android-rd-sdk/platform-tools/adb
serial=emulator-5554
pkg=tw.pinuyumayan.validation.communication
exec 9>/run/lock/pinu-android-rd-smoke.lock
flock -n 9 || { echo "Existing Android device validation holds lock"; exit 75; }
exec 8>/run/lock/pinu-emulator-recovery.lock
flock -n 8 || { echo "Existing emulator operation holds lock"; exit 75; }
test "$("$adb" -s "$serial" shell getprop sys.boot_completed | tr -d '\r')" = 1
if "$adb" -s "$serial" shell pm list packages "$pkg" | grep -q "$pkg"; then
  echo "Unique validation package already present; preserving it"; exit 76
fi
if "$adb" -s "$serial" reverse --list | grep -q 'tcp:19717'; then
  echo "Validation reverse port already owned; preserving it"; exit 77
fi
"$adb" -s "$serial" reverse tcp:19717 tcp:19717
cleanup(){ "$adb" -s "$serial" reverse --remove tcp:19717 >/dev/null 2>&1 || true; }
trap cleanup EXIT
timeout 90 "$adb" -s "$serial" install --no-streaming "$stage/lab/build/outputs/apk/debug/lab-debug.apk"
TZ=Asia/Taipei date --iso-8601=seconds > "$stage/device-start.txt"
"$adb" -s "$serial" shell getprop ro.build.version.sdk > "$stage/device-api.txt"
"$adb" -s "$serial" shell wm size > "$stage/device-size.txt"
set +e
timeout 360 "$adb" -s "$serial" shell am instrument -w -r "$pkg/.CommunicationProofRunner" > "$stage/device-instrumentation.log" 2>&1
instrument_status=$?
set -e
"$adb" -s "$serial" exec-out run-as "$pkg" cat files/communication-runtime.json > "$stage/communication-runtime.json" || true
for shot in communication-light.png communication-dark.png communication-pending.png communication-failure.png; do
  "$adb" -s "$serial" exec-out run-as "$pkg" cat "files/$shot" > "$stage/$shot" || true
done
pid=$("$adb" -s "$serial" shell pidof "$pkg" | tr -d '\r' || true)
if test -n "$pid"; then "$adb" -s "$serial" logcat -d -v brief --pid="$pid" > "$stage/device-logcat.txt"; fi
cat "$stage/device-instrumentation.log"
if test "$instrument_status" -ne 0; then exit "$instrument_status"; fi
python3 - "$stage/communication-runtime.json" <<'PY'
import json,sys
j=json.load(open(sys.argv[1]))
print("DEVICE_RUNTIME_STATUS", j.get("status"),"CHECKS",len(j.get("checks",[])))
if j.get("status")!="PASS": sys.exit(1)
PY
"$adb" -s "$serial" uninstall "$pkg"
TZ=Asia/Taipei date --iso-8601=seconds > "$stage/device-complete.txt"
