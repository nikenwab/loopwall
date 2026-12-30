#!/usr/bin/env bash
# Runs the real page in Chrome against sample videos. Needs google-chrome, xvfb and ffmpeg.
set -euo pipefail
cd "$(dirname "$0")/.."; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p out/screenshots; [ -f out/app.html ] || python3 inline.py out/app.html "$(cat VERSION)"
bash test/samples.sh "$T"
C=$(command -v "${CONVERTER:-ffmpeg}")
for t in player formats; do xvfb-run -a -s '-screen 0 1920x1080x24' node "test/$t.e2e.js" "$T/$t" out/screenshots "$C"; done
