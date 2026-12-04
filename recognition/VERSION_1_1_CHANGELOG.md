# Version 1.1 — Local browser audio sample preview

**Unchanged:** private speaker API, SQLite biometric store, scoring rules, ElevenLabs endpoints, and guest demo guardrails.

**Added:** in-browser audio playback and per-sample deletion for guest voice check, staff enrollment, and staff verification; guest support for 1–3 audio clips; explicit explanation of comparison to three enrolled embeddings under the claimed ID; role-separated UI.

**Privacy:** raw browser audio stays in the current tab only until submitted, removed, refreshed or closed. The local backend processes submitted recordings and does not write raw audio to disk. Voiceprint embeddings remain sensitive biometric data in SQLite with a default 48-hour expiry.

**Research limitations:** no calibrated FAR/FRR, no anti-spoofing, no independent access credential, and no legitimate room-key authorization.
