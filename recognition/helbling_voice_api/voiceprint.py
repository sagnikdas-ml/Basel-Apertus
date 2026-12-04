"""Local speaker-similarity research prototype; never an access-control decision.

Audio is decoded in RAM; only a time-limited biometric embedding template is stored.
This is not spoof resistant and is NOT an authenticator for unlocking a room.
"""
from __future__ import annotations

import json
import math
import os
import sqlite3
import shutil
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
    executable = os.getenv("FFMPEG_EXECUTABLE") or shutil.which("ffmpeg")
    if not executable:
        try:
            import imageio_ffmpeg
            executable = imageio_ffmpeg.get_ffmpeg_exe()
        except (ImportError, RuntimeError) as exc:
            raise AudioError("Install FFmpeg or run bash recognition/setup_local.sh.") from exc
    command = [
        executable, "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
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
                    "Install speaker dependencies: bash recognition/setup_local.sh"
                ) from exc
            cache_dir = Path(os.getenv("VOICEPRINT_MODEL_CACHE", "./models/speechbrain-ecapa"))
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


class VoiceprintStore:
    def __init__(self, path: str):
        self.path = Path(path).expanduser().resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._db() as con:
            con.execute("""CREATE TABLE IF NOT EXISTS templates (
                guest_id TEXT PRIMARY KEY,
                vectors_json TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            )""")
        if os.name == "posix":
            os.chmod(self.path, 0o600)

    def _db(self):
        connection = sqlite3.connect(self.path, timeout=5.0)
        connection.execute("PRAGMA secure_delete=ON")
        return connection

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
                 review_band=0.08, min_cohort_margin=0.04, enroll_min_pair=0.35, strong_threshold=0.80, strong_margin=0.10):
        self.embedder = embedder
        self.store = store
        self.threshold = float(threshold)       # UNCALIBRATED heuristic. See README.
        self.review_band = float(review_band)
        self.min_cohort_margin = float(min_cohort_margin)
        self.enroll_min_pair = float(enroll_min_pair)
        self.strong_threshold = float(strong_threshold)
        self.strong_margin = float(strong_margin)
        if not all(math.isfinite(v) for v in [self.threshold, self.review_band, self.min_cohort_margin, self.enroll_min_pair, self.strong_threshold, self.strong_margin]):
            raise ValueError("Voice thresholds must be finite.")
        if not (0 <= self.threshold <= self.strong_threshold <= 1 and 0 <= self.strong_margin <= 2 and 0 <= self.min_cohort_margin <= self.strong_margin and 0 <= self.review_band <= 1 and -1 <= self.enroll_min_pair <= 1):
            raise ValueError("Invalid voice threshold configuration.")

    def enroll(self, guest_id: str, audios: list[bytes], ttl_hours=48) -> dict:
        self.store.purge_expired()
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
        self.store.purge_expired()
        if not (1 <= len(audios) <= 3):
            raise AudioError("Verify with 1–3 different utterances.")
        if len(set(audios)) != len(audios):
            raise AudioError("Do not submit duplicate recordings.")
        references = self.store.get(guest_id)
        if references is None:
            return {"guest_id": guest_id, "status": "review", "reason": "unknown_or_expired_guest",
                    "scores": [], "calibrated_probability": None, "authorizes_room_access": False, "strong_match": False, "policy_version": "ecapa-strong-v1"}
        refs_other = self.store.others(guest_id)
        scores = []
        margins = []
        for audio in audios:
            probe = _normalized(self.embedder.encode(audio))
            own_score = float(np.median([cosine(probe, ref) for ref in references]))
            scores.append(own_score)
            if refs_other:
                strongest_other = max(
                    float(np.median([cosine(probe, ref) for ref in templates]))
                    for templates in refs_other.values()
                )
                margins.append(own_score - strongest_other)
        if max(scores) < self.threshold - self.review_band:
            status, reason = "no_match", "all_scores_below_review_range"
        elif all(v >= self.threshold for v in scores) and (
                not margins or all(m >= self.min_cohort_margin for m in margins)):
            status, reason = "match", "all_samples_above_experimental_threshold"
        else:
            status, reason = "review", "uncertain_score_or_close_to_another_guest"
        return {
            "guest_id": guest_id,
            "status": status,
            "strong_match": status == "match" and all(v >= self.strong_threshold for v in scores) and (not margins or all(m >= self.strong_margin for m in margins)),
            "policy_version": "ecapa-strong-v1",
            "strong_threshold_experimental": self.strong_threshold,
            "strong_margin_experimental": self.strong_margin,
            "reason": reason,
            "scores": [round(s, 4) for s in scores],
            "cosine_threshold_experimental": self.threshold,
            "min_cohort_margin": round(min(margins), 4) if margins else None,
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
                VoiceprintStore(os.getenv("VOICEPRINT_DB", "./private_data/voiceprints.sqlite3")),
                threshold=float(os.getenv("VOICEPRINT_THRESHOLD", "0.55")),
                strong_threshold=float(os.getenv("VOICEPRINT_STRONG_THRESHOLD", "0.80")),
                strong_margin=float(os.getenv("VOICEPRINT_STRONG_MARGIN", "0.10")),
            )
    return _service_singleton
