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

The public-demo safety banner is always shown. The configured admin token gates demo reset, story selection, clock changes, and `/api/demo/*` admin routes. Enter the token in Demo controls in each browser tab. Partner QR capabilities remain separate, scoped, signed links. Changing `PORTAL_CAPABILITY_SECRET` invalidates previously shared links; restore/reissue links for active rescues and redistribute them.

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

1. Set a new `DEMO_ADMIN_TOKEN` in Railway Variables and redeploy; re-enter it in each admin browser tab.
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
