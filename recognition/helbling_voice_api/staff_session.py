"""Loopback-only, short-lived staff web session for the research UI.

Never expose the service-to-service secret in HTML, JSON, or a browser bundle.
The existing X-Voice-Service-Token backend API remains supported unchanged.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/staff", tags=["Staff session (local development only)"])
COOKIE = "helbling_staff_session"
TTL_SECONDS = 12 * 60 * 60
LOOPBACK = {"127.0.0.1", "::1"}


class LoginRequest(BaseModel):
    token: str = Field(min_length=1, max_length=2048)


def enabled() -> bool:
    return os.getenv("VOICEPRINT_LOCAL_STAFF_SESSION", "0") == "1"


def require_loopback(request: Request) -> None:
    if not enabled():
        raise HTTPException(status_code=404, detail="Local staff login is disabled.")
    peer = request.client.host if request.client else ""
    if peer not in LOOPBACK:
        raise HTTPException(status_code=403, detail="Local staff sessions require a loopback connection.")


def _signing_key() -> bytes:
    token = os.getenv("VOICEPRINT_SERVICE_TOKEN", "")
    if len(token) < 20:
        raise HTTPException(status_code=503, detail="Set a VOICEPRINT_SERVICE_TOKEN (20+ characters) in .env.")
    return hmac.new(token.encode("utf-8"), b"helbling-local-staff-cookie-v1", hashlib.sha256).digest()


def create_cookie() -> str:
    payload = f"v1.{int(time.time()) + TTL_SECONDS}.{secrets.token_urlsafe(18)}"
    signature = hmac.new(_signing_key(), payload.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload}.{signature}"


def has_valid_cookie(request: Request) -> bool:
    if not enabled() or not request.client or request.client.host not in LOOPBACK:
        return False
    cookie = request.cookies.get(COOKIE, "")
    if len(cookie) > 300:
        return False
    parts = cookie.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        return False
    try:
        expiry = int(parts[1])
    except ValueError:
        return False
    if expiry < time.time() or expiry > time.time() + TTL_SECONDS + 60:
        return False
    payload = ".".join(parts[:3])
    expected = hmac.new(_signing_key(), payload.encode("ascii"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, parts[3])


def is_same_origin(request: Request) -> bool:
    origin = request.headers.get("origin", "")
    if not origin:
        return False
    parsed = urlsplit(origin)
    # Compare exact scheme+host+port; browser sends Origin on same-origin POST/DELETE.
    return (parsed.scheme == request.url.scheme and
            parsed.netloc == request.url.netloc and
            not parsed.username and not parsed.password)


@router.get("/session")
async def session_status(request: Request) -> dict:
    require_loopback(request)
    return {"authenticated": has_valid_cookie(request), "duration_hours": TTL_SECONDS // 3600}


@router.post("/session")
async def login(request: Request, response: Response, body: LoginRequest) -> dict:
    require_loopback(request)
    if not is_same_origin(request):
        raise HTTPException(status_code=403, detail="Staff login requires the same browser origin.")
    expected = os.getenv("VOICEPRINT_SERVICE_TOKEN", "")
    if len(expected) < 20:
        raise HTTPException(status_code=503, detail="Set VOICEPRINT_SERVICE_TOKEN in .env first.")
    if not hmac.compare_digest(body.token, expected):
        raise HTTPException(status_code=401, detail="Incorrect staff token.")
    response.set_cookie(COOKIE, create_cookie(), max_age=TTL_SECONDS,
                        httponly=True, samesite="strict", secure=(request.url.scheme == "https"),
                        path="/api")
    response.headers["Cache-Control"] = "no-store"
    return {"authenticated": True, "duration_hours": TTL_SECONDS // 3600}


@router.delete("/session")
async def logout(request: Request, response: Response) -> dict:
    require_loopback(request)
    if not is_same_origin(request):
        raise HTTPException(status_code=403, detail="Logout requires the same browser origin.")
    response.delete_cookie(COOKIE, path="/api", samesite="strict", secure=(request.url.scheme == "https"))
    response.headers["Cache-Control"] = "no-store"
    return {"authenticated": False}
