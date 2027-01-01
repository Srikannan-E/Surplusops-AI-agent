# Railway deployment (single service)

This deployment builds the React app and serves it from FastAPI on one origin. It is suitable for a **single-instance simulated demo**. It is not yet a multi-tenant production system or a live partner integration; see the limitations below before inviting real users.

## 1. Deploy from GitHub

1. Push the repository to GitHub and create a Railway project from that repository.
2. Keep the repository root as the service root. Railway uses the root `Dockerfile` and `railway.json`.
3. Add a Railway Volume mounted at `/data`. The SQLite database must live on this volume to survive deploys and restarts.
4. Configure one replica. Do not scale this SQLite deployment horizontally; the in-process scheduler and SQLite database are single-instance.
5. Add a Railway public domain (or a custom domain) and wait for the service to become healthy at `/readyz`.
6. Select a region close to the demo's users and external weather/AI providers, subject to data residency and legal review.

## 2. Configure variables

Set these in Railway's service Variables. Do not put secret values in frontend variables, source files, or Git:

| Variable | Required value |
|---|---|
| `ENVIRONMENT` | `production` (enables production startup validation) |
| `DATA_DIR` | `/data` |
| `DATABASE_URL` | `sqlite:////data/surplusops.sqlite3` |
| `PUBLIC_BASE_URL` | Public origin only, e.g. `https://your-service.up.railway.app` |
| `SIMULATION_MODE` | `true` |
| `ALLOWED_ORIGINS` | Your public origin; comma-separate any additional trusted origins |
| `DEMO_ADMIN_TOKEN` | A unique random secret of at least 32 characters |
| `PORTAL_CAPABILITY_SECRET` | A different unique random secret of at least 32 characters |
| `AI_PROVIDER_ORDER` | `nvidia,gemini,fallback`, or `fallback` |
| `AI_CALLS_PER_JOB_MAX` | `12` (or a reviewed lower limit) |
| `AI_CACHE_ENABLED` | `true` |

Generate the two secrets independently with a password manager or a cryptographically secure generator. Optional AI provider keys (`GEMINI_API_KEY`, `NVIDIA_API_KEY`) belong only in Railway Variables. The app starts without AI keys and uses deterministic fallbacks.

Menu photos need a configured vision-capable AI provider: set `GEMINI_API_KEY`, or set `NVIDIA_API_KEY`, `NVIDIA_CHAT_MODEL`, and `NVIDIA_VISION_MODEL`. Text-based PDFs, DOCX, CSV, and text menus can use deterministic extraction without AI. Scanned PDFs have no selectable text and are not OCR'd; upload a clear menu image with a vision provider configured, or use a searchable PDF/CSV/text menu. If extraction returns no dishes, the upload screen displays the provider fallback detail and a suggested next step.

Before an offer can be sent, venue staff enter the food's cooked time, select indoor air-conditioned or outdoor conditions, choose a food type, and confirm the displayed estimate. Indoors uses an assumed 23°C; outdoors requires a live Open-Meteo reading. The 1/2/4-hour cooked-food bands, 6-hour dry/low-risk option, and 5°C–60°C reference band are unverified prototype assumptions, not official UAE guidance or a food-safety determination. The server recalculates the estimate and blocks outdoor offers if live weather is unavailable, or any off-site offer if less than 60 minutes remain. The pickup ETA remains a roughly 20-minute demo estimate, not live routing or a guaranteed travel time. Follow venue procedures and applicable authority guidance.

### Photo and voice intake behavior

- Event-based photo intake compresses images in the browser to JPEG (max 1280 px edge, quality 0.8) before sending them to the backend. The backend needs a configured vision provider for real image analysis. Without one, the app clearly labels its closed-set proposals as demo fallback, and the chef must still review dishes and confirm untouched-food and handling-history checks.
- Quick rescue photos are sent to the configured vision provider only to suggest an editable food description. The image is not saved by SafiOps; never include people or personal information. If no provider is available or the image cannot be read, the screen explains that and leaves manual text/dictation available. Photo suggestions never satisfy safety confirmations.
- AI endpoints are limited to 10 requests per client address per minute in each running service process. A 429 response asks the user to wait and retry.
- Voice dictation uses the device browser's speech-recognition service; audio is not sent to SafiOps by this feature. HTTPS and microphone/speech permission are required, and some browsers require internet access for recognition. Typing is always available. The separate server-side transcription endpoint is not configured and returns an explicit unavailable response.
- On the same computer, `http://localhost` is treated as a secure context by modern browsers. A phone opening the computer over a plain LAN address such as `http://192.168...` is not a secure context, so voice dictation and geolocation may be blocked. Use the deployed HTTPS site or an HTTPS development tunnel for phone testing. Desktop browsers can select image files; supported phones can open the camera from the photo controls.

The public-demo safety banner is always shown. `DEMO_ADMIN_TOKEN` is validated by the backend at production startup and must remain a server-only Railway Variable; it is never exposed to the browser. Interactive demo operations are authorized with the job's signed, scoped organizer capability, while partner QR capabilities remain separately scoped. Changing `PORTAL_CAPABILITY_SECRET` invalidates previously shared links; restore/reissue links for active rescues and redistribute them.

Starting a new rescue after a completed one resets the organizer's current demo job. No token entry is needed in the browser; the server validates the organizer capability for the selected job.

## 3. Check the deployment

- Railway's health check is `/readyz`; `/healthz` only reports whether the process responds.
- Open the public origin and confirm the app and `/docs` load over HTTPS.
- Start a test rescue using synthetic details only. Confirm all partner links and QR codes point at `PUBLIC_BASE_URL`, and that partner actions work only through matching scoped links.
- Confirm that disabling AI credentials still lets the simulated workflow complete with fallback behavior.
- Keep one replica. The current scheduler uses a database snapshot and lease-free in-process loop; SSE uses local polling, not cross-instance pub/sub.

## 4. Local container smoke test

Copy `.env.example` to a local, ignored `.env`, replace the public URL with `http://localhost:8000`, use `ENVIRONMENT=development`, and provide random local values for the two secrets if testing protected controls.

```bash
docker build -t surplusops-demo .
docker volume create surplusops-data
docker run --rm --name surplusops-demo \
  --env-file .env \
  -e PORT=8000 \
  -p 8000:8000 \
  -v surplusops-data:/data \
  surplusops-demo
```

In another terminal:

```bash
curl -fsS http://localhost:8000/healthz
curl -fsS http://localhost:8000/readyz
curl -fsSI http://localhost:8000/
curl -fsSI http://localhost:8000/assets/
```

The last request can return 404 because `/assets/` is a directory; verify a concrete hashed JavaScript file from the built `frontend/dist/assets/` directory to check immutable caching.

## 5. SQLite backup and restore

Back up the SQLite database using SQLite's online backup API (not a raw copy while the app is writing). Run this in a one-off container/service with the same volume mounted at `/data`, then copy the output to encrypted offsite storage:

```bash
python -c 'import sqlite3; source=sqlite3.connect("/data/surplusops.sqlite3"); target=sqlite3.connect("/tmp/surplusops-backup.sqlite3"); source.backup(target); target.close(); source.close()'
```

Test restores regularly: stop the service, preserve the current database, restore the backup to `/data/surplusops.sqlite3`, start one instance, check `/readyz`, and verify a known job's hash chain using the audit endpoint. Do not overwrite the only backup or production database during a restore drill.

## 6. Rotate secrets

1. Set a new `DEMO_ADMIN_TOKEN` in Railway Variables and redeploy. Keep it server-side; it is not entered into browser tabs.
2. For `PORTAL_CAPABILITY_SECRET`, schedule a short partner-link outage, change the secret, redeploy, restore links from Demo controls for active rescues, and distribute the new QR/URLs. Existing signed capabilities cannot be carried across the rotation.
3. Rotate optional provider credentials in their provider consoles, update Railway Variables, redeploy, and review AI health/fallback status.
4. Never print secret values in logs or attach `.env` files to issues.

## Current deployment boundaries

- Persistence is SQLite only. `DATABASE_URL` must be a SQLite URL; PostgreSQL, Alembic migrations, tenant isolation, and retention jobs are not implemented yet.
- Keep one Railway replica. Durable worker leases, Redis event fan-out, and stateless multi-instance operation are not implemented yet.
- Partner services are simulated. No live dispatch or partner notification is sent.
- Rate limiting, role-based production identity, upload quotas, and full log redaction still require implementation and security review before a public or real-data deployment.
- AI budgets currently use per-job call limits; per-IP/token-cost budgets, usage dashboards, and endpoint performance targets are not yet implemented.
- `SIMULATION_MODE=false` does not enable live integrations. Do not use real personal or food-handling data.
