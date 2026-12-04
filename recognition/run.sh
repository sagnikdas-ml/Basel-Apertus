#!/usr/bin/env bash
set -euo pipefail
if [ ! -d .venv ]; then python3 -m venv .venv; fi
. .venv/bin/activate
python -m pip install -r requirements.txt
if [ ! -f .env ]; then cp .env.example .env; echo 'Created .env: paste your ElevenLabs API key before making live calls.'; fi
python -m uvicorn helbling_voice_api.app:app --host 127.0.0.1 --port 8001
