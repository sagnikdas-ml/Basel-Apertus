"""Local ECAPA-TDNN hotel-key demo. Use authorised test recordings only.

The key decision is simulated. Voice similarity alone is not secure access
control. No audio or voice embeddings are sent to an API or written by this app.
Only the simulated decision is sent to Apertus for a guest-facing response.
"""

import argparse
import getpass
import os
import urllib.request
from dataclasses import dataclass
import json
import math
from pathlib import Path
import time


@dataclass(frozen=True)
class KeyDecision:
    cosine_similarity: float
    threshold: float

    @property
    def key_authorized(self):
        # Use the unrounded score; fail closed on invalid scores.
        return (math.isfinite(self.cosine_similarity)
                and -1 <= self.cosine_similarity <= 1
                and math.isfinite(self.threshold) and -1 <= self.threshold <= 1
                and self.cosine_similarity > self.threshold)

    def as_dict(self):
        return {
            "cosine_similarity": round(self.cosine_similarity, 4),
            "threshold": self.threshold,
            "key_authorized": self.key_authorized,
            "decision": "AUTHORIZE KEY" if self.key_authorized else "DENY KEY",
        }


class ApertusConcierge:
    """Verbalize the decision; cannot change it or control a lock."""

    BASE_URL = "https://gateway.keera.ch/api/v1"
    MODEL = "apertus-v1-5-70b"

    def respond(self, decision):
        # Keep the original wording as a local fallback if the API fails.
        options = (
            ["Your voice matched in this demo. Your test key is authorized.",
             "The demo voice check passed. Your test key is ready."]
            if decision.key_authorized else
            ["The voice check did not pass. Please contact reception for assistance.",
             "I cannot authorize your test key. Please contact reception."]
        )
        try:
            key = os.getenv("KEERA_API_KEY") or getpass.getpass("Keera API key: ").strip()
            if not key:
                raise ValueError("Missing Keera API key.")
            payload = {"model": self.MODEL, "temperature": 0, "max_tokens": 100,
                       "messages": [
                           {"role": "system", "content": "You are a hotel concierge in a simulated key authorization demo. The decision is final. Respond naturally and briefly to the guest based on the decision. Do not contradict or change the decision."},
                           {"role": "user", "content": json.dumps({
                               "decision": "authorize" if decision.key_authorized else "deny",
                               # "permitted_responses": options,
                           })}
                       ]}
            request = urllib.request.Request(
                self.BASE_URL + "/chat/completions",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Authorization": "Bearer " + key,
                         "Content-Type": "application/json",
                         "User-Agent": "BaselHackathon/1.0"}, method="POST")
            with urllib.request.urlopen(request, timeout=60) as response:
                text = json.load(response)["choices"][0]["message"]["content"].strip()
            # if text not in options:
            #     raise ValueError("Apertus returned wording outside the permitted responses.")
            return text, "apertus"
        except Exception as exc:
            # A gateway error must not alter the local decision.
            return options[0], f"local_fallback ({type(exc).__name__})"


class SpeakerAuthenticator:
    MODEL = "speechbrain/spkrec-ecapa-voxceleb"

    def __init__(self, threshold=0.5):
        import torch
        import soundfile as sf
        from speechbrain.inference.speaker import SpeakerRecognition
        from speechbrain.utils.fetching import LocalStrategy

        if not math.isfinite(threshold) or not -1 <= threshold <= 1:
            raise ValueError("Threshold must be between -1 and 1.")
        self.torch = torch
        self.sf = sf
        self.threshold = threshold
        self.model = SpeakerRecognition.from_hparams(
            source=self.MODEL,
            savedir="pretrained_models/spkrec-ecapa-voxceleb",
            run_opts={"device": "cpu"},
            local_strategy=LocalStrategy.COPY,  # Windows compatibility
        )
        self.reference = None  # Enrolment template exists only in RAM.

    def embedding(self, filename):
        if filename is None:
            # Record directly into RAM; no temporary audio file.
            import sounddevice as sd
            rate = int(sd.query_devices(kind="input")["default_samplerate"])
            seconds = 6
            input(f"Press Enter to record {seconds} seconds of speech...")
            print("Recording...", flush=True)
            samples = sd.rec(seconds * rate, samplerate=rate, channels=1, dtype="float32")
            sd.wait()
            print("Recording complete.")
        else:
            path = Path(filename).resolve(strict=True)
            if path.suffix.lower() not in {".wav", ".mp3"}:
                raise ValueError("Use WAV or MP3 audio.")
            # Bypass SpeechBrain's path parser on Windows.
            samples, rate = self.sf.read(str(path), dtype="float32", always_2d=True)
        audio = self.model.audio_normalizer(self.torch.from_numpy(samples), rate)
        if (audio.ndim != 1 or audio.numel() < 16000
                or not self.torch.isfinite(audio).all()
                or audio.abs().max().item() < 1e-6):
            raise ValueError("Use at least one second of valid, non-silent audio.")
        with self.torch.inference_mode():
            vector = self.model.encode_batch(audio.unsqueeze(0), normalize=False).flatten()
            return self.unit_vector(vector)

    def unit_vector(self, vector):
        norm = vector.norm().item()
        if not self.torch.isfinite(vector).all() or not math.isfinite(norm) or norm <= 1e-8:
            raise ValueError("Invalid speaker embedding.")
        return vector / norm

    def enroll(self, filenames):
        # Average normalized embeddings if several trusted recordings are given.
        self.reference = None
        vectors = [self.embedding(filename) for filename in filenames]
        self.reference = self.unit_vector(self.torch.stack(vectors).mean(dim=0))

    def authenticate(self, filename):
        if self.reference is None:
            raise ValueError("Enroll a reference voice first.")
        live = self.embedding(filename)
        similarity = self.torch.dot(self.reference, live).item()
        if not math.isfinite(similarity):
            raise ValueError("Invalid similarity score.")
        similarity = max(-1.0, min(1.0, similarity))
        return KeyDecision(similarity, self.threshold)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", nargs="?", help="Trusted enrolment recording")
    parser.add_argument("live", nargs="?", help="Current guest recording")
    parser.add_argument("--mic", action="store_true",
                        help="Record enrolment and guest audio using the microphone")
    parser.add_argument("--threshold", type=float, default=0.5,
                        help="Experimental similarity cutoff (default: 0.5)")
    parser.add_argument("--reference-extra", action="append", default=[],
                        help="Additional enrolment recording; repeat as needed")
    # Accept the previous command-line flag, although TDNN is now the only backend.
    parser.add_argument("--tdnn-only", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.mic and (args.reference is not None or args.live is not None):
        parser.error("Use --mic without positional audio files.")
    if not args.mic and (args.reference is None or args.live is None):
        parser.error("Provide reference and live audio files, or use --mic.")
    start = time.monotonic()
    try:
        refs = [args.reference, *args.reference_extra]
        paths = [Path(p).resolve(strict=True) if p is not None else None for p in refs]
        live = None if args.mic else Path(args.live).resolve(strict=True)
        if (live is not None and live in paths) or len(paths) != len(set(paths)):
            raise ValueError("Use separate, distinct enrolment and test recordings.")
        authenticator = SpeakerAuthenticator(args.threshold)
        if args.mic:
            print("Enrolment: trusted guest speaks first.")
        authenticator.enroll(paths)
        if args.mic:
            print("Verification: current guest speaks now.")
        decision = authenticator.authenticate(live)
        answer, source = ApertusConcierge().respond(decision)
        output = {"mode": "simulated_key_decision", "model": authenticator.MODEL,
                  "reference_count": len(refs), **decision.as_dict(),
                  "apertus_model": ApertusConcierge.MODEL,
                  "response_source": source, "response": answer,
                  "elapsed_seconds": round(time.monotonic() - start, 2)}
        print(json.dumps(output, indent=2, allow_nan=False))
        return 0
    except Exception as exc:
        # No valid evidence means no simulated key authorization.
        print(json.dumps({"mode": "simulated_key_decision", "key_authorized": False,
                          "decision": "DENY KEY", "error": str(exc)}, indent=2))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
