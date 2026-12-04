"""FastAPI STT/TTS routes for local development; no biometric authentication."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Annotated, Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, RedirectResponse
from pydantic import BaseModel, Field

from .provider import ElevenLabsVoiceProvider, VoiceConfig
from .voiceprint_api import router as voiceprint_router, demo_router as guest_demo_router
from .staff_session import router as staff_session_router

load_dotenv()

MAX_AUDIO_BYTES = 12 * 1024 * 1024
ALLOWED_AUDIO_SUFFIXES = {".wav", ".mp3", ".m4a", ".ogg", ".webm", ".mp4", ".flac", ".aac"}
WEB_ROOT = Path(__file__).resolve().parent.parent / "web"


def get_provider() -> ElevenLabsVoiceProvider:
    api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
    if not api_key or api_key in {"your_key_here", "YOUR_ACTUAL_KEY"}:
        raise HTTPException(status_code=503, detail="Set ELEVENLABS_API_KEY in .env and restart the server.")
    return ElevenLabsVoiceProvider(VoiceConfig(
        api_key=api_key,
        stt_model=os.getenv("ELEVENLABS_STT_MODEL", "scribe_v3"),
        tts_model=os.getenv("ELEVENLABS_TTS_MODEL", "eleven_flash_v2_5"),
        default_voice_id=os.getenv("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb"),
    ))


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1500, description="Text to speak; max 1500 characters.")
    language_code: Literal["en", "de"] | None = Field(default=None, description="English/German; omit to auto infer.")
    voice_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9]{10,64}$",
                                description="Optional ElevenLabs voice identifier.")


def create_app() -> FastAPI:
    app = FastAPI(title="Helbling Voice API", version="1.0.0",
                  description="ElevenLabs STT/TTS plus experimental local ECAPA-TDNN voice similarity; never room authorization.")
    origins = [v.strip() for v in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",") if v.strip()]
    app.include_router(voiceprint_router)
    app.include_router(guest_demo_router)
    app.include_router(staff_session_router)
    app.add_middleware(CORSMiddleware, allow_origins=origins,
                       allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["*", "Content-Type"])

    @app.get("/", include_in_schema=False)
    async def homepage() -> FileResponse:
        return FileResponse(WEB_ROOT / "index.html")

    @app.get("/assets/audio_samples.js", include_in_schema=False)
    async def browser_audio_helpers() -> FileResponse:
        return FileResponse(WEB_ROOT / "audio_samples.js", media_type="text/javascript", headers={"Cache-Control": "no-store"})

    @app.get("/voiceprint", include_in_schema=False)
    async def voiceprint_demo() -> RedirectResponse:
        return RedirectResponse("/guest")

    @app.get("/guest", include_in_schema=False)
    async def guest_demo() -> FileResponse:
        return FileResponse(WEB_ROOT / "guest.html")

    @app.get("/admin", include_in_schema=False)
    async def admin_demo() -> FileResponse:
        return FileResponse(WEB_ROOT / "admin.html")

    @app.get("/health")
    async def health() -> dict[str, str | bool]:
        key = os.getenv("ELEVENLABS_API_KEY", "").strip()
        return {"status": "ok", "provider": "elevenlabs", "configured": bool(key and key not in {"your_key_here", "YOUR_ACTUAL_KEY"})}

    @app.get("/api/voice/voices", summary="List your available ElevenLabs TTS voices")
    async def voices(provider: ElevenLabsVoiceProvider = Depends(get_provider)) -> dict:
        return {"voices": await provider.list_voices()}

    @app.post("/api/voice/stt", summary="Upload speech and get a transcript")
    async def stt(
        file: Annotated[UploadFile, File(description="Audio: WAV, MP3, M4A, OGG, WebM, MP4, FLAC, AAC")],
        language_code: Annotated[Literal["en", "de"] | None, Form()] = None,
        diarize: Annotated[bool, Form(description="Optional speaker-turn labels (NOT biometric identity)")] = False,
        provider: ElevenLabsVoiceProvider = Depends(get_provider),
    ) -> dict:
        name = Path(file.filename or "upload.wav").name
        suffix = Path(name).suffix.lower()
        if suffix not in ALLOWED_AUDIO_SUFFIXES:
            raise HTTPException(status_code=415, detail="Unsupported audio extension. Use WAV, MP3, M4A, OGG, WebM, MP4, FLAC or AAC.")
        data = await file.read(MAX_AUDIO_BYTES + 1)
        await file.close()
        if not data:
            raise HTTPException(status_code=400, detail="Audio file is empty.")
        if len(data) > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Audio exceeds 12 MB limit.")
        mime = file.content_type or "application/octet-stream"
        return await provider.transcribe(data, name, mime, language_code, diarize)

    @app.post("/api/voice/tts", summary="Generate MP3 speech from English or German text",
              responses={200: {"content": {"audio/mpeg": {}}}})
    async def tts(payload: TTSRequest, provider: ElevenLabsVoiceProvider = Depends(get_provider)) -> Response:
        voice_id = payload.voice_id or provider.config.default_voice_id
        audio = await provider.synthesize(payload.text, voice_id, payload.language_code)
        return Response(content=audio, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})

    return app


app = create_app()
