"""Threshold-calibration arithmetic is tested separately from heavy speech model loading."""
from __future__ import annotations

import importlib.util
from pathlib import Path


def _module():
    script = Path(__file__).resolve().parents[1] / "scripts" / "evaluate_voiceprints.py"
    spec = importlib.util.spec_from_file_location("eval_voiceprints", script)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_balanced_trials_threshold():
    m = _module()
    trials = [
        {"is_genuine": 1, "cosine_score": 0.90},
        {"is_genuine": 1, "cosine_score": 0.85},
        {"is_genuine": 0, "cosine_score": 0.20},
        {"is_genuine": 0, "cosine_score": 0.30},
    ]
    result = m.select_threshold(trials, target_far=0.0)
    assert result["false_accepts"] == 0
    assert result["false_rejects"] == 0
    assert m.metrics(trials, result["threshold"])["far"] == 0.0


def test_measured_tradeoff():
    m = _module()
    trials = [
        {"is_genuine": 1, "cosine_score": 0.45},
        {"is_genuine": 0, "cosine_score": 0.50},
    ]
    r = m.select_threshold(trials, target_far=0)
    assert r["false_accepts"] == 0
    assert r["false_rejects"] == 1
