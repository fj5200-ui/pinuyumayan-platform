#!/usr/bin/env bash
# eng-30-04 真實轉檔演練：ffmpeg 合成 WAV → 按轉檔計畫轉出 AAC/Opus → ffprobe 驗證。
# 非破壞：全部在 /tmp 拋棄式目錄，結束清理；不觸碰 SeaweedFS 正式儲存。
set -euo pipefail
D=$(mktemp -d /tmp/storage-e2e-XXXXXX)
trap 'rm -rf "$D"' EXIT
cd "$D"
ffmpeg -hide_banner -loglevel error -f lavfi -i "sine=frequency=440:duration=1" -ar 44100 -ac 1 in.wav
echo "== source probe =="
ffprobe -v error -show_entries stream=codec_name,sample_rate,channels -of default=noprint_wrappers=1 in.wav
echo "== transcode per plan (aac 256k / libopus 96k) =="
ffmpeg -hide_banner -loglevel error -i in.wav -c:a aac -b:a 256k -y out.m4a
ffmpeg -hide_banner -loglevel error -i in.wav -c:a libopus -b:a 96k -y out.opus
echo "== derived probes =="
ffprobe -v error -show_entries stream=codec_name,bit_rate -of default=noprint_wrappers=1 out.m4a
ffprobe -v error -show_entries stream=codec_name -of default=noprint_wrappers=1 out.opus
echo "== sizes =="
stat -c '%n %s bytes' in.wav out.m4a out.opus
echo "STORAGE-E2E-PASS"
