"""No real speech weights downloaded: synthetic embedding vectors for deterministic tests."""
from __future__ import annotations

import numpy as np
import pytest
from fastapi.testclient import TestClient

from helbling_voice_api.app import app
from helbling_voice_api.voiceprint import AudioError, EnrollmentError, VoiceprintService, VoiceprintStore
from helbling_voice_api.voiceprint_api import get_service


class FakeEmbedder:
    def encode(self, audio: bytes):
        basis = np.zeros(24, dtype=np.float32)
        if audio.startswith(b"alice"):
            basis[0] = 1
        elif audio.startswith(b"bob"):
            basis[1] = 1
        elif audio.startswith(b"charlie"):
            basis[2] = 1
        elif audio.startswith(b"ambiguous"):
            basis[0], basis[1] = 0.6, 0.8
        else:
            raise AudioError("Fake fixture cannot decode.")
        basis[5] = (sum(audio) % 5) * 0.002
        return basis


@pytest.fixture
def voice_service(tmp_path):
    return VoiceprintService(FakeEmbedder(), VoiceprintStore(str(tmp_path / "tests.sqlite3")))


def test_enrollment_requires_three_unique(voice_service):
    with pytest.raises(EnrollmentError):
        voice_service.enroll("alice", [b"alice_1"])
    with pytest.raises(EnrollmentError):
        voice_service.enroll("alice", [b"alice_1"] * 3)
    r = voice_service.enroll("alice", [b"alice_1", b"alice_2", b"alice_3"])
    assert r["status"] == "enrolled" and r["samples"] == 3


def test_genuine_and_impostor(voice_service):
    voice_service.enroll("alice", [b"alice_1", b"alice_2", b"alice_3"])
    voice_service.enroll("bob", [b"bob_1", b"bob_2", b"bob_3"])
    genuine = voice_service.verify("alice", [b"alice_test_1", b"alice_test_2"])
    fake = voice_service.verify("alice", [b"bob_test_1"])
    assert genuine["status"] == "match"
    assert fake["status"] == "no_match"
    assert genuine["authorizes_room_access"] is False
    assert genuine["calibrated_probability"] is None
    assert voice_service.verify("missing", [b"alice_test_1"])["status"] == "review"


def test_ambiguity_and_duplicate(voice_service):
    voice_service.enroll("alice", [b"alice_1", b"alice_2", b"alice_3"])
    voice_service.enroll("bob", [b"bob_1", b"bob_2", b"bob_3"])
    assert voice_service.verify("alice", [b"ambiguous_test"])["status"] != "match"
    with pytest.raises(AudioError):
        voice_service.verify("alice", [b"alice_test", b"alice_test"])


def test_delete(voice_service):
    voice_service.enroll("alice", [b"alice_1", b"alice_2", b"alice_3"])
    assert voice_service.store.delete("alice")
    assert voice_service.verify("alice", [b"alice_test"])["status"] == "review"


def test_api_auth_and_file_protocol(voice_service, monkeypatch):
    monkeypatch.setenv("VOICEPRINT_SERVICE_TOKEN", "very-long-test-secret-for-local-use-only")
    app.dependency_overrides[get_service] = lambda: voice_service
    try:
        with TestClient(app) as client:
            denied = client.post("/api/voiceprint/enroll", data={"guest_id": "alice"}, files={"files": ("test.wav", b"alice_1", "audio/wav")})
            assert denied.status_code == 401
            headers = {"X-Voice-Service-Token": "very-long-test-secret-for-local-use-only"}
            files = [("files", (f"{i}.wav", f"alice_{i}".encode(), "audio/wav")) for i in (1, 2, 3)]
            enrolled = client.post("/api/voiceprint/enroll", headers=headers, data={"guest_id": "alice"}, files=files)
            assert enrolled.status_code == 200, enrolled.text
            trial = client.post("/api/voiceprint/verify", headers=headers, data={"guest_id": "alice"},
                                files={"files": ("t.wav", b"alice_verify", "audio/wav")})
            assert trial.status_code == 200, trial.text
            assert trial.json()["status"] == "match"
            invalid = client.post("/api/voiceprint/verify", headers=headers, data={"guest_id": "../bad"},
                                  files={"files": ("t.wav", b"alice_verify", "audio/wav")})
            assert invalid.status_code == 422
            deleted = client.delete("/api/voiceprint/enroll/alice", headers=headers)
            assert deleted.status_code == 200 and deleted.json()["deleted"]
    finally:
        app.dependency_overrides.clear()


def test_api_no_service_token_configured(voice_service, monkeypatch):
    monkeypatch.delenv("VOICEPRINT_SERVICE_TOKEN", raising=False)
    app.dependency_overrides[get_service] = lambda: voice_service
    try:
        with TestClient(app) as client:
            response = client.post("/api/voiceprint/verify", data={"guest_id": "alice"},
                                   files={"files": ("t.wav", b"alice_1", "audio/wav")})
            assert response.status_code == 503
    finally:
        app.dependency_overrides.clear()


def test_demo_route_and_openapi():
    with TestClient(app) as client:
        page = client.get("/voiceprint")
        assert page.status_code == 200 and "Speaker Verification" in page.text
        paths = client.get("/openapi.json").json()["paths"]
        assert "/api/voiceprint/enroll" in paths
        assert "/api/voiceprint/verify" in paths
