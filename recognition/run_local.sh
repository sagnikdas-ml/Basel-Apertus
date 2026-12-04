#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -x .venv/bin/python ]]; then echo 'Run bash recognition/setup_local.sh first.' >&2; exit 1; fi
export VOICEPRINT_DB="${VOICEPRINT_DB:-../.local/auri/voiceprints.sqlite3}"
exec .venv/bin/python -m uvicorn runtime:app --host 127.0.0.1 --port 8001
