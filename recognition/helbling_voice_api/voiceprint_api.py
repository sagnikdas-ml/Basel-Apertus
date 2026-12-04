"""Private backend-to-backend APIs for experimental speaker similarity."""
from __future__ import annotations

import asyncio
import hmac
import os
import re
import threading
import time
from collections import defaultdict, deque

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Request, UploadFile
from typing import Annotated

from .voiceprint import AudioError, EnrollmentError, VoiceprintService, get_local_service
from .staff_session import has_valid_cookie, is_same_origin

router = APIRouter(prefix="/api/voiceprint", tags=["Speaker Verification (experimental)"])
demo_router = APIRouter(prefix="/api/local-demo", tags=["Local speaker demo (never production)"])
_demo_lock = threading.Lock()
_demo_calls = defaultdict(deque)

GUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_AUDIO_BYTES = 8 * 1024 * 1024


def require_service_token(request: Request, x_voice_service_token: Annotated[str | None, Header()] = None) -> None:
    expected = os.getenv("VOICEPRINT_SERVICE_TOKEN", "")
    if not expected or len(expected) < 20:
        raise HTTPException(status_code=503, detail="Set VOICEPRINT_SERVICE_TOKEN in .env (20+ characters).")
    if x_voice_service_token and hmac.compare_digest(x_voice_service_token, expected):
        return
    # Only the local staff browser can use a short-lived HttpOnly session cookie.
    if has_valid_cookie(request):
        if request.method in {"POST", "PUT", "PATCH", "DELETE"} and not is_same_origin(request):
            raise HTTPException(status_code=403, detail="Invalid staff session origin.")
        return
    raise HTTPException(status_code=401, detail="Staff authentication required.")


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


@router.get("/info", dependencies=[Depends(require_service_token)], summary="Staff-only storage and model diagnostics")
async def info(service: VoiceprintService = Depends(get_service)):
    return {"model": "speechbrain/spkrec-ecapa-voxceleb", "threshold_experimental": service.threshold,
            "decision_policy": service.decision_policy,
            "storage": await asyncio.to_thread(service.store.index_info),
            "warning": "Uncalibrated experiment. Voice alone must not authorize access."}


@router.get("/guests", dependencies=[Depends(require_service_token)], summary="Staff-only list of enrolled guest metadata")
async def guests(service: VoiceprintService = Depends(get_service)):
    # Never expose the vectors. This route is intended for local staff diagnostics.
    return {"guests": await asyncio.to_thread(service.store.list_profiles)}


@demo_router.post("/verify", summary="LOCALHOST DEMO ONLY: guest voice similarity, without administrative token")
async def local_demo_guest_verify(
    request: Request,
    guest_id: Annotated[str, Form()],
    files: Annotated[list[UploadFile], File()],
    service: VoiceprintService = Depends(get_service),
):
    # Not a production authentication endpoint. Disable in all deployed builds.
    if os.getenv("VOICEPRINT_LOCAL_GUEST_DEMO", "0") != "1":
        raise HTTPException(status_code=404, detail="Local guest demo is disabled.")
    peer = request.client.host if request.client else ""
    if peer not in {"127.0.0.1", "::1"}:
        raise HTTPException(status_code=403, detail="Available only from local loopback.")
    # Basic per-process rate cap; the production integration needs authenticated
    # sessions, booking binding, shared rate limits, and an independent factor.
    now = time.monotonic()
    with _demo_lock:
        calls = _demo_calls[peer]
        while calls and now - calls[0] > 60:
            calls.popleft()
        if len(calls) >= 8:
            raise HTTPException(status_code=429, detail="Demo rate limit: try later.")
        calls.append(now)
    validate_guest_id(guest_id)
    recordings = await read_files(files, low=1, high=3)
    result = await run_method(service.verify, guest_id, recordings)
    # Guest page must not expose other identities or raw similarity scores.
    return {
        "status": result["status"],
        "reason": result["reason"],
        "authorizes_room_access": False,
        "mode": "local_research_demo",
    }
