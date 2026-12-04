# Integrated concierge runtime

Use `npm run voice` from the repository root, after `bash recognition/setup_local.sh`.
This runs `runtime:app` with only the token-protected local voiceprint routes, loads
root `.env`, warms ECAPA at startup and purges expired/checked-out templates every
minute. Node alone decides demo authorization. The optional strong policy can bypass
details for this demo; this is not production access control. See the root README
and USER_STORY.MD for the current product policy and acceptance criteria.

The material below documents the original standalone research bundle and its original
safety policy. Its cloud STT/TTS demo, Linux installer and sample UI are retained for
research; the concierge does not route through them.

---

# Recognition — standalone voice services (hackathon version 0)

This folder is intended to live at `Basel-Apertus/recognition/`, alongside the team's existing application. **It does not replace or edit their backend, frontend, or root dependencies.** Run it as a private localhost sidecar on port `8001`, and integrate through HTTP. The repository's layout was not accessible when this bundle was prepared, so confirm the destination is available before copying.

## Implemented / tested

- `POST /api/voice/stt` — ElevenLabs cloud audio → text (development only).
- `POST /api/voice/tts` — ElevenLabs cloud text → MP3 (development only).
- `POST /api/voiceprint/enroll` — register **exactly 3** consenting enrollment recordings using **local** SpeechBrain ECAPA-TDNN embeddings.
- `POST /api/voiceprint/verify` — compare 1–3 new recordings with a claimed guest's three templates and perform a cohort margin check against other enrolled guests. Returns `match`, `no_match`, or `review` as **uncalibrated similarity evidence**; `authorizes_room_access` is always `false`.
- `DELETE /api/voiceprint/enroll/{guest_id}` — delete biometric templates.
- `GET /api/voiceprint/info` — model configuration; `GET /health` — health.
- `/` — STT/TTS browser demo; `/voiceprint` — local research demo; `/docs` — OpenAPI docs.

**Security:** Voiceprint matching is not identity authentication and cannot grant room-key access. There is no replay/voice-clone detection. Real room authorization requires independently verified guest credentials, reservation checks, and a deterministic backend. Use only consenting test speakers. Embeddings are sensitive biometric data. ElevenLabs is a closed API and is NOT allowed in the final HackApertus runtime; replace STT/TTS with open-weight models before finalizing. The local SpeechBrain model is an independent experimental support model; Apertus must separately fulfill the challenge's core-AI requirement.

## Ubuntu / Linux setup (from the recognition/ directory)

Requires Python **3.10–3.12**, `ffmpeg`, internet at setup, sufficient free disk for CPU PyTorch and weights. Recommended Linux x86_64. Other platforms need separately tested installation steps.

```bash
sudo apt update
sudo apt install -y ffmpeg python3-venv
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
bash install_speaker.sh
cp .env.example .env
python -c 'import secrets; print(secrets.token_urlsafe(32))'
# edit .env: set VOICEPRINT_SERVICE_TOKEN to the generated token
# optionally set ELEVENLABS_API_KEY for development-only cloud STT/TTS
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -q
python -m uvicorn helbling_voice_api.app:app --host 127.0.0.1 --port 8001
```

First speaker enrollment downloads the open-weight ECAPA model; these weights are stored under `models/` and NOT committed. The Python tests mock the embedding model and **do not verify model download or real-speaker accuracy**. A full machine-level smoke test requires enrolling and verifying real consented recordings.

Windows: create a venv with `py -3.12 -m venv .venv`, activate `.venv\Scripts\Activate.ps1`, install Python requirements, install FFmpeg separately, and adapt `install_speaker.sh` commands manually. Windows execution was not tested here. For consistent portability, run the Ubuntu steps on a Linux machine or WSL2. macOS with Apple Silicon needs platform-specific Torch installation; do not use the CPU PyTorch Linux index script there.

## Service-to-service contract (Muhid's backend)

Supply `X-Voice-Service-Token` from a **private backend environment**; do not bundle or hardcode it in Sagnik's frontend. `guest_id` is an internal synthetic identifier, not authentication itself.

```bash
curl -X POST http://127.0.0.1:8001/api/voiceprint/enroll \
  -H 'X-Voice-Service-Token: YOUR_PRIVATE_TOKEN' \
  -F 'guest_id=guest_a' -F 'files=@a1.wav' -F 'files=@a2.wav' -F 'files=@a3.wav'

curl -X POST http://127.0.0.1:8001/api/voiceprint/verify \
  -H 'X-Voice-Service-Token: YOUR_PRIVATE_TOKEN' \
  -F 'guest_id=guest_a' -F 'files=@probe.wav'
```

Example verification response:

```json
{
  "guest_id": "guest_a",
  "status": "review",
  "reason": "uncertain_score_or_close_to_another_guest",
  "scores": [0.49, 0.73, 0.59],
  "cosine_threshold_experimental": 0.55,
  "min_cohort_margin": null,
  "calibrated_probability": null,
  "authorizes_room_access": false,
  "warning": "EXPERIMENTAL speaker similarity; vulnerable to replay/voice cloning."
}
```

**Other guests:** The baseline already supports multiple guest IDs by calling `/enroll` repeatedly with `guest_a`, `guest_b`, `guest_c`. `/verify` checks the claimed guest against competitors internally but does not return a ranked all-guest comparison. Add a separate consented research endpoint for such comparisons in the next version; do not expose a public biometric identification endpoint.

## Version 0 decision logic (UNCALIBRATED)

For each verification utterance, get the median cosine similarity to the three enrollment templates for the **claimed** guest. If all utterance scores exceed the experimental threshold AND the claimed guest beats all other enrolled guest templates by at least the configured cohort margin, return `match`. If all scores are far below threshold, return `no_match`. Otherwise return `review`. Never return authorization. **This is a baseline, not a validated recognition system.**

## Experiments / next steps

1. Enroll at least three consenting speakers with three distinct recordings each; do not reuse the enrollment recordings for testing.
2. Collect genuine and impostor tests with varied microphone/noise; compare genuine versus impostor score histograms and calculate FAR/FRR at various thresholds.
3. Select thresholds on a **calibration split**, then freeze and report performance on separate recordings; for population-level estimates, use unseen speakers.
4. Test robust aggregation (median or a lower-quantile / 2-of-3 with a minimum-quality gate) with the **same held-out trials**. Compare FAR at a fixed false-rejection target, not just raw accuracy. One high score must never be sufficient.
5. Investigate replay and voice-clone attacks separately; maintain an independent factor for all sensitive actions.

Evaluation helper:

```bash
python scripts/evaluate_voiceprints.py --samples ./voice_samples --target-far 0.01
```

See [experiment details](docs_voiceprint_details.md). These helper reports stay in ignored `evaluation_results/`.

## Git hygiene

Keep `.env`, recordings, SQLite files, PyTorch models and enrollment embeddings out of Git. Check `git status --short`, `git diff --cached --name-only`, and `git grep -n -i 'sk_' -- recognition/` before committing. This package contains no user credentials or recorded biometrics. Do not use the simulated room-key result from the teammate's single-file demo as real authorization.
