#!/usr/bin/env bash
set -euo pipefail
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo 'Missing ffmpeg. On Ubuntu/ROS: sudo apt update && sudo apt install -y ffmpeg' >&2
  exit 1
fi
python -m pip install 'torch==2.5.1' 'torchaudio==2.5.1' --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r requirements-speaker.txt
python -c 'from speechbrain.inference.speaker import EncoderClassifier; print("SpeechBrain installed OK")'
echo 'Speaker dependencies installed. First enrollment downloads the open-weight ECAPA model.'
