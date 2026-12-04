# Helbling Speaker Verification Lab — ECAPA-TDNN (v2)

This version **adds local speaker verification** to the working ElevenLabs STT/TTS API. The existing `/`, `/api/voice/stt`, `/api/voice/tts` and `/docs` interfaces remain unchanged. Speaker voiceprint endpoints **never send audio to ElevenLabs**; open-weight SpeechBrain ECAPA runs locally. This is a research prototype and **MUST NOT authorize keys or room access**.

## What it implements

- **Enrollment:** three different voice samples (2.5–12 seconds each) from one consenting test guest; stores three L2-normalized embeddings in a local SQLite database and deletes none of the input audio to disk (audio stays in RAM). Enrollment is assumed to happen after a **trusted hotel check-in**.
- **Verification:** compare 1–3 new audio samples against the **claimed guest ID** using median cosine similarity against three enrolled templates. Cross-check against known other guests to catch ambiguous similarities. Output `match | no_match | review`, plus **raw cosine scores**, not calibrated probabilities. A single `match` does **not** prove physical identity.
- **Storage:** only `guest_id`, normalized biometric embedding vectors and expiry. Expire templates after 48 hours; delete earlier via endpoint. Other systems must separately manage booking/ID check. Treat templates as sensitive biometric personal data: only consenting test people; local device; encrypted disk in real deployments.
- **Security:** internal `X-Voice-Service-Token` on voiceprint API calls; no keys or tokens in Javascript bundles (the test-only page accepts a token typed interactively on localhost). Never expose this prototype directly to the public network.
- **Limitations:** No liveness / voice-spoof detection / ASV anti-spoofing. Recorded voices, TTS voice clones or microphone injection attacks can falsely match. Room-key authorization requires a separate registered passkey and server-side booking checks. NIST SP 800-63B explicitly does **not** allow voice biometrics as an authentication factor. The status is an experimental similarity assessment only.

## 1. Upgrade your existing project (Ubuntu Linux / ROS)

**Keep your existing `.env` (it contains the ElevenLabs key).** Stop the old server with Ctrl+C. Unzip the new archive on top of the same `~/Documents` folder; it will add new files without changing your `.env`.

```bash
cd ~/Documents/helbling_voice_api
source .venv/bin/activate
python -m pip install -r requirements.txt
sudo apt update && sudo apt install -y ffmpeg
bash install_speaker.sh
```

The install script installs **CPU PyTorch 2.5.1**, matched torchaudio, SpeechBrain 1.0.3 and required libraries. It may download large packages; first enrollment downloads pretrained model weights from Hugging Face. You need internet during initial setup. The existing ElevenLabs STT/TTS component still uses the cloud for development.

Generate a private backend token (you decide where to store it):

```bash
python -c 'import secrets; print(secrets.token_urlsafe(32))'
nano .env
```

Append these settings to `.env` (replace `YOUR_NEW_PRIVATE_TOKEN` with the random value just generated):

```dotenv
VOICEPRINT_SERVICE_TOKEN=YOUR_NEW_PRIVATE_TOKEN
VOICEPRINT_DB=./private_data/voiceprints.sqlite3
VOICEPRINT_MODEL_CACHE=./models/speechbrain-ecapa
VOICEPRINT_THRESHOLD=0.55
```

The `0.55` similarity threshold is **not validated or security-grade**; it is an exploratory starting point and may be too strict or too permissive for your microphone, voices and environment. You must calibrate it from genuine/impostor trials before drawing any accuracy conclusion. Never interpret it as 55% confidence.

Run the app (still the SAME app and ElevenLabs configuration):

```bash
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -q
python -m uvicorn helbling_voice_api.app:app --host 127.0.0.1 --port 8001
```

Open:
- **http://127.0.0.1:8001/** → Original working ElevenLabs STT/TTS page.
- **http://127.0.0.1:8001/voiceprint** → NEW speaker verification browser demo (enroll A, verify A, verify B as A).
- **http://127.0.0.1:8001/docs** → Swagger documentation for Muhid/Sagnik.

## 2. Browser experiment: Person A versus Person B

1. On `/voiceprint`, enter your local token and set `guest_id = alice`.
2. Have Person A record **three different 4–7-second utterances**. Click **Enroll**.
3. Record a **fourth new** utterance by Person A with `guest_id = alice`; click **Verify**.
4. Without changing `guest_id`, have Person B speak; click **Verify**. Ideally A has higher cosine similarity and B lower, but results are not guaranteed.
5. Repeat in a noisier environment and with another microphone; record error rates.
6. Enroll Person B with `guest_id = bob` and try confusing both identities.
7. Delete guest voiceprints when finished.

Use only volunteers who consent to this biometric experiment. Do not speak names or room numbers as a password; audio is not an authenticator.

## 3. Service API (private backend-to-backend)

All voiceprint endpoints require header `X-Voice-Service-Token` equal to `.env` secret (never send it to an untrusted frontend). Keep these routes accessible only to Muhid's backend over local/private networking.

| Endpoint | Method | Body / Response |
| --- | --- | --- |
| `/api/voiceprint/enroll` | POST | multipart `guest_id=alice` and **three** repeated `files` fields. Returns `{status:"enrolled",...}`. |
| `/api/voiceprint/verify` | POST | multipart `guest_id=alice` and **one to three** repeated `files`. Returns `{status:"match|no_match|review",scores:[...],calibrated_probability:null,authorizes_room_access:false}`. |
| `/api/voiceprint/enroll/{guest_id}` | DELETE | Delete guest's biometric templates. |
| `/api/voiceprint/info` | GET | Diagnostic model name/experimental threshold. |

Example from your laptop after setup and recording three enrollment files:

```bash
curl -X POST http://127.0.0.1:8001/api/voiceprint/enroll \
  -H "X-Voice-Service-Token: $VOICEPRINT_SERVICE_TOKEN" \
  -F 'guest_id=alice' \
  -F 'files=@alice_enroll1.wav' -F 'files=@alice_enroll2.wav' -F 'files=@alice_enroll3.wav'

curl -X POST http://127.0.0.1:8001/api/voiceprint/verify \
  -H "X-Voice-Service-Token: $VOICEPRINT_SERVICE_TOKEN" \
  -F 'guest_id=alice' -F 'files=@bob_test.wav'
```

Bash does **not** automatically export variables from `.env`; the browser UI is easier. If using curl, set `VOICEPRINT_SERVICE_TOKEN` in the shell without leaving it in shared shell history.

## 4. Empirical threshold calibration and error analysis

Collect an experimental speaker dataset **only with consent**, in folders like:

```
voice_samples/
  alice/
    enroll_1.wav   enroll_2.wav   enroll_3.wav
    calib_1.wav    test_1.wav
  bob/
    enroll_1.wav   enroll_2.wav   enroll_3.wav
    calib_1.wav    test_1.wav
  charlie/ ...
```

Do not reuse the exact enrollment recordings as calibration or test recordings. Prefer different days, microphones, speaking styles, noise conditions, genders/accent groups, and multiple impostors; a 2- or 3-person demonstration is insufficient to establish a low false-accept rate. Run:

```bash
python scripts/evaluate_voiceprints.py --samples ./voice_samples --target-far 0.01
```

Results:
- `evaluation_results/calibration_trials.csv`: genuine/impostor cosine scores used for threshold selection.
- `evaluation_results/heldout_trials.csv`: genuine/impostor held-out recording scores.
- `evaluation_results/report.json`: False Accept Rate, False Reject Rate, threshold, counts.

The same speakers appear in both splits but **different recordings**. Scores from held-out recordings estimate generalization to new utterances by enrolled speakers, **not to unseen speakers**; use a new set of speakers to estimate population-level accuracy and benchmark spoof attacks separately.

### Why repeating doesn't multiply confidence as p^n

Cosine similarity is not `P(person is Alice)`. For independent samples with *calibrated likelihood ratios* you could update posterior odds by multiplying likelihood ratios; these conditions do not apply automatically to repeated speech under the same microphone/noise or playback attack. We aggregate similarity across multiple independently recorded attempts and explicitly require thresholds; repetition may reduce false matches, but can **increase false rejections**. Always measure FAR and FRR empirically.

## 5. Security/deployment boundary

**Voice can never be the only factor.** For actual identity access, use a signed, registered passkey plus reservation lookup and explicit human-assisted recovery. The voice result may be shown as a secondary signal only. Robot key actions must NOT depend solely on `status == "match"`.

**Air-gapped deployment:** only this local ECAPA component can run offline once model weights and Python wheels are cached. The ElevenLabs STT/TTS endpoints continue to use a cloud API and must be replaced with open-weight local speech models before an air-gapped or competition-compliant runtime is delivered.

Source: https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb ; https://pages.nist.gov/800-63-4/sp800-63b/authenticators/
