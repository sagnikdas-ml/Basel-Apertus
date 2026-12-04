"""Calibrate speaker cosine threshold on calibration voices, evaluate on held-out test clips.

Folder: samples/<speaker_id>/{enroll_1.wav,enroll_2.wav,enroll_3.wav,calib_1.wav,test_1.wav}
This evaluates speaker similarity, NOT resistance to spoof attacks.
"""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

import numpy as np

from helbling_voice_api.voiceprint import ECAPAEmbedder, cosine, _normalized


def score_one(vector: np.ndarray, templates: list[np.ndarray]) -> float:
    return float(np.median([cosine(vector, x) for x in templates]))


def create_trials(clips: dict[str, dict], split: str):
    trials = []
    for actual_guest, files in clips.items():
        for recording, vector in files[split]:
            for claimed_guest, reference in clips.items():
                score = score_one(vector, reference["enroll"])
                trials.append({"actual_guest": actual_guest, "claimed_guest": claimed_guest,
                               "recording": str(recording), "is_genuine": int(actual_guest == claimed_guest),
                               "cosine_score": round(score, 6)})
    return trials


def metrics(trials: list[dict], threshold: float) -> dict:
    genuines = [x for x in trials if x["is_genuine"]]
    impostors = [x for x in trials if not x["is_genuine"]]
    fa = sum(x["cosine_score"] >= threshold for x in impostors)
    fr = sum(x["cosine_score"] < threshold for x in genuines)
    return {"threshold": round(threshold, 4),
            "false_accepts": fa, "impostor_trials": len(impostors),
            "far": fa / len(impostors) if impostors else None,
            "false_rejects": fr, "genuine_trials": len(genuines),
            "frr": fr / len(genuines) if genuines else None}


def select_threshold(trials: list[dict], target_far: float):
    # Tune only on the CALIB clips. It is NOT an estimate of operational FAR.
    candidates = sorted(set([-1.01, 1.01] + [round(float(x), 4) for x in np.linspace(-1, 1, 2001)]))
    valid = [m for t in candidates if (m := metrics(trials, t))["far"] is not None and m["far"] <= target_far]
    if not valid:
        raise ValueError("At least two separate enrolled speakers are necessary.")
    return min(valid, key=lambda m: (m["frr"], m["threshold"]))


def run(root: Path, target_far: float, output: Path):
    speaker_dirs = sorted(p for p in root.iterdir() if p.is_dir())
    if len(speaker_dirs) < 2:
        raise SystemExit("Need at least 2 different enrolled speakers, preferably many more.")
    encoder = ECAPAEmbedder()
    clips = {}
    for speaker_dir in speaker_dirs:
        parts = {}
        for split in ("enroll", "calib", "test"):
            paths = sorted(p for p in speaker_dir.glob(f"{split}_*") if p.is_file())
            need = 3 if split == "enroll" else 1
            if len(paths) < need:
                raise SystemExit(f"Missing {split} files for {speaker_dir.name}: need >= {need}.")
            values = [(p, _normalized(encoder.encode(p.read_bytes()))) for p in paths]
            parts[split] = [v for _, v in values] if split == "enroll" else values
        clips[speaker_dir.name] = parts
    calibration = create_trials(clips, "calib")
    tests = create_trials(clips, "test")
    calibrated = select_threshold(calibration, target_far)
    evaluation = metrics(tests, calibrated["threshold"])
    output.mkdir(parents=True, exist_ok=True)
    for filename, rows in (("calibration_trials.csv", calibration), ("heldout_trials.csv", tests)):
        with (output / filename).open("w", newline="") as file:
            writer = csv.DictWriter(file, fieldnames=rows[0].keys())
            writer.writeheader()
            writer.writerows(rows)
    report = {
        "model": ECAPAEmbedder.MODEL_ID,
        "speakers": len(clips),
        "target_calibration_far": target_far,
        "calibration_optimistic": calibrated,
        "heldout_recording_test": evaluation,
        "warning": "Small number of speakers/trials does not justify security-grade FAR claims. "
                   "Same speakers appear in calibrate/test; recordings are disjoint. "
                   "Replay, synthesized voice, and adversarial spoof attacks NOT evaluated.",
    }
    (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    print(f"Details saved to {output.resolve()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--samples", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("./evaluation_results"))
    parser.add_argument("--target-far", type=float, default=0.01)
    args = parser.parse_args()
    if not 0 <= args.target_far <= 1:
        parser.error("--target-far must be between 0 and 1")
    run(args.samples, args.target_far, args.output)
