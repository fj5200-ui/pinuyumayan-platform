#!/usr/bin/env bash
set -euo pipefail
sdk="${ANDROID_SDK_ROOT:-/opt/pinuyumayan-emulator/sdk}"
apk="${1:?Pass lab-debug.apk}"
out="${2:?Pass a new test output directory}"
image_tag="${PDS_RD_IMAGE_TAG:-google_apis}"
case "$image_tag" in default|google_apis) ;; *) echo "Unsupported test image tag"; exit 2 ;; esac
user=pinuyumayan-emulator
port=5037
emulator_port=5584
serial=emulator-5584
test "$(id -u)" = 0 || { echo "Run as root to prepare isolated directory"; exit 2; }
test -f "$apk"
test ! -e "$out" || { echo "Output directory already exists"; exit 2; }
if [ "${PDS_RD_PRIVATE_NET:-}" != 1 ]; then
    exec 9>/run/lock/pinu-android-rd-smoke.lock
    flock -n 9 || { echo "Another R&D emulator test is active"; exit 3; }
    exec 8>/run/lock/pinu-emulator-recovery.lock
    flock -n 8 || { echo "Existing emulator recovery holds shared lock"; exit 3; }
    if ps -eo comm | grep -Eq '^(qemu-system|emulator)'; then echo "Shared emulator is active"; exit 3; fi
    exec unshare -n env PDS_RD_PRIVATE_NET=1 bash "$0" "$@"
fi
ip link set lo up
python3 - <<'NETCHECK'
import socket
from pathlib import Path
assert [n for _,n in socket.if_nameindex()] == ["lo"], "Expected loopback-only namespace"
assert len(Path("/proc/net/route").read_text().splitlines())<=1, "Unexpected IPv4 route"
print("NETWORK_ISOLATION_OK")
NETCHECK
# Outer invocation holds both locks across exec.

if ps -eo comm | grep -Eq '^(qemu-system|emulator)'; then echo "Shared emulator is active; skip to avoid contention"; exit 3; fi
if ss -H -lnt | grep -Eq ':(5037|5584|5585)[[:space:]]'; then echo "Reserved test port is occupied"; exit 3; fi
if [ "$(awk '/MemAvailable:/ {print int($2/1024)}' /proc/meminfo)" -lt 6144 ]; then echo "Insufficient available RAM"; exit 3; fi
mkdir -p "$out"
run=$(mktemp -d /var/tmp/pinu-pds-component-proof.XXXXXX)
chown "$user:$user" "$run"
chmod 700 "$run"
install -o "$user" -g "$user" -m 0600 "$apk" "$run/lab.apk"
runas() ( cd "$run"; runuser -u "$user" -- env HOME="$run/home" ANDROID_USER_HOME="$run/home/.android" ANDROID_EMULATOR_HOME="$run/home/.android" ANDROID_AVD_HOME="$run/avd" ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk" ANDROID_ADB_SERVER_PORT="$port" TMPDIR="$run/tmp" JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 "$@"; )
adb() { runas "$sdk/platform-tools/adb" -P "$port" "$@"; }
dev() { adb -s "$serial" "$@"; }
emu_pid=""
cleanup() {
    local original_rc=$?
    trap - EXIT
    set +e
    if [ -n "$emu_pid" ]; then
        runas timeout 8 "$sdk/platform-tools/adb" -P "$port" -s "$serial" emu kill >/dev/null 2>&1
        if kill -0 "$emu_pid" 2>/dev/null; then kill -TERM "$emu_pid" 2>/dev/null; fi
        wait "$emu_pid" 2>/dev/null
    fi
    runas timeout 8 "$sdk/platform-tools/adb" -P "$port" kill-server >/dev/null 2>&1
    for f in emulator.log avd-create.log; do [ ! -f "$run/$f" ] || sed -E "/pubkey|adb public key/d" "$run/$f" > "$out/$f"; done
    # Emulator helpers can briefly retain the private tmp directory; retry bounded cleanup.
    local attempt
    for attempt in 1 2 3 4 5; do
        rm -rf -- "$run" 2>>"$out/cleanup-errors.txt"
        [ ! -e "$run" ] && break
        sleep 2
    done
    if [ -e "$run" ]; then
        echo "CLEANUP_INCOMPLETE" > "$out/cleanup-status.txt"
        [ "$original_rc" -ne 0 ] || original_rc=5
    else
        echo "CLEANUP_OK" > "$out/cleanup-status.txt"
    fi
    exit "$original_rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
runas mkdir -p "$run/home/.android" "$run/avd" "$run/tmp"
printf 'no\n' | runas "$sdk/cmdline-tools/latest/bin/avdmanager" create avd -n PdsComponentProofApi36 -k "system-images;android-36;$image_tag;x86_64" -d pixel_7 -p "$run/avd/PdsComponentProofApi36.avd" >"$run/avd-create.log" 2>&1
# Apply a 411dp-class phone viewport before Android System UI starts.
python3 - "$run/avd/PdsComponentProofApi36.avd/config.ini" <<'AVDCFG'
from pathlib import Path
import sys
p=Path(sys.argv[1])
lines=p.read_text().splitlines()
updates={"hw.lcd.width":"720","hw.lcd.height":"1600","hw.lcd.density":"280","hw.ramSize":"4096","hw.cpu.ncore":"3"}
lines=[line for line in lines if line.split("=",1)[0].strip() not in updates]
p.write_text("\n".join(lines+[f"{k}={v}" for k,v in updates.items()])+"\n")
AVDCFG
adb start-server
runas nice -n 10 "$sdk/emulator/emulator" -avd PdsComponentProofApi36 -port "$emulator_port" -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader -accel on -memory 4096 -cores 3 -no-metrics >"$run/emulator.log" 2>&1 &
emu_pid=$!
deadline=$((SECONDS+390))
until [ "$(runas timeout 5 "$sdk/platform-tools/adb" -P "$port" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" = 1 ]; do
    if ! kill -0 "$emu_pid" 2>/dev/null; then echo "Emulator exited before boot"; exit 4; fi
    if [ "$SECONDS" -ge "$deadline" ]; then echo "Boot timed out"; exit 4; fi
    sleep 3
done
echo "BOOT_OK"; echo "Guest boot elapsed: ${SECONDS}s"
dev shell getprop ro.build.version.sdk
# Separate boot completion from readiness; retain actual system errors, never dismiss ANR dialogs.
sleep 75
dev shell getprop sys.boot_completed > "$out/boot-completed.txt"
dev shell cmd activity get-current-user > "$out/current-user.txt"
dev shell dumpsys window > "$out/window-before.txt" || true
dev shell logcat -d -s AndroidRuntime:E ActivityManager:W > "$out/system-before.txt" || true
dev shell input keyevent 82
sha256sum "$apk" > "$out/input-apk.sha256"
dev install "$run/lab.apk"
installed=$(dev shell pm path tw.pinuyumayan.pdslab.proof | tr -d '\r' | sed -n 's/^package://p' | head -1)
test -n "$installed"
dev shell sha256sum "$installed" | tr -d '\r' > "$out/installed-apk.sha256"
test "$(awk '{print $1}' "$out/input-apk.sha256")" = "$(awk '{print $1}' "$out/installed-apk.sha256")"
echo APK_IDENTITY_OK
dev shell dumpsys package tw.pinuyumayan.pdslab.proof > "$out/package.txt"
# Instrumentation can finish with shell exit 0 even if a check fails; inspect explicit result.
set +e
runas timeout 330 "$sdk/platform-tools/adb" -P "$port" -s "$serial" shell am instrument -w -r tw.pinuyumayan.pdslab.proof/tw.pinuyumayan.pdslab.v1.NativeSearchProofRunner > "$out/instrumentation.log" 2>&1
rc=$?
set -e
cat "$out/instrumentation.log"
echo "$rc" > "$out/instrumentation.exit"
for name in page-two dictionary-detail final-search; do
    dev exec-out run-as tw.pinuyumayan.pdslab.proof cat "files/native-search-r24-$name.png" > "$out/$name.png" || true
done
dev shell logcat -d -s AndroidRuntime:E ActivityManager:W ExoPlayerImplInternal:E > "$out/runtime-errors.txt" || true
dev shell dumpsys meminfo tw.pinuyumayan.pdslab.proof > "$out/meminfo.txt" || true
test "$rc" -eq 0
grep -q '^INSTRUMENTATION_RESULT: status=PASS' "$out/instrumentation.log"
grep -q '^INSTRUMENTATION_RESULT: passedChecks=13' "$out/instrumentation.log"
grep -q '^INSTRUMENTATION_CODE: -1' "$out/instrumentation.log"
echo "NATIVE_SEARCH_RUNTIME_OK"
