#!/bin/sh
# live-check.sh — one live round-trip against the already-running Ultra
# daemon. The gateway never starts the daemon/Chrome; if doctor reports
# daemon=down, start it from the Ultra side first (run.sh warm).
set -e
DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
"$DIR/bin/muse-ai-gw" doctor
"$DIR/bin/muse-ai-gw" ask --timeout 300 -p '한 문장으로 자기소개만 해줘. 다른 말은 붙이지 마.'
