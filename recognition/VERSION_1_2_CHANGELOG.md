# Recognition v1.2 — Staff enrollment visibility + scalable exact cohort search

**For local, consented research demonstrations only. Never authorize room access from voice.**

## UI
- `/guest`: voice-only research verification, with browser-local audio playback.
- `/admin`: staff enrollment (3 different recordings), deletion, staff-only list of enrolled IDs and SQLite storage path.
- `/`: ElevenLabs development STT/TTS, plus prominent navigation to `/guest` and `/admin`.

## Database and vector comparison
- Embeddings remain in one SQLite file: `recognition/private_data/voiceprints.sqlite3` by default.
- Three unit-normalized embeddings per guest, expiry timestamp; no audio saved by the backend.
- New staff API: `GET /api/voiceprint/guests` lists only metadata, `GET /api/voiceprint/info` shows database path, active guest count, cache size, decision policy.
- All enrolled speaker templates are loaded into a NumPy matrix on first cohort comparison, then reused. SQLite revision triggers invalidate the cache after enrollment/deletion, including changes made by other processes.
- Per-utterance comparison is **exact and vectorized** against all active other guests: same median cosine semantics as version 1.1, faster than looping over Python dictionaries.
- Relative `VOICEPRINT_DB` and model cache paths always resolve under `recognition/` regardless of shell working directory. Existing `.env` or `private_data/` are not overwritten by this overlay.
- Optional CLI: `python scripts/list_enrollments.py` prints only guest IDs, sample counts, and expiry; it never exports biometric vectors.

## Security and limitations
- The staff HTML page is an **internal diagnostic page**, not production authentication. Its API requests require a server-side service token; never publish that token in a public frontend.
- Guest demo API is loopback-only and must be enabled with `VOICEPRINT_LOCAL_GUEST_DEMO=1`, never in production.
- SQLite voiceprints are biometric personal data; file permissions and Git ignores are NOT sufficient for real sensitive-data deployment. Add encryption at rest, access controls and retention policies.
- Vectorized comparison is O(N x 192 x 3), not sublinear. Benchmark for very large populations; consider a vetted ANN index with exact reranking if necessary, with explicit false-acceptance analysis.
- The recognition policy and threshold remain experimental; no new claims about FAR/FRR, replay resistance, anti-spoofing, or noise immunity.
