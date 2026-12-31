#!/usr/bin/env bash
# Runs the real page in Chrome against sample files. Needs google-chrome, xvfb, ffmpeg, a C compiler, nasm, libvpx-dev and zlib1g-dev.
set -euo pipefail
cd "$(dirname "$0")/.."; ROOT=$PWD
. ./converter.conf.sh
if [ ! -x work/linux/ffmpeg ]; then # the same trimmed converter that build.sh puts in Loopwall.exe, for Linux
  [ -d work/ffmpeg ] || { echo 'Run ./build.sh first: it fetches the source.'; exit 1; }
  mkdir -p work/linux
  (cd work/linux && ../ffmpeg/configure "${CONVERTER[@]}" --extra-cflags=-ffunction-sections --extra-ldflags=-Wl,--gc-sections > configure.log && make -j"$(nproc)" ffmpeg > make.log 2>&1) || { tail -20 work/linux/*.log; exit 1; }
fi
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p out/screenshots; python3 inline.py out/app.html "$(cat VERSION)"
bash test/samples.sh "$T"
run() { xvfb-run -a -s '-screen 0 1920x1080x24' node "test/$1.e2e.js" "$T/$2" out/screenshots "$ROOT/work/linux/ffmpeg" "${@:3}"; }
run player player; run formats formats; run pictures pictures; run focus player "$T/pictures"; run look player "$T/pictures" "$T/formats"; run playlist player "$T/pictures" "$T/formats"
