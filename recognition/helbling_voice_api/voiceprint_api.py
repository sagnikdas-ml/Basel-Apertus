"""Private backend-to-backend APIs for experimental speaker similarity."""
from __future__ import annotations

import asyncio
import hmac
import os
import re

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from typing import Annotated

from .voiceprint import AudioError, EnrollmentError, VoiceprintService, get_local_service

router = APIRouter(prefix="/api/voiceprint", tags=["Speaker Verification (experimental)"])
GUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_AUDIO_BYTES = 8 * 1024 * 1024


def require_service_token(x_voice_service_token: Annotated[str | None, Header()] = None) -> None:
    expected = os.getenv("VOICEPRINT_SERVICE_TOKEN", "")
    if not expected or len(expected) < 20:
        raise HTTPException(status_code=503, detail="Set VOICEPRINT_SERVICE_TOKEN in .env (20+ characters).")
    if not x_voice_service_token or not hmac.compare_digest(x_voice_service_token, expected):
        raise HTTPException(status_code=401, detail="Invalid internal service token.")


def get_service() -> VoiceprintService:
    return get_local_service()


def validate_guest_id(guest_id: str) -> None:
    if not GUEST_ID_PATTERN.fullmatch(guest_id):
        raise HTTPException(status_code=422, detail="guest_id must contain 1–64 letters, digits, '_' or '-'.")


async def read_files(files: list[UploadFile], low=1, high=3) -> list[bytes]:
    if len(files) < low or len(files) > high:
        raise HTTPException(status_code=422, detail=f"Send {low}–{high} files under form key 'files'.")
    data = []
    for upload in files:
        try:
            content = await upload.read(MAX_AUDIO_BYTES + 1)
        finally:
            await upload.close()
        if not content:
            raise HTTPException(status_code=400, detail="Audio cannot be empty.")
        if len(content) > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Audio exceeds 8 MB maximum.")
        data.append(content)
    return data


async def run_method(method, *args, **kwargs):
    try:
        return await asyncio.to_thread(method, *args, **kwargs)
    except (AudioError, EnrollmentError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/enroll", dependencies=[Depends(require_service_token)], summary="Register exactly 3 consented guest recordings")
async def enroll(
    guest_id: Annotated[str, Form()],
    files: Annotated[list[UploadFile], File(description="Repeat field 'files' exactly 3 times (2.5–12s each).")],
    service: VoiceprintService = Depends(get_service),
):
    validate_guest_id(guest_id)
    recordings = await read_files(files, low=3, high=3)
    return await run_method(service.enroll, guest_id, recordings)


@router.post("/verify", dependencies=[Depends(require_service_token)], summary="Compare recordings to a claimed enrolled guest")
async def verify(
    guest_id: Annotated[str, Form()],
    files: Annotated[list[UploadFile], File(description="Repeat field 'files' 1–3 times (2.5–12s each).")],
    service: VoiceprintService = Depends(get_service),
):
    validate_guest_id(guest_id)
    recordings = await read_files(files, low=1, high=3)
    return await run_method(service.verify, guest_id, recordings)


@router.delete("/enroll/{guest_id}", dependencies=[Depends(require_service_token)], summary="Erase an enrolled biometric template")
async def delete(guest_id: str, service: VoiceprintService = Depends(get_service)):
    validate_guest_id(guest_id)
    deleted = await asyncio.to_thread(service.store.delete, guest_id)
    return {"deleted": deleted, "guest_id": guest_id}


@router.get("/info", dependencies=[Depends(require_service_token)], summary="Check speaker model configuration")
async def info(service: VoiceprintService = Depends(get_service)):
    return {"model": "speechbrain/spkrec-ecapa-voxceleb", "threshold_experimental": service.threshold,
            "policy_version": "ecapa-strong-v1", "strong_threshold_experimental": service.strong_threshold, "strong_margin_experimental": service.strong_margin,
            "warning": "Uncalibrated experiment; Node alone authorizes demo actions. Not real access control."}
