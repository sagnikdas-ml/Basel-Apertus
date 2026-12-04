"""Local speaker-similarity research prototype; never an access-control decision.

Audio is decoded in RAM; only a time-limited biometric embedding template is stored.
This is not spoof resistant and is NOT an authenticator for unlocking a room.
"""
from __future__ import annotations

import json
import math
import os
import sqlite3
import subprocess
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np


class AudioError(ValueError):
    pass


class EnrollmentError(ValueError):
    pass


def _normalized(vec: np.ndarray) -> np.ndarray:
    data = np.asarray(vec, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(data))
    if data.size < 16 or not np.all(np.isfinite(data)) or norm < 1e-8:
        raise AudioError("Speaker model produced an invalid embedding.")
    return data / norm


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.clip(np.dot(_normalized(a), _normalized(b)), -1.0, 1.0))


def decode_audio(audio: bytes) -> np.ndarray:
    """Convert WAV/MP3/M4A/WebM to 16-kHz mono PCM via local ffmpeg.

    FFmpeg is a local open-source subprocess: no audio leaves the machine.
    A 13-s decode cap prevents CPU and memory denial of service.
    """
    if not audio or len(audio) > 8 * 1024 * 1024:
        raise AudioError("Audio must be nonempty and at most 8 MB.")
    command = [
        "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
        "-i", "pipe:0", "-vn", "-sn", "-dn", "-t", "13", "-ac", "1",
        "-ar", "16000", "-acodec", "pcm_s16le", "-f", "s16le", "pipe:1",
    ]
    try:
        done = subprocess.run(command, input=audio, capture_output=True, timeout=25, check=False)
    except FileNotFoundError as exc:
        raise AudioError("ffmpeg not found. Install it with: sudo apt install ffmpeg") from exc
    except subprocess.TimeoutExpired as exc:
        raise AudioError("Audio decoding timed out.") from exc
    if done.returncode != 0:
        raise AudioError("Unable to decode audio. Upload a valid WAV, MP3, M4A or WebM file.")
    raw = np.frombuffer(done.stdout, dtype="<i2").astype(np.float32) / 32768.0
    duration = len(raw) / 16000
    if duration < 2.5 or duration > 12:
        raise AudioError("Speak for 2.5–12 seconds (not shorter or longer).")
    rms = float(np.sqrt(np.mean(np.square(raw))))
    clipped = float(np.mean(np.abs(raw) > 0.995))
    if rms < 0.004:
        raise AudioError("Audio too quiet; use a microphone and speak clearly.")
    if clipped > 0.05:
        raise AudioError("Audio is heavily clipped; lower microphone gain.")
    # Mild amplitude normalization only, not an SNR guarantee.
    return raw


class ECAPAEmbedder:
    MODEL_ID = "speechbrain/spkrec-ecapa-voxceleb"

    def __init__(self):
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        if self._model is None:
            try:
                import torch  # noqa: F401
                from speechbrain.inference.speaker import EncoderClassifier
            except ImportError as exc:
                raise RuntimeError(
                    "Install optional speaker dependencies: bash install_speaker.sh"
                ) from exc
            cache_dir = _project_path(os.getenv("VOICEPRINT_MODEL_CACHE", "models/speechbrain-ecapa"))
            cache_dir.mkdir(parents=True, exist_ok=True)
            self._model = EncoderClassifier.from_hparams(
                source=self.MODEL_ID,
                savedir=str(cache_dir),
                run_opts={"device": "cpu"},
            )
        return self._model

    def encode(self, audio: bytes) -> np.ndarray:
        waveform = decode_audio(audio)
        import torch
        with self._lock, torch.inference_mode():
            model = self._load()
            signal = torch.from_numpy(waveform).unsqueeze(0)
            return _normalized(model.encode_batch(signal, normalize=False).cpu().numpy())


def _project_path(value: str) -> Path:
    """Anchor relative configured paths to recognition/, never the shell working dir."""
    candidate = Path(value).expanduser()
    return (candidate if candidate.is_absolute()
            else Path(__file__).resolve().parent.parent / candidate).resolve()


class VoiceprintStore:
    def __init__(self, path: str):
        self.path = Path(path).expanduser().resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # SQLite is the source of truth. This revision counter keeps a NumPy
        # read cache synchronized even when another worker changes the database.
        self._cache_lock = threading.RLock()
        self._cache_revision = -1
        self._cache_ids: tuple[str, ...] = ()
        self._cache_matrix = np.empty((0, 0, 0), dtype=np.float32)
        self._cache_expiry = np.empty((0,), dtype=np.int64)
        with self._db() as con:
            con.execute("""CREATE TABLE IF NOT EXISTS templates (
                guest_id TEXT PRIMARY KEY,
                vectors_json TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            )""")
            con.execute("CREATE INDEX IF NOT EXISTS idx_templates_expiry ON templates(expires_at)")
            con.execute("""CREATE TABLE IF NOT EXISTS store_meta (
                key TEXT PRIMARY KEY, revision INTEGER NOT NULL
            )""")
            con.execute("INSERT OR IGNORE INTO store_meta(key,revision) VALUES('templates',0)")
            for event in ('INSERT', 'UPDATE', 'DELETE'):
                con.execute(f"""CREATE TRIGGER IF NOT EXISTS templates_rev_{event.lower()}
                    AFTER {event} ON templates BEGIN
                    UPDATE store_meta SET revision=revision+1 WHERE key='templates';
                END""")
        if os.name == "posix":
            os.chmod(self.path, 0o600)

    def _db(self):
        return sqlite3.connect(self.path, timeout=5.0)

    def put(self, guest_id: str, vectors: list[np.ndarray], ttl_hours: int = 48):
        expiry = int((datetime.now(timezone.utc) + timedelta(hours=ttl_hours)).timestamp())
        values = json.dumps([_normalized(v).tolist() for v in vectors])
        with self._db() as con:
            con.execute("REPLACE INTO templates(guest_id,vectors_json,expires_at) VALUES(?,?,?)",
                        (guest_id, values, expiry))
        return expiry

    def get(self, guest_id: str) -> list[np.ndarray] | None:
        with self._db() as con:
            row = con.execute("SELECT vectors_json, expires_at FROM templates WHERE guest_id=?",
                              (guest_id,)).fetchone()
        if not row or row[1] <= int(datetime.now(timezone.utc).timestamp()):
            return None
        return [_normalized(np.asarray(x, dtype=np.float32)) for x in json.loads(row[0])]

    def list_profiles(self) -> list[dict]:
        """Staff metadata only: no raw vectors or audio leave storage."""
        now = int(datetime.now(timezone.utc).timestamp())
        with self._db() as con:
            rows = con.execute(
                "SELECT guest_id,vectors_json,expires_at FROM templates "
                "WHERE expires_at>? ORDER BY guest_id", (now,)
            ).fetchall()
        return [{"guest_id": gid, "samples": len(json.loads(raw)),
                 "expires_at_utc": datetime.fromtimestamp(expiry, timezone.utc).isoformat()}
                for gid, raw, expiry in rows]

    def _snapshot(self) -> tuple[tuple[str, ...], np.ndarray, np.ndarray]:
        """Revision-checked NumPy cache: exact, vectorized cohort comparisons.

        Rebuild only when enrollment/delete changes. The metadata revision is
        updated by SQLite triggers, so changes from other processes are seen.
        Expired entries are masked at query time, without a full rebuild.
        """
        with self._cache_lock:
            with self._db() as con:
                revision = con.execute(
                    "SELECT revision FROM store_meta WHERE key='templates'"
                ).fetchone()[0]
                if revision != self._cache_revision:
                    rows = con.execute(
                        "SELECT guest_id,vectors_json,expires_at FROM templates ORDER BY guest_id"
                    ).fetchall()
                    ids, vectors, expiry = [], [], []
                    dim = None
                    for gid, raw, exp in rows:
                        arr = np.stack([_normalized(np.array(v, dtype=np.float32))
                                        for v in json.loads(raw)])
                        if dim is None:
                            dim = arr.shape
                        if arr.shape != dim:
                            # No corrupt or mismatched vectors may enter the index.
                            raise AudioError('Voiceprint database contains inconsistent embedding dimensions.')
                        ids.append(gid)
                        vectors.append(arr)
                        expiry.append(exp)
                    self._cache_ids = tuple(ids)
                    self._cache_matrix = (np.stack(vectors) if vectors
                                          else np.empty((0, 0, 0), dtype=np.float32))
                    self._cache_expiry = np.asarray(expiry, dtype=np.int64)
                    self._cache_revision = revision
            return self._cache_ids, self._cache_matrix, self._cache_expiry

    def strongest_competitor(self, probe: np.ndarray, exclude_guest_id: str) -> tuple[str, float] | None:
        """Find the strongest other enrolled guest, EXACTLY, via vectorized NumPy.

        Cost O(number_of_enrolled_guests * samples_per_guest * embedding_size),
        but computed in optimized NumPy over RAM-resident unit vectors, rather
        than parsing all SQLite JSON and looping over guests on every request.
        No approximate indexing: cohort-margin decision semantics stay intact.
        """
        probe = _normalized(probe)
        ids, vectors, expiries = self._snapshot()
        if not ids:
            return None
        eligible = ((expiries > int(datetime.now(timezone.utc).timestamp())) &
                    (np.asarray(ids) != exclude_guest_id))
        if not np.any(eligible):
            return None
        relevant = vectors[eligible]
        # Equivalent to median([cosine(probe, ref) for ref in guest_refs])
        # with the same normalized reference vectors.
        scores = np.clip(np.einsum('nkd,d->nk', relevant, probe), -1.0, 1.0)
        medians = np.median(scores, axis=1)
        highest = int(np.argmax(medians))
        return str(np.asarray(ids)[eligible][highest]), float(medians[highest])

    def index_info(self) -> dict:
        ids, vectors, expiries = self._snapshot()
        active = expiries > int(datetime.now(timezone.utc).timestamp())
        return {"database_path": str(self.path), "storage": "SQLite (one row per guest)",
                "index": "revision-aware in-memory NumPy matrix; exact comparisons",
                "enrolled_guests": int(np.sum(active)),
                "enrollment_vectors": int(np.sum(active) * (vectors.shape[1] if vectors.ndim == 3 else 0)),
                "index_size_bytes": int(vectors.nbytes),
                "raw_audio_stored": False}

    def others(self, exclude_guest_id: str) -> dict[str, list[np.ndarray]]:
        now = int(datetime.now(timezone.utc).timestamp())
        with self._db() as con:
            rows = con.execute("SELECT guest_id,vectors_json FROM templates WHERE guest_id<>? AND expires_at>?",
                               (exclude_guest_id, now)).fetchall()
        return {name: [_normalized(np.array(x, dtype=np.float32)) for x in json.loads(raw)]
                for name, raw in rows}

    def delete(self, guest_id: str) -> bool:
        with self._db() as con:
            cur = con.execute("DELETE FROM templates WHERE guest_id=?", (guest_id,))
        return cur.rowcount > 0

    def purge_expired(self):
        now = int(datetime.now(timezone.utc).timestamp())
        with self._db() as con:
            con.execute("DELETE FROM templates WHERE expires_at<=?", (now,))


class VoiceprintService:
    """Scores audio against claimed identity. Results are research-only, NOT authorization."""

    def __init__(self, embedder, store: VoiceprintStore, threshold=0.55,
                 review_band=0.08, min_cohort_margin=0.04, enroll_min_pair=0.35, decision_policy="strict"):
        self.embedder = embedder
        self.store = store
        self.threshold = float(threshold)       # UNCALIBRATED heuristic. See README.
        self.review_band = float(review_band)
        self.min_cohort_margin = float(min_cohort_margin)
        self.enroll_min_pair = float(enroll_min_pair)
        if decision_policy not in {"strict", "consensus"}:
            raise ValueError("decision_policy must be strict or consensus")
        self.decision_policy = decision_policy

    def enroll(self, guest_id: str, audios: list[bytes], ttl_hours=48) -> dict:
        if len(audios) != 3:
            raise EnrollmentError("Enroll using exactly 3 DIFFERENT spoken samples.")
        if len(set(audios)) != 3:
            raise EnrollmentError("Record 3 different utterances, not copies of the same file.")
        vectors = [_normalized(self.embedder.encode(data)) for data in audios]
        pairs = [cosine(vectors[i], vectors[j]) for i, j in ((0, 1), (0, 2), (1, 2))]
        if min(pairs) < self.enroll_min_pair:
            raise EnrollmentError("Enrollment samples disagree; retry in a quiet space with one person.")
        expiry = self.store.put(guest_id, vectors, ttl_hours=ttl_hours)
        return {
            "guest_id": guest_id, "status": "enrolled", "samples": 3,
            "min_enrollment_similarity": round(min(pairs), 4),
            "expires_at_utc": datetime.fromtimestamp(expiry, timezone.utc).isoformat(),
            "warning": "Speaker embeddings are sensitive biometric data, not a security credential.",
        }

    def verify(self, guest_id: str, audios: list[bytes]) -> dict:
        if not (1 <= len(audios) <= 3):
            raise AudioError("Verify with 1–3 different utterances.")
        if len(set(audios)) != len(audios):
            raise AudioError("Do not submit duplicate recordings.")
        references = self.store.get(guest_id)
        if references is None:
            return {"guest_id": guest_id, "status": "review", "reason": "unknown_or_expired_guest",
                    "scores": [], "calibrated_probability": None, "authorizes_room_access": False}
        # Load references once; for each live utterance the exact cohort
        # comparison uses a revision-aware NumPy matrix, never a Python loop.
        reference_matrix = np.stack(references)
        scores = []
        margins = []
        competitor_ids = []
        for audio in audios:
            probe = _normalized(self.embedder.encode(audio))
            own_score = float(np.median(np.clip(reference_matrix @ probe, -1.0, 1.0)))
            scores.append(own_score)
            competitor = self.store.strongest_competitor(probe, guest_id)
            if competitor is not None:
                competitor_id, strongest_other = competitor
                competitor_ids.append(competitor_id)
                margins.append(own_score - strongest_other)
        # Robust *research* diagnostic: median/2-of-3 avoids one outlier veto.
        # NOT a calibrated posterior or secure authorization method.
        median_score = float(np.median(scores))
        passing = sum(s >= self.threshold for s in scores)
        needed = (2 * len(scores) + 2) // 3   # 1/1, 2/2, 2/3
        margin_ok = not margins or float(np.median(margins)) >= self.min_cohort_margin
        strong_contradiction = min(scores) < self.threshold - self.review_band
        consensus_ok = (passing >= needed and median_score >= self.threshold
                        and margin_ok and not strong_contradiction)
        strict_ok = all(v >= self.threshold for v in scores) and (
            not margins or all(m >= self.min_cohort_margin for m in margins)
        )
        if max(scores) < self.threshold - self.review_band:
            status, reason = "no_match", "all_scores_below_review_range"
        elif (strict_ok if self.decision_policy == "strict" else consensus_ok):
            status, reason = "match", "experimental_policy_passed"
        else:
            status, reason = "review", "uncertain_score_or_close_to_another_guest"
        return {
            "guest_id": guest_id,
            "status": status,
            "reason": reason,
            "scores": [round(s, 4) for s in scores],
            "median_score": round(median_score, 4),
            "passes_absolute_threshold": passing,
            "sample_count": len(scores),
            "decision_policy": self.decision_policy,
            "consensus_diagnostic": ("pass" if consensus_ok else "review"),
            "cosine_threshold_experimental": self.threshold,
            "min_cohort_margin": round(min(margins), 4) if margins else None,
            "closest_competing_guest_ids": sorted(set(competitor_ids)),  # STAFF endpoint only
            "calibrated_probability": None,
            "authorizes_room_access": False,
            "warning": "EXPERIMENTAL speaker similarity; vulnerable to replay/voice cloning."
        }


_service_singleton: VoiceprintService | None = None
_service_lock = threading.Lock()


def get_local_service() -> VoiceprintService:
    global _service_singleton
    with _service_lock:
        if _service_singleton is None:
            _service_singleton = VoiceprintService(
                ECAPAEmbedder(),
                VoiceprintStore(str(_project_path(
                    os.getenv("VOICEPRINT_DB", "private_data/voiceprints.sqlite3")
                ))),
                threshold=float(os.getenv("VOICEPRINT_THRESHOLD", "0.55")),
                decision_policy=os.getenv("VOICEPRINT_DECISION_POLICY", "strict"),
            )
    return _service_singleton
