#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if command -v uv >/dev/null 2>&1; then
  uv python install 3.12
  if [[ ! -x .venv/bin/python ]]; then uv venv --python 3.12 .venv; fi
else
  if [[ ! -x .venv/bin/python ]]; then python3.12 -m venv .venv; fi
fi
source .venv/bin/activate
python -m ensurepip --upgrade
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
if [[ "$(uname -s)" == "Linux" ]]; then
  python -m pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cpu
else
  python -m pip install torch==2.5.1 torchaudio==2.5.1
fi
python -m pip install -r requirements-speaker.txt
node ../scripts/configure-voice.mjs
python warmup.py
echo 'Ready. From the project root run npm run voice, then npm run dev in another terminal.'
