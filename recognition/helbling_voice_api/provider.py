"""Small, replaceable ElevenLabs adapter. Only this module knows ElevenLabs URLs."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx
from fastapi import HTTPException

ELEVENLABS_BASE_URL = "https://api.elevenlabs.io"


@dataclass(frozen=True)
class VoiceConfig:
    api_key: str
    stt_model: str = "scribe_v3"
    tts_model: str = "eleven_flash_v2_5"
    default_voice_id: str = "JBFqnCBsd6RMkjVDRZzb"  # Example "George" in ElevenLabs docs.
    timeout_seconds: float = 45.0


class ElevenLabsVoiceProvider:
    """No persistence or local recording; proxy audio to ElevenLabs during development."""

    def __init__(self, config: VoiceConfig, client: httpx.AsyncClient | None = None):
        self.config = config
        self._test_client = client  # Allows offline end-to-end tests with mocked upstream.

    def _headers(self) -> dict[str, str]:
        return {"xi-api-key": self.config.api_key}

    async def _request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        try:
            if self._test_client is not None:
                response = await self._test_client.request(
                    method, url, headers=self._headers(), timeout=self.config.timeout_seconds, **kwargs
                )
            else:
                async with httpx.AsyncClient(timeout=self.config.timeout_seconds) as client:
                    response = await client.request(method, url, headers=self._headers(), **kwargs)
        except httpx.TimeoutException as exc:
            raise HTTPException(status_code=504, detail="Speech provider timed out; try again.") from exc
        except httpx.RequestError as exc:
            raise HTTPException(status_code=502, detail="Speech provider network error.") from exc
        if not response.is_success:
            code = response.status_code
            if code in (401, 403):
                message = "ElevenLabs denied access. Check API key permissions and account plan."
            elif code == 429:
                message = "ElevenLabs rate limit reached. Try again later."
            elif code == 402:
                message = "ElevenLabs credits or payment are insufficient."
            elif code == 422:
                message = "ElevenLabs rejected the audio or voice parameters. Check model, voice ID and file format."
            else:
                message = f"ElevenLabs request failed (upstream status {code})."
            raise HTTPException(status_code=429 if code == 429 else 502, detail=message)
        return response

    async def transcribe(self, audio: bytes, filename: str, mime: str,
                         language_code: str | None, diarize: bool) -> dict[str, Any]:
        form = {
            "model_id": self.config.stt_model,
            "diarize": "true" if diarize else "false",
            "tag_audio_events": "false",
        }
        if language_code is not None:
            form["language_code"] = language_code
        response = await self._request(
            "POST", ELEVENLABS_BASE_URL + "/v1/speech-to-text",
            data=form, files={"file": (filename, audio, mime)},
        )
        try:
            result = response.json()
            utterance = result["text"]
            if not isinstance(utterance, str):
                raise TypeError("text should be str")
        except (ValueError, TypeError, KeyError) as exc:
            raise HTTPException(status_code=502, detail="Unexpected transcription response.") from exc
        speaker_ids = []
        if diarize:
            seen = set()
            for word in result.get("words", []):
                speaker_id = word.get("speaker_id") if isinstance(word, dict) else None
                if speaker_id is not None and speaker_id not in seen:
                    seen.add(speaker_id)
                    speaker_ids.append(speaker_id)
        return {
            "text": utterance,
            "language_code": result.get("language_code"),
            "language_probability": result.get("language_probability"),
            "speaker_labels": speaker_ids,
            "provider": "elevenlabs",
            "model": self.config.stt_model,
        }

    async def synthesize(self, text: str, voice_id: str, language_code: str | None) -> bytes:
        body: dict[str, Any] = {"text": text, "model_id": self.config.tts_model}
        if language_code is not None:
            body["language_code"] = language_code
        response = await self._request(
            "POST", ELEVENLABS_BASE_URL + f"/v1/text-to-speech/{voice_id}",
            params={"output_format": "mp3_44100_128"},
            json=body,
        )
        if not response.content:
            raise HTTPException(status_code=502, detail="ElevenLabs returned empty audio.")
        return response.content

    async def list_voices(self) -> list[dict[str, str]]:
        response = await self._request(
            "GET", ELEVENLABS_BASE_URL + "/v2/voices", params={"page_size": 50}
        )
        try:
            result = response.json()
            voices = result["voices"]
            if not isinstance(voices, list):
                raise TypeError("voices should be list")
            return [
                {"voice_id": voice["voice_id"], "name": voice.get("name", "Unnamed")}
                for voice in voices if isinstance(voice, dict) and voice.get("voice_id")
            ]
        except (ValueError, TypeError, KeyError) as exc:
            raise HTTPException(status_code=502, detail="Unexpected voices response.") from exc
