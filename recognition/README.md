# Recognition — standalone voice services (research UI version 1)

This folder is intended to live at `Basel-Apertus/recognition/`, alongside the team's existing application. **It does not replace or edit their backend, frontend, or root dependencies.** Run it as a private localhost sidecar on port `8001`, and integrate through HTTP. The repository's layout was not accessible when this bundle was prepared, so confirm the destination is available before copying.

## Implemented / tested

- `POST /api/voice/stt` — ElevenLabs cloud audio → text (development only).
- `POST /api/voice/tts` — ElevenLabs cloud text → MP3 (development only).
- `POST /api/voiceprint/enroll` — register **exactly 3** consenting enrollment recordings using **local** SpeechBrain ECAPA-TDNN embeddings.
- `POST /api/voiceprint/verify` — compare 1–3 new recordings with a claimed guest's three templates and perform a cohort margin check against other enrolled guests. Returns `match`, `no_match`, or `review` as **uncalibrated similarity evidence**; `authorizes_room_access` is always `false`.
- `DELETE /api/voiceprint/enroll/{guest_id}` — delete biometric templates.
- `GET /api/voiceprint/info` — model configuration; `GET /health` — health.
- `/` — STT/TTS browser demo; `/guest` — simple guest-facing demo; `/admin` — private enrollment/diagnostics; `/voiceprint` redirects to `/guest`; `/docs` — OpenAPI docs.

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

## UI version 1: separate roles (not a production security design)

- **Guest:** `http://127.0.0.1:8001/guest` — voice recording, claimed demo guest ID, and research similarity result. It never asks for or exposes the administrative service token. It cannot enroll, list, or delete other guests.
- **Staff:** `http://127.0.0.1:8001/admin` — enroll/delete consented test speakers and inspect raw research similarity scores. It requires `X-Voice-Service-Token`, pasted into the local diagnostic page; replace this with proper staff login in production.
- **Development-only guest API:** `POST /api/local-demo/verify`, enabled by `VOICEPRINT_LOCAL_GUEST_DEMO=1` and restricted to loopback requests. The response deliberately hides raw speaker scores and ALWAYS includes `authorizes_room_access:false`. Turn it off (`=0`) before deployment. Muhid's production backend should instead call the private `/api/voiceprint/verify` from a trusted server-side authenticated booking session.

## Research aggregation: strict vs consensus

`VOICEPRINT_DECISION_POLICY=strict` preserves the original all-samples-pass policy by default. With `consensus`, a study-only alternative requires 2 of 3 samples above the same threshold, their median above threshold, no strong contradictory low score, and median separation from other enrolled guests. A one-sample verification still requires the threshold. **Neither policy is claimed to be more accurate until genuine/impostor held-out tests establish FAR/FRR.** The API returns `median_score`, `passes_absolute_threshold`, and `consensus_diagnostic` to staff only. Any speaker similarity result remains non-authoritative for room access.

The encoder already learns speaker representations from training data; no per-guest fine-tuning occurs here. Better noise robustness comes from training-time augmentation, quality gating, signal processing and model architecture, not choosing an arbitrary threshold. No finite dataset can guarantee recognition under every possible microphone/noise condition; low-quality trials should be rejected or referred to staff. Scores are not calibrated probabilities.

### Apply safely over version 0

From your `Basel-Apertus/` root, extract this archive with `unzip -o ... -d .`; `.env` and any SQLite database are not included and remain unchanged. Stop the old port-8001 server first; otherwise your browser can show the old UI and old token configuration. Run with `python -m uvicorn helbling_voice_api.app:app --host 127.0.0.1 --port 8001` from inside `recognition/`, not the repository root.

## UI update v1.1: browser-only audio playback and sample management

- `/guest` now displays **1–3 individually playable audio clips**. Every recording or upload becomes a row with audio controls and a **Remove** button; **Clear recordings** discards all clips. The selected clips are submitted together to the existing `/api/local-demo/verify` endpoint.
- `/admin` has separate playback lists for **enrollment (exactly 3)** and **verification (1–3)**, with individual removal and clearing.
- The guest page explains what the recording is compared against: **three embeddings registered for the exact claimed guest ID**. For each live utterance the backend computes the median of the three cosine similarities; other enrolled guest profiles are consulted to flag possible ambiguity. There is no search that independently discovers a guest's name.
- Browser audio data are held in memory using `File`/`Blob` and `URL.createObjectURL`; URL resources are revoked when clips are removed, cleared or the page is closed. **No localStorage, IndexedDB or persistent audio recording** is used. Pressing **Enroll** or **Check voice** intentionally uploads the selected recordings to the localhost FastAPI service, which extracts embeddings but does not persist raw audio.
- Staff service tokens remain in `/admin` only. The guest page is **localhost-only demo** with explicit `VOICEPRINT_LOCAL_GUEST_DEMO=1` gating.
- The shared `web/audio_samples.js` helper is served from `/assets/audio_samples.js`; it has no external dependencies.
- Manual browser testing must be done with **real microphone audio** on your target browser. Automated UI tests validate the audio-clip creation/removal/playback and the routes using Chromium. They do not establish speaker verification accuracy or spoof resistance.


## Version 1.2: storage, enrollment discovery, fast cohort comparisons

- **Pages:** `/guest` is the returning-guest voice test; `/admin` is staff enrollment and storage; `/` hosts development-only ElevenLabs STT/TTS. Enrollment has NOT been removed.
- **Persistent embeddings:** by default, `recognition/private_data/voiceprints.sqlite3` (one `templates` row for each guest ID, with a JSON array of three normalized embeddings and a 48-hour expiry). Audio is NEVER stored in this database. This private biometric data is protected by Git ignore and file permissions, **not encryption at rest**. Do not put real guest data in it.
- **Stable DB location:** All relative `VOICEPRINT_DB` and `VOICEPRINT_MODEL_CACHE` paths are anchored to the installed `recognition/` directory, independent of where `uvicorn` is launched. An **absolute** `VOICEPRINT_DB` path in `.env` is also supported. Files are never automatically copied from your old `~/Documents/helbling_voice_api/private_data/` installation.
- **Staff view:** `/admin` → **Show enrolled guests & storage location**. Uses `GET /api/voiceprint/guests` and `GET /api/voiceprint/info`, both protected by staff token. Returns metadata, never embeddings. You can also run `python scripts/list_enrollments.py` from inside `recognition/`.
- **Speed:** A per-worker, revision-checked NumPy cache holds **all normalized speaker embeddings** as a contiguous `(guests, 3, dimensions)` matrix. For each new recording, it computes the exact median cosine score for **every other currently enrolled guest** in one vectorized operation. Unlike the old Python loop, it does not parse thousands of SQLite JSON records on each verification. SQLite revision triggers invalidate the cache across processes on enroll/delete. Complexity is still `O(N×D)` time and memory; at much larger scale (>tens of thousands of active speakers) benchmark FAISS/HNSW but carefully assess missed competitors before using approximate search for security-sensitive decisions.
- **Privacy / functionality:** Guest page cannot list profiles or retrieve vectors, only staff can see IDs. Nothing authorizes room access. Existing STT/TTS and model selection are unchanged.
- **Consensus:** `VOICEPRINT_DECISION_POLICY=consensus` is an optional experimental decision rule. It is not a different model or more secure by default. Compare outcomes to `strict` using held-out genuine/impostor trials before shipping.

### One-time upgrade from v1.1

From repository root, unzip this ZIP over `recognition/`; it does not include `.env` or `private_data/` and does not change your existing enrollment records. Open `/admin`, enter the staff token and click **Show enrolled guests & storage location**. If the guest is missing, verify the `VOICEPRINT_DB` path and enroll using `/admin`. Stop old Uvicorn processes before starting a single new server on your chosen free port.

## v1.3: persistent local staff login

See `VERSION_1_3_CHANGELOG.md`. The backend key remains only in the ignored `recognition/.env` file. Opt in with `VOICEPRINT_LOCAL_STAFF_SESSION=1`, restart the localhost server, and use **Sign in to staff tools** once. An HttpOnly 12-hour browser session works across restarts. Do not enable this research feature in a deployed hotel environment. `X-Voice-Service-Token` integration remains compatible.
