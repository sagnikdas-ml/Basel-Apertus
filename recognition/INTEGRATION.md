# Team integration (recognition module)

Run this service independently on port `8001`; it does not require modifying Muhid or Sagnik's code before the API contract is agreed.

| Use case | Route | Payload | Return |
| --- | --- | --- | --- |
| STT | `POST /api/voice/stt` | multipart `file` + optional `language_code` | JSON `text`, `language_code` |
| TTS | `POST /api/voice/tts` | JSON `{"text":"...","language_code":"en"}` | `audio/mpeg` binary |
| Enroll | `POST /api/voiceprint/enroll` | multipart `guest_id`, 3 `files`; internal token header | status `enrolled`, expiry |
| Verify | `POST /api/voiceprint/verify` | multipart `guest_id`, 1–3 `files`; internal token header | `status`, `scores`, **no access authorization** |
| Delete | `DELETE /api/voiceprint/enroll/{guest_id}` | internal token | deleted flag |

Only Muhid's backend should call voiceprint routes in a deployed app; keep the service token private. Sagnik's frontend calls Muhid's authenticated backend or uses the localhost demos exclusively during development. Network calls to ElevenLabs are restricted to development test audio, not real guest/biometric records. Model weights and voiceprint data stay local.

## How version 0 compares with Muhid's demo

Muhid's shared script uses one averaged enrollment embedding and a single cosine threshold to produce a simulated `AUTHORIZE KEY` boolean. This module stores three separate reference embeddings, uses robust median template comparison, checks competitors' similarity margins, supports multi-sample review, and **never** returns key authorization. Both are ECAPA-TDNN exploratory speaker-similarity implementations; neither provides liveness detection or a calibrated false-accept rate.

## Compatibility notes

Do not merge `requirements.txt` into the team's root requirements blindly. This voice service pins SpeechBrain and a CPU PyTorch installation (via `install_speaker.sh`) and is designed for its **own virtual environment**. No embedding, model, media, `.env`, or secret is included in the Git package. If running on a different host, change host/private-network routing as appropriate; never expose the experimental biometric API publicly.


## UI role separation

The public-facing demo (`/guest`) is LOCALHOST-ONLY and does not transmit any privileged token. All enrollment/deletion functionality stays in the staff diagnostics (`/admin`). This is UI separation for a hackathon, not authentication of real hotel staff.

For a real guest-facing frontend, do not call `/api/local-demo/verify`. Instead, let the hotel FastAPI backend authenticate the session, resolve a booking-bound guest identifier, enforce rate limits, and call the private voiceprint service using the secret in its own environment. Authorization for a room key must be independent of voice similarity.
