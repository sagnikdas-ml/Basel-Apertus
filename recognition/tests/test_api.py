"""Offline route tests: ElevenLabs is represented by an HTTP MockTransport."""
from __future__ import annotations

import asyncio
import json
import os

import httpx
import pytest
from fastapi.testclient import TestClient

from helbling_voice_api.app import app, get_provider
from helbling_voice_api.provider import ElevenLabsVoiceProvider, VoiceConfig


@pytest.fixture
def mock_upstream():
    calls = []

    def handler(req: httpx.Request):
        calls.append(req)
        assert req.headers["xi-api-key"] == "test_key_only"
        if req.url.path == "/v1/speech-to-text":
            assert req.method == "POST"
            content = req.content.decode("latin1")
            assert 'name="model_id"' in content
            assert "scribe_v3" in content
            assert 'name="file"; filename="guest.wav"' in content
            return httpx.Response(200, json={"text":"My key stopped working", "language_code":"en", "language_probability":0.99, "words":[{"speaker_id":"speaker_0"}]})
        if req.url.path.startswith("/v1/text-to-speech/"):
            assert req.method == "POST"
            assert req.url.params["output_format"] == "mp3_44100_128"
            assert req.url.path.endswith("JBFqnCBsd6RMkjVDRZzb")
            body = json.loads(req.content)
            assert body["model_id"] == "eleven_flash_v2_5"
            return httpx.Response(200, content=b"ID3\\x00FAKE_MP3", headers={"Content-Type":"audio/mpeg"})
        if req.url.path == "/v2/voices":
            return httpx.Response(200, json={"voices":[{"name":"Demo Voice", "voice_id":"JBFqnCBsd6RMkjVDRZzb"}], "has_more":False})
        raise AssertionError(f"Unexpected URL: {req.url}")

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    provider = ElevenLabsVoiceProvider(VoiceConfig(api_key="test_key_only"), client=async_client)
    app.dependency_overrides[get_provider] = lambda: provider
    yield calls
    app.dependency_overrides.clear()
    asyncio.run(async_client.aclose())


def test_health_without_key(monkeypatch):
    monkeypatch.delenv("ELEVENLABS_API_KEY", raising=False)
    with TestClient(app) as client:
        r = client.get("/health")
        assert r.status_code == 200 and not r.json()["configured"]


def test_requires_key(monkeypatch):
    monkeypatch.setenv("ELEVENLABS_API_KEY", "your_key_here")
    with TestClient(app) as client:
        r = client.post("/api/voice/tts", json={"text":"Hallo"})
        assert r.status_code == 503


def test_browser_demo_served():
    with TestClient(app) as client:
        r = client.get("/")
        assert r.status_code == 200 and "Speech → Text" in r.text


def test_stt_en(mock_upstream):
    with TestClient(app) as client:
        r = client.post("/api/voice/stt", data={"language_code":"en","diarize":"true"}, files={"file":("guest.wav",b"RIFFfake-voice", "audio/wav")})
        assert r.status_code == 200, r.text
        assert r.json()["text"] == "My key stopped working"
        assert r.json()["speaker_labels"] == ["speaker_0"]
        request = mock_upstream[-1]
        assert 'name="language_code"' in request.content.decode("latin1")
        assert 'name="diarize"' in request.content.decode("latin1")


def test_stt_invalid_audio(mock_upstream):
    with TestClient(app) as client:
        bad = client.post("/api/voice/stt",files={"file":("invalid.exe",b"123", "application/octet-stream")})
        assert bad.status_code == 415
        empty = client.post("/api/voice/stt",files={"file":("empty.wav",b"", "audio/wav")})
        assert empty.status_code == 400
        oversized = client.post("/api/voice/stt",files={"file":("large.wav",b"a"*(12*1024*1024+1), "audio/wav")})
        assert oversized.status_code == 413
        assert mock_upstream == []


def test_tts_mp3(mock_upstream):
    with TestClient(app) as client:
        r = client.post("/api/voice/tts",json={"text":"Guten Tag!", "language_code":"de"})
        assert r.status_code == 200, r.text
        assert r.headers["content-type"].startswith("audio/mpeg")
        assert r.content.startswith(b"ID3")
        assert json.loads(mock_upstream[-1].content)["language_code"] == "de"


def test_voices(mock_upstream):
    with TestClient(app) as client:
        r = client.get("/api/voice/voices")
        assert r.status_code == 200
        assert r.json()["voices"][0]["name"] == "Demo Voice"


def test_openapi_has_our_routes():
    with TestClient(app) as client:
        p = client.get("/openapi.json").json()["paths"]
        assert "/api/voice/stt" in p and "/api/voice/tts" in p
