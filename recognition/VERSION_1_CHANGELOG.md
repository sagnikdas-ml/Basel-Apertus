# Version 1 research interface (after `version 0`)

## What changed

- `/guest`: guest-oriented recording and local similarity check. No admin token, no enrollment, no deletion.
- `/admin`: separate staff lab for enrollment, deletion, and inspection of research scores.
- `/voiceprint` redirects to `/guest` for backward compatibility.
- `/api/local-demo/verify`: local-only, rate-capped demonstration API. Disabled unless `VOICEPRINT_LOCAL_GUEST_DEMO=1`. NEVER route public Internet, robot, or real guest traffic here.
- An experimental `VOICEPRINT_DECISION_POLICY=consensus` option compares median and agreement of scores, while `strict` remains the default until real held-out results justify changes.
- New tests for roles, guest endpoint guardrails, and alternative aggregation.
- Existing ElevenLabs speech APIs, private speaker APIs, and database formats remain intact.

## Known limitations

- The local demo verification API is not a secure authenticated guest service. Its `guest_id` is user-supplied.
- Staff demo relies on a static backend token and is not a real staff login.
- No calibrated recognition probabilities or guarantees in noise. No anti-spoofing (replay, synthetic speech).
- Neither voice similarity nor this demo grants room-key access.
- Live model inference and visual browser preview were not available in the build environment; offline tests and JavaScript syntax checks passed.

## Safe run after extract

```bash
cd ~/Documents/Basel-Apertus/recognition
source .venv/bin/activate
PYTEST_DISABLE_PLUGIN_AUTOLOAD=1 python -m pytest -q
VOICEPRINT_LOCAL_GUEST_DEMO=1 python -m uvicorn helbling_voice_api.app:app --host 127.0.0.1 --port 8002
```

Open `http://127.0.0.1:8002/guest` and `http://127.0.0.1:8002/admin`.
For real service-to-service integration, use the existing private `/api/voiceprint/*` endpoints protected by a server-side token, and disable the local demo flag.
