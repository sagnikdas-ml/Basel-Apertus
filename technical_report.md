# Technical report — `project name`, `team name`

A deeper write-up than the README: what you built, how it works, and what the
numbers say.

- **Challenge partner:** Helbling
- **Challenge:** Apertus Identity Check - Can A Robot Verify Its Guest?
- **Event:** On-site Basel
- **Team:** `team name` — `member`, `member`, `member`
- **Demo:** `link to video`

## 1. Summary

The problem, your approach, and the headline result in one paragraph.

## 2. Architecture

Components, data flow, and where each one runs. Put diagrams in `docs/` and
reference them here.

### Target architecture (mandatory)

State which of the three architectures your project is deployable in, and how
it meets that constraint:

- **a) On-premise** — on the organisation's own infrastructure, under its own administration.
- **b) Air-gapped** — with no external network connection at runtime.
- **c) Sovereign Swiss cloud** — on a cloud platform operated in Switzerland, under Swiss jurisdiction, with Swiss data residency.

List any external dependencies, and separate build time from runtime.

## 3. Use of Apertus

- **Model:** `e.g. swiss-ai/Apertus-v1.5-8B`
- **How it is used:** inference | fine-tuning | evaluation | red-teaming | agents / tool use
- **Where it runs:** `local weights, hosted endpoint, ...`

Prompts, adapters, quantisation, serving stack — whatever a reader needs to
rebuild your setup.

## 4. Data

What you used, where it came from, and its licence. Flag anything personal or
non-redistributable, and keep it out of the repository (see `.gitignore`).
If data comes from human subjects or contains personal information, describe
how consent was obtained.

## 5. Limitations

Where it breaks, what you did not test, and known failure modes.

## 6. Reproducibility

### Auri frontend prototype

Requires Node.js 24+. Run `npm ci`, configure `.env` from `.env.example` on a fresh
checkout, then `npm run dev`. Vite serves port 5173 and proxies `/api` to loopback
port 3001. `npm run build` creates production assets; `npm start` serves frontend
and API. `npm test` runs the automated checks.

The retained architecture is microphone → ElevenLabs Scribe Realtime STT → Apertus
1.5 on Keera → ElevenLabs Flash TTS → Web Audio. The user requested reverting the
native-Apertus audio experiment. Its endpoint, recording worklet and helpers were
removed. The restored STT version was not relaunched or retested before commit,
per the user's request. Earlier STT live tests passed during development; this is
not a new post-restoration verification claim.

Automatic STT prioritizes English with German, French and Italian secondary
languages. Explicit selection narrows recognition. Swiss German uses German;
Romansh uses a documented German fallback. Unsupported scripts/language requests
are rejected, and the EU/Swiss policy also applies to Apertus and TTS. EU languages
unsupported by Flash use English voice output. The app shows live partial captions,
commits after a two-second pause, closes the mic during replies, resumes afterwards,
and shuts down capture after 30 silent seconds.

The hotel is Hotel Auri Basel. Auri handles reception and local Basel guidance,
with short spoken replies and a warm female voice. The generated human sprite
atlas and Framer Motion supply expressions, blinking, breathing and head tilts.
Web Audio analysis of the actual streamed PCM drives mouth poses; this is
amplitude/spectrum lip sync rather than phoneme-level alignment.

Verification first checks room number and last name, then passport, then card
suffix against one eligible synthetic record. A mismatch stops the flow immediately.
Only the proxy's final exact match authorizes a demo keycard. The model receives
approved questions or confirmed outcomes rather than the guest database. Private
answers are redacted from saved browser history. Stage tickets/action proofs are
single-use and expire after two minutes. Forms use the same stages.

Verified context contains first name, current stay status and observed times.
Changed identity clears verification. Repeated keycard requests ask what happened
to the prior card and require fresh verification for a replacement. Checked-out
guests cannot get cards. The CSV has 60 synthetic records with random passport-like
numbers; these are not real issued identities. Static knowledge matching is not
production identity assurance, and demo receipts do not control a physical lock.

Operational status and observed times persist in `.local/auri/hotel-state.json`;
redacted timestamped events go to `.local/auri/events.jsonl`. Both are Git-ignored
and denied by Vite. API keys, raw audio, passport values and card digits are not
logged. CSV dates are distinguished from observed check-in/out times. Operational
history persists across restart, while active verified sessions remain in memory
and expire after 24 hours or end on reload/restart/Start fresh.

Credentials are loaded server-side from `.env`; the browser receives only short-lived
STT tokens. Speech goes to ElevenLabs and conversation text to Keera. No on-premises,
air-gapped or sovereign-cloud compliance claim is made. Browser/device microphone
behavior, visual rendering, Android performance and 60 FPS remain device-QA items.
Broader challenge deliverables remain separate work.

## License

Creative Commons Attribution 4.0 (CC-BY-4.0). All HackApertus projects are open-sourced.

## References

- ElevenLabs realtime STT: https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/client-side-streaming
- ElevenLabs language options: https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/language-options
- Keera Gateway published API: https://gateway.keera.ch/openapi.json
- Basel Tourism sights: https://www.basel.com/en/places-of-interest
