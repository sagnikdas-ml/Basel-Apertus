# v1.3 — Persistent staff browser session (local development only)

- `recognition/.env` already stores the backend service token across restarts; do not commit it.
- A new **local-only** `POST /api/staff/session` endpoint exchanges that token **once** for a signed 12-hour HttpOnly, SameSite=Strict browser cookie.
- Reloading `/admin` and restarting Uvicorn does not require copying the token again during the session lifetime, provided the secret in `.env` is unchanged.
- Cookie login is disabled unless `VOICEPRINT_LOCAL_STAFF_SESSION=1`; it additionally requires the request to originate from loopback and a matching browser Origin for state-changing requests.
- `GET /api/staff/session` checks session state; `DELETE` signs out.
- Existing server-to-server `X-Voice-Service-Token` header authorization continues unchanged for Muhid's integration.
- Cookies never contain the original token. The service token is not sent in HTML or returned by API responses.
- A server restart does **not** automatically refresh the cookie's 12-hour lifetime.
- Research-only: no production authentication, no HTTPS support setup or shared-session revocation; for deployment use a dedicated identity provider and TLS, leave the feature disabled.

## One-time setup (Ubuntu)

From `~/Documents/Basel-Apertus/recognition/`, ensure your existing `.env` has both:

```text
VOICEPRINT_SERVICE_TOKEN=<YOUR_LONG_PRIVATE_VALUE>
VOICEPRINT_LOCAL_STAFF_SESSION=1
```

Do not copy your old publicly exposed tokens. Generate a new one, store it once, and restart Uvicorn.
Open `/admin`, paste the token just once, and click **Sign in to staff tools**. The browser will reuse a secure-from-JavaScript session cookie for up to 12 hours. For development, bind Uvicorn to `127.0.0.1` only.
