$ErrorActionPreference = 'Stop'
if (-not (Test-Path .venv)) { py -3 -m venv .venv }
& .\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host 'Edit .env to add your ElevenLabs API key.' }
& .\.venv\Scripts\python.exe -m uvicorn helbling_voice_api.app:app --host 127.0.0.1 --port 8001
