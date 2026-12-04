"""Local staff-cookie session must not leak the service token or weaken remote API auth."""
from fastapi.testclient import TestClient
import copy
from helbling_voice_api.app import app

SECRET = "long-test-secret-used-only-in-tests-123456"


def test_loopback_login_cookie_survives_server_restart(monkeypatch):
    monkeypatch.setenv("VOICEPRINT_LOCAL_STAFF_SESSION", "1")
    monkeypatch.setenv("VOICEPRINT_SERVICE_TOKEN", SECRET)
    with TestClient(app, client=("127.0.0.1", 10000)) as client:
        response = client.post("/api/staff/session", json={"token": SECRET}, headers={"Origin":"http://testserver"})
        assert response.status_code == 200, response.text
        cookie_header=response.headers["set-cookie"]
        assert "httponly" in cookie_header.lower()
        assert "samesite=strict" in cookie_header.lower()
        assert SECRET not in response.text + cookie_header
        assert client.get("/api/staff/session").json()["authenticated"]
        assert client.get("/api/voiceprint/guests").status_code == 200
        # Save only the session cookie, not the original secret, then use a fresh TestClient.
        saved_cookie_jar=client.cookies.jar
    with TestClient(app, client=("127.0.0.1", 22222)) as restarted_client:
        for cookie in saved_cookie_jar:
            restarted_client.cookies.jar.set_cookie(copy.copy(cookie))
        assert restarted_client.get("/api/staff/session").json()["authenticated"]
        assert restarted_client.get("/api/voiceprint/guests").status_code == 200
        denied = restarted_client.delete("/api/voiceprint/enroll/someone", headers={"Origin": "http://evil.example"})
        assert denied.status_code == 403
        logout=restarted_client.delete("/api/staff/session", headers={"Origin":"http://testserver"})
        assert logout.status_code == 200
        assert not restarted_client.get("/api/staff/session").json()["authenticated"]


def test_local_staff_disabled_and_remote_blocked(monkeypatch):
    monkeypatch.setenv("VOICEPRINT_SERVICE_TOKEN", SECRET)
    monkeypatch.setenv("VOICEPRINT_LOCAL_STAFF_SESSION", "0")
    with TestClient(app, client=("127.0.0.1", 10000)) as client:
        assert client.post("/api/staff/session", json={"token":SECRET}, headers={"Origin":"http://testserver"}).status_code == 404
        # Header authentication remains valid for backend integrations.
        assert client.get("/api/voiceprint/guests", headers={"X-Voice-Service-Token":SECRET}).status_code == 200
    monkeypatch.setenv("VOICEPRINT_LOCAL_STAFF_SESSION", "1")
    with TestClient(app, client=("10.0.0.2", 10000)) as remote:
        assert remote.post("/api/staff/session", json={"token":SECRET}, headers={"Origin":"http://testserver"}).status_code == 403
        assert remote.get("/api/staff/session").status_code == 403


def test_wrong_token_and_cross_origin_denied(monkeypatch):
    monkeypatch.setenv("VOICEPRINT_SERVICE_TOKEN", SECRET)
    monkeypatch.setenv("VOICEPRINT_LOCAL_STAFF_SESSION", "1")
    with TestClient(app, client=("127.0.0.1", 10000)) as client:
        assert client.post("/api/staff/session", json={"token": "incorrect"}, headers={"Origin": "http://testserver"}).status_code == 401
        assert client.post("/api/staff/session", json={"token": SECRET}, headers={"Origin": "https://evil.example"}).status_code == 403
        assert not client.get("/api/staff/session").json()["authenticated"]
        staff=client.get("/admin")
        assert staff.status_code==200
        assert SECRET not in staff.text
        guest=client.get("/guest")
        assert "VOICEPRINT_SERVICE_TOKEN" not in guest.text
