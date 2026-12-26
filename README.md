# SurplusOps AI

> Plan it, label it, track it, recover when the plan fails.

SurplusOps is a Dubai-first coordination demo for surplus food from events such as banquets, weddings, and conferences. It provides an event-menu workflow, a chef-facing rescue console, and simulated recipient and collection portals.

> **Local simulation only.** Food Bank, charity, compost, and logistics actions are simulated and do not contact real organizations. The app is not food-safety advice or authorization to transfer food.

## Production-readiness status

| Area | Status |
|---|---|
| Single-service Docker/Railway deploy, same-origin SPA, health/readiness endpoints | Implemented; see [docs/DEPLOY.md](./docs/DEPLOY.md) |
| Persistent single-instance SQLite demo and current SSE/polling synchronization | Implemented; one replica only |
| Signed job/role-scoped partner links, simulated adapters, safety gates and deterministic fallback | Implemented for the demo |
| PostgreSQL/Alembic, tenant isolation, region packs, live partner adapters | Not implemented |
| Distributed worker leases, Redis event bus, multi-instance scale | Not implemented |
| Per-IP rate limiting, production identity/roles, upload quotas and operational metrics | Not implemented; security review required before public production use |

## What is implemented

- **Event setup:** create and edit event menus; upload menu documents or images to draft menu items for review; confirm dietary details; set a pickup location and optionally capture device coordinates.
- **Rescue entry:** open an event's intake flow or start a quick rescue without a saved event. The chef confirms the dishes, quantity, untouched status, and handling history.
- **Rescue workflow:** the server stores one active job in SQLite, starts a 60-minute demo safe-window clock after chef confirmation, checks a deterministic safety gate, and offers eligible food to the simulated Food Bank. A decline can advance the offer to a simulated charity. If safe collection time is insufficient or no recipient accepts, the workflow routes away from human consumption to a simulated compost booking.
- **Partner context:** offer records include an estimated pickup time (currently a 20-minute ETA). Weather is fetched from Open-Meteo only when the selected event has coordinates. Weather is context only and does not change the safe-window policy.
- **Rescue history:** the console shows recent plan activity and service tracking, newest first. If a partner accepts after the safe window is too short, the job records that acceptance, the agent's cancellation, and simulated cancellation notices to recipient services and to logistics when logistics is already active.
- **Handover and record:** simulated recipient acceptance creates per-job pickup and delivery credentials. The app records custody actions and keeps a hash-chained event history and downloadable audit PDF.
- **Hotel record:** the Record tab and Done screen use server-built `RecordData` from the saved job and full hash-chained event log. Download `/api/jobs/{id}/record.json` or `/api/jobs/{id}/record.pdf?variant=auto|donation|compost|combined|no_surplus`. PDFs include outcome-specific handover/compost details, reconciled estimates, the decision trail, timeline, chain verification, and the required simulation disclaimer. PDF bytes and SHA-256 digests are cached separately from `AUDIT_SEALED`; the event chain is never modified to cache a PDF.
- **Demo controls:** choose one of the built-in rescue stories, switch between real-time and 60x demo clock, open portal links/QR codes, and reset the demo job.
- **AI support:** optional NVIDIA and Gemini providers support selected menu/photo and agent tasks, with a deterministic fallback. API keys are read by the backend only.
- **Visible agent judgement:** partner portals accept free-text Food Bank, charity, and compost replies; the console and portals accept operational surprise updates. The backend treats message text as untrusted data, validates model output, and records the interpreted intent, policy-approved action, rationale, options considered, provider metadata, and fallback status in the event history. Decisions are made by an agent within safety rules; deterministic gates remain authoritative, and model output cannot extend the safe window.
- **Operational memory:** SQLite stores recipient offer/accept/decline and response-time statistics, plus venue estimate-versus-actual summaries when both values are present in recorded job data. Completed jobs update this memory once; new venues and recipients use neutral cold-start defaults.

All food-safety decisions remain with people. In particular, the app does not certify food as safe.

### Agent replies, updates, and memory

Partner reply endpoints are `POST /api/jobs/{id}/partner-replies` with `{ "partner": "food_bank|charity|compost", "text": "..." }`; operational updates use `POST /api/jobs/{id}/surprise-updates` with `{ "text": "..." }`. Both accept up to 1,200 characters. These endpoints and `/api/demo/events/{id}` require the role-scoped bearer token carried in that portal's link. After chef confirmation, the console displays shareable portal links and QR codes for the Food Bank, driver, charity, and compost roles. Links are signed for one job and one role, expire after 180 days, and require no account or sign-in; share them only with the intended participants. A direct, unscoped portal URL can view the simulated job but cannot submit free-text replies or surprise updates. Decisions and options are visible in the console's agent activity and Details timeline. Replies with low confidence lead to a clarification rather than an assumed acceptance. Acceptance still requires the venue confirmations, a supported quantity and items, no explicit transport-unavailable status, and enough remaining time for pickup ETA plus the safety buffer. A counter gives a concrete quantity and pickup deadline only when deterministic checks say it can fit; updates cannot change safety-window values. Free-text messages are processed for the current decision but are not persisted in event history.

The SQLite `recipient_stats` and `venue_stats` tables hold compact operational history. Model calls remain subject to `AI_CALLS_PER_JOB_MAX`; invalid, unavailable, or out-of-set model choices use a deterministic allowed action and are recorded as fallbacks. If no model provider is configured, the demo continues with policy checks and generic response text.

## Routes

| Route | Purpose |
|---|---|
| `/` | Event hub: create and manage event menus, start a quick rescue, or resume an active rescue |
| `/intake` | Chef rescue intake and live rescue console |
| `/portal/food-bank` | Simulated Food Bank offer inbox and collection tab |
| `/portal/charity` | Simulated charity offer and response |
| `/portal/compost` | Simulated compost booking and collection confirmation |
| `/portal/driver` | Redirects to the Food Bank collection tab |
| `/portal/recipient` | Redirects to the Food Bank portal |
| `/portal/composter` | Redirects to `/portal/compost` |

The console and portals share the server-owned active job using Server-Sent Events with polling fallback. Portal links are bearer capabilities rather than accounts or sign-in codes. Portal actions and partner requests are simulations.

## Rescue stories

Demo controls offer these stories before intake:

| Story | Simulated response |
|---|---|
| **Bigger than expected** | Food Bank declines; the charity accepts |
| **Nothing left** | No surplus is recorded and the job closes without a donation |
| **Nobody can take it** | Both recipient offers decline and the workflow goes to compost |

The default story is a successful Food Bank acceptance. The demo clock can be run at real time or 60x speed.

## Important workflow limits

- The demo safe window is 60 minutes after chef confirmation. The current offer ETA is 20 minutes and the safety buffer is 15 minutes. These are demo values, not verified food-safety rules.
- The recipient acceptance handler rejects a rescue when fewer than 35 minutes remain, records the acceptance and agent cancellation, notifies simulated services, and routes the food to compost.
- Weather is unavailable until a location with coordinates is selected; the UI reports missing coordinates or provider unavailability rather than inventing a reading.
- Pickup timestamps are estimates. They are not confirmed appointments or live routing ETAs.
- Seeded partners, capacity details, process assumptions, and impact factors are illustrative. No live dispatch, tracking, partner notification, or official compliance record is produced.

## Run locally

Use two terminals from the repository root.

Start the backend:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Start the frontend:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. The frontend connects to the API at `http://localhost:8000` by default. To use a different backend host, set `VITE_API_BASE_URL` when running/building the frontend, for example:

```bash
VITE_API_BASE_URL=http://localhost:8000 npm run dev
```

For use from other devices on the same local network, open the Vite URL using the development machine's LAN address. The backend CORS configuration permits localhost and local IPv4 addresses for port 5173. Allow the Python and Node processes through the local firewall if prompted. API documentation is available at `http://localhost:8000/docs`.

## Configuration

Copy `backend/.env.example` to `backend/.env` to configure optional AI providers. Keep API keys in the backend environment; do not put them in frontend variables or source control.

| Variable | Purpose |
|---|---|
| `DATA_DIR` | Persistent data directory; Railway should mount a volume at `/data` |
| `DATABASE_URL` | SQLite URL for current implementation, e.g. `sqlite:////data/surplusops.sqlite3`; PostgreSQL is not supported yet |
| `PUBLIC_BASE_URL` | Public origin used by generated QR codes and share links |
| `ENVIRONMENT` | Set to `production` to require production secrets at startup |
| `ALLOWED_ORIGINS` | Comma-separated CORS origin allowlist |
| `DEMO_ADMIN_TOKEN` | Required (minimum 32 characters) in production for reset, story selection, clock controls, and `/api/demo/*` admin routes |
| `PORTAL_CAPABILITY_SECRET` | Required (minimum 32 characters) in production to sign partner portal capabilities |
| `AI_PROVIDER_ORDER` | Provider order; defaults to `nvidia,gemini,fallback` |
| `AI_CACHE_ENABLED` | Enables/disables the AI response cache |
| `AI_CALLS_PER_JOB_MAX` | Maximum model calls per job before deterministic fallback |
| `NVIDIA_API_KEY` | NVIDIA API key |
| `NVIDIA_API_BASE_URL` | NVIDIA OpenAI-compatible API endpoint |
| `NVIDIA_CHAT_MODEL`, `NVIDIA_VISION_MODEL`, `NVIDIA_ASR_MODEL` | Optional NVIDIA model names |
| `NVIDIA_MAX_RPM`, `NVIDIA_TIMEOUT_SECONDS` | NVIDIA request rate and timeout settings |
| `GEMINI_API_KEY` | Google AI Studio key for Gemini |
| `SURPLUSOPS_GEMINI_MODEL`, `GEMINI_TIMEOUT_SECONDS` | Gemini model and timeout |
| `NVIDIA_ASR_URI`, `NVIDIA_ASR_FUNCTION_ID` | NVIDIA Riva ASR endpoint settings, if used |
| `SIMULATION_MODE` | Adds the **SIMULATED PARTNERS** badge to records; defaults to `true` |
| `RECORD_TIMEZONE` | IANA timezone used for record timestamps; defaults to `Asia/Dubai` |
| `MEALS_PER_KG` | Estimate assumption for meals; defaults to `0.4` kg per meal |
| `CO2E_KG_PER_KG`, `CO2E_FACTOR_SOURCE` | Optional CO2e estimate and its citation; both are required to calculate CO2e |
| `SIGNATURE_LINES` | Adds role-only signature lines when set to `true`; defaults to `false` |
| `INCLUDE_PHOTOS` | Defaults to `false`. The current app stores photo names and analysis results, not original image bytes, so record PDFs only report the food-photo count and cannot embed photos even if enabled. |
| `RECORD_FONT_PATH` | Optional path to a Unicode TrueType font when the system's default font candidates are unavailable |

Hotel records use the persisted job, saved event/menu data, allocations, and all stored events—not browser state. Fields without a source are printed as **not recorded**. One-time pickup, delivery, and compost codes are never included. Photos are not embedded by default. The fixed disclaimer printed on each record is:

> This record is generated by a simulation prototype. Partner steps marked simulated did not involve real organisations. Quantities, meals and impact figures are estimates. Safe-window values are placeholders, not a validated food-safety policy. This record is designed to support the venue's own sustainability reporting. It is not an official certificate and does not confirm regulatory compliance.

Without configured model credentials or when a provider fails, supported AI operations can use the deterministic fallback. Open-Meteo weather access is a separate live network request and does not require an API key.

## Validation

Run backend tests:

```bash
cd backend
python3 -m unittest discover -s tests
```

Run frontend tests, build/type-check, and lint:

```bash
cd frontend
npm test
npm run build
npm run lint
```

## Data and project structure

The backend persists demo jobs, portal requests, and events in SQLite under `backend/data/`. The rescue workflow uses LangGraph; its current checkpointer is in-memory. Do not treat this local demo as production persistence.

```text
backend/
  app/
    ai/                    # optional model providers, router, and fallbacks
    domain/                # request models, recipients, and SQLite persistence
    graph/                 # rescue workflow
    integrations/simulated # mock partner and service adapters
  tests/                   # backend workflow and AI tests
frontend/
  src/
    lib/                   # API client and synchronized job state
    pages/                 # event hub, console, and partner portals
docs/                      # event lifecycle and design notes
evidence/                  # research and assumptions
```

## Known limitations

- This is a local/demo application, not a production service. Portal roles are not authenticated; per-job codes only simulate handover verification and do not establish identity.
- Partner, charity, compost, and logistics requests and cancellation notices are local simulated records. They do not reach external organizations.
- The safe-window duration, pickup ETA, buffer, and other process parameters are demo assumptions, not validated local food-safety policy.
- The LangGraph checkpointer is in-memory even though job/event records persist in SQLite.
- Open-Meteo weather is best-effort contextual data. It requires event coordinates and network access and does not determine food eligibility.
- Meals and CO2e figures in the audit are estimates, not verified impact measurements.
- Browser speech recognition depends on browser support and may require HTTPS when accessed from other devices. Typed input remains available.
- The optional AI providers may require trial or paid credentials and can be rate-limited or unavailable.

See [docs/DEPLOY.md](./docs/DEPLOY.md) for Railway deployment, backup/restore, and key rotation; see [docs/events.md](./docs/events.md) for the event lifecycle. Research and unverified assumptions are recorded under `evidence/`.
