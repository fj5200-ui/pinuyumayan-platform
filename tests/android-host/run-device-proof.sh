#!/usr/bin/env bash
set -euo pipefail
if test "$#" -ne 2; then echo "usage: run-device-proof.sh APK EVIDENCE_DIR"; exit 64; fi
apk=$(realpath "$1")
out=$(realpath -m "$2")
test -f "$apk"
test ! -e "$out"
mkdir -m 700 -p "$out"
adb=/opt/pinuyumayan-android-rd-sdk/platform-tools/adb
serial=emulator-5554
pkg=tw.pinuyumayan.platform.debug
exec 9>/run/lock/pinu-android-rd-smoke.lock
flock -n 9
exec 8>/run/lock/pinu-emulator-recovery.lock
flock -n 8
if "$adb" -s "$serial" shell pm list packages "$pkg" | grep -q "$pkg"; then
  echo "Existing package preserved; no install performed"
  exit 76
fi
installed=0
cleanup() {
  if test "$installed" -eq 1; then "$adb" -s "$serial" uninstall "$pkg" > "$out/uninstall.log" 2>&1 || true; fi
}
trap cleanup EXIT
TZ=Asia/Taipei date --iso-8601=seconds > "$out/started-at.txt"
sha256sum "$apk" > "$out/apk.sha256"
"$adb" -s "$serial" shell getprop ro.build.version.sdk > "$out/device-api.txt"
timeout 90 "$adb" -s "$serial" install --no-streaming "$apk" > "$out/install.log" 2>&1
installed=1
set +e
timeout 180 "$adb" -s "$serial" shell am instrument -w -r "$pkg/tw.pinuyumayan.app.HostProofRunner" > "$out/instrumentation.log" 2>&1
status=$?
set -e
for name in host-runtime.json host-dark.png host-light.png host-dark-recreated.png host-failure.png; do
  if "$adb" -s "$serial" exec-out run-as "$pkg" cat "files/$name" > "$out/$name.tmp" 2> "$out/$name.read.log"; then
    mv "$out/$name.tmp" "$out/$name"
  else
    rm "$out/$name.tmp"
  fi
done
cat "$out/instrumentation.log"
if test "$status" -ne 0; then exit "$status"; fi
python3 - "$out/host-runtime.json" <<'PY'
import json,sys
x=json.load(open(sys.argv[1]))
print("HOST_RUNTIME",x.get("status"),"checks",x.get("checkCount",len(x.get("checks",[]))))
if x.get("status")!="PASS":sys.exit(1)
PY
TZ=Asia/Taipei date --iso-8601=seconds > "$out/finished-at.txt"
