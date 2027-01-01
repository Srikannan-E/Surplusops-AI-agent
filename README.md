# SafiOps

> Plan it, label it, track it, recover when the plan fails.

SafiOps is an AI-assisted surplus-food rescue coordination product, starting with event and banquet kitchens in Dubai. It helps venue teams record surplus, review food and event details, coordinate simulated recipient and collection steps, handle changes, and keep an auditable record of what happened.

> **Prototype and simulation disclaimer:** partner, charity, driver, and compost actions in this repository are simulations. The application does not contact or represent UAE Food Bank, charities, logistics companies, compost providers, government bodies, or regulators. SafiOps is not food-safety advice, a food-safety certifier, or authorization to donate or consume food.

This README is the project’s main orientation document: it summarizes the product concept, what the current code does, how the demo works, the business hypotheses, and a proposed path toward a real service. For deeper material, see [technical context](./MDs/technical_context.md), [business and pitch context](./MDs/business_pitch_context.md), [deployment instructions](./docs/DEPLOY.md), [event lifecycle](./docs/events.md), and the [evidence directory](./evidence/).

## 1. The problem and product idea

Events can leave kitchens with surplus food after service. Venue teams may have a short period to identify what remains, confirm its history, find a recipient, arrange collection, respond when a plan changes, and document the outcome. These steps may happen late at night and across several people and organizations.

SafiOps is intended to be the operational coordination and evidence layer around that workflow:

1. Capture the event, food, quantity, preparation time, and available provenance.
2. Help staff review and confirm the food details; do not let an AI model certify safety.
3. Calculate an illustrative time window and check basic deterministic eligibility conditions.
4. Offer an eligible batch to a recipient and provide a pickup estimate.
5. Record a decline, acceptance, partial acceptance, delay, withdrawal, replan, or fallback.
6. Track simulated custody steps and create a tamper-evident audit package.

The product aims to make coordination and documentation clearer. It does **not** create surplus, guarantee a recipient, establish that food is safe, or replace a venue’s food-safety procedures or authorized decision-makers.

### Why an agent rather than just a form?

**Slide-ready:** “A form captures details; SafiOps carries a time-sensitive rescue through human-reviewed intake, rule-based checks, simulated partner responses, re-planning, and an auditable record.”

The distinction is the coordinated, exception-aware workflow—not unrestricted autonomy. AI suggestions require human review, demo policy checks are deterministic, and partner actions are simulations.

## 2. Who it is for

### Initial customer hypothesis

- **Beachhead payer to validate:** hotels in Dubai with frequent banquets, conferences, and events, initially properties with active food-waste measurement and sustainability-reporting needs.
- **Likely buyer roles to interview:** hotel F&B, banquet operations, sustainability/ESG, operations, or general management.
- **Primary product user:** chef or person in charge confirming event and surplus details.
- **Operational participants:** recipient coordinators, drivers, venue managers, and sustainability/reporting staff.
- **Beneficiaries:** eligible community organizations and the people they serve.

These are target personas and hypotheses, not confirmed customers, users, or partners. Caterers, convention venues, event organizers, and institutional funders are possible later segments to validate.

### Why a venue might pay

The proposed value is the workflow and evidence—not payment for donated food:

- Record what was offered, accepted, declined, collected, diverted, or left unclaimed.
- Reduce manual coordination during time-sensitive event closeout.
- Keep a traceable decision and handover timeline for internal review.
- Prepare operational summaries that may support a venue’s own reporting.
- Make exceptions and failed plans visible rather than losing them in messages.

Potential staff-time savings, disposal savings, reporting value, and willingness to pay are **unproven**. SafiOps must not claim DET compliance, government approval, official certification, or a confirmed regulatory reporting template.

## 3. Product principles

1. **AI proposes; authorized people confirm.** Models can assist with extraction, matching, or explanations. They do not determine that food is safe.
2. **Policy gates stay deterministic.** Eligibility, required confirmations, deadlines, and state transitions are enforced by application rules, not free-form model output.
3. **Unknown means unknown.** Missing food history, identity, dietary provenance, weather, or partner information must not be silently invented.
4. **Prefer safety over recovery.** The current demo routes to compost or closes the rescue when its simulated checks do not allow human-food donation.
5. **Record the full plan history.** An accepted plan can later be cancelled or rerouted; the record should show both the initial decision and what changed.
6. **Keep the system honest.** Label simulated partners, estimated pickup times, demo policy values, and estimated impact.
7. **Protect rescue data by scope.** The event catalogue is common, while a rescue is private to its organizer’s browser session unless a scoped share link is provided.

## 4. How a rescue works today

### Event setup and intake

- The event catalogue is shared. A user can create an event with venue/contact details, pickup location, menu, and optional food-cooked time.
- Menu files can be used to draft menu details for review; AI-backed image extraction requires a configured vision provider. Extracted or suggested menu information is not automatically trusted.
- A user can start an event-based intake or a quick rescue. Intake may use typed descriptions and supported browser/device input.
- Staff confirm the relevant food and quantity details. Optional or unknown confirmations are represented as unknown rather than asserted as true.
- If there is no surplus, the workflow can record a no-surplus acknowledgement instead of creating a donation.

### Demo safety window

The intake confirmation asks staff to verify when the food was cooked, choose indoor air-conditioned or outdoor conditions, and identify cooked/perishable food or dry/low-risk food. The prototype calculates an illustrative time limit from those choices:

- Indoors uses an assumed 23°C; outdoors requires a current Open-Meteo temperature.
- Cooked/perishable food uses a 4-hour limit below 25°C, 2 hours from 25°C to below 32°C, and 1 hour at 32°C or above.
- The explicitly selected dry/low-risk category uses a 6-hour limit.
- The calculation starts from the entered cooked time. At least 60 minutes must remain before the prototype permits an off-site offer; the separately displayed pickup ETA is a 20-minute demo estimate.
- If live outdoor weather is unavailable, the application makes no outdoor estimate and does not send an offer.

These are **user-supplied prototype assumptions**, not validated UAE food-safety thresholds or approved regulatory guidance. The temperature-danger-zone reference and time limits shown in the UI are not a food-safety determination and must not be used to decide whether food is safe to eat or donate. Follow venue procedures and applicable authority guidance; a real deployment requires qualified food-safety review and approved jurisdiction-specific policies.

### Recipient, logistics, and fallback flow

1. The application evaluates the confirmed details using its demo rules.
2. Eligible food is always offered to the simulated UAE Food Bank first. Only after a Food Bank decline does the application offer it to a simulated charity, and only when the estimated pickup still fits within the remaining prototype time.
3. A partner can accept, decline, partially accept, or provide a message. The application records the agent’s interpretation and the workflow outcome.
4. An accepted offer creates simulated handover credentials and can create a simulated logistics request.
5. If the Food Bank declines too late for the estimated charity pickup, the charity offer is not sent and compost is requested. A charity decline or an acceptance that no longer fits the pickup-time gate also routes to compost. If the countdown fully expires, active offers and logistics are cancelled and the organizer is asked to request compost or close the plan.
6. The organizer, partner portals, and dashboard can see the current status and recent rescue history for the authorized rescue.

Estimated pickup timestamps are estimates derived from configured demo ETAs; they are not appointments or live routing guarantees. No real partner is contacted and no driver is dispatched.

### One conversation with the agent

The organizer dashboard and simulation portals provide a single message composer. It is intended for:

- Questions about the current rescue, such as status, pickup location, ETA, or recorded weather.
- Questions about SafiOps and its demo workflow.
- Partner offer responses when a partner has an open offer.
- Operational updates such as delays, changed quantities, rejected items, or withdrawal.

The application routes messages to its context-answer, partner-reply, or operational-update path. Routing and agent support are bounded by deterministic workflow rules; a general question does not grant permission to change rescue state. The current general SafiOps explanation is informational, not an unrestricted general-purpose chatbot.

Cancellation requests from the organizer or a scoped simulation portal require a separate confirmation before the rescue is closed. On confirmation, the application records the reason, updates the shared rescue status, and creates simulated cancellation notices for recipients and any active collection service. SafiOps explanations can retrieve relevant citations from the bundled [evidence register](./evidence/EVIDENCE.md); this is a small local reference lookup, not live web search, and cited claims remain bounded by each source’s recorded grade/read status.

### Records and impact figures

- Job events are stored as a hash-chained event history.
- The application can produce JSON and PDF audit records from server-side job data and event history.
- Meal and CO₂e values, when shown, are estimates derived from configured factors and recorded quantities—not independently verified impact.
- Audit packages are designed to support a venue’s own recordkeeping; they are not official certificates, government submissions, or proof of regulatory compliance.

## 5. Current implementation

### Application components

| Layer | Current implementation |
|---|---|
| Web UI | React 19, TypeScript, Vite, and `react-router-dom` |
| API | Python 3.12, FastAPI, and Pydantic |
| Workflow | LangGraph workflow implementation plus application-level deterministic orchestration and policy checks |
| Data | SQLite for jobs, events, partner simulation records, settings, and audit history |
| AI providers | Optional Gemini and NVIDIA adapters, provider ordering, bounded calls, validation, and deterministic fallbacks |
| Weather | Best-effort Open-Meteo request when coordinates are present |
| Deployment | One Docker service serves the built frontend through FastAPI; Railway deployment guidance is provided |

### Session isolation and shared links

- Event records are common to users.
- A newly created rescue is associated with its organizer’s browser session; the backend does not expose a global active rescue to unrelated sessions.
- Job reads and actions use signed capabilities scoped to a batch and a role (organizer, Food Bank, driver, charity, or compost).
- Partner URLs/QR codes are bearer capabilities: anyone who possesses a valid link can use the scope encoded in that link until it expires. Share links only with the intended participant and do not post them publicly.
- Capabilities currently expire after 180 days. Production identity, account lifecycle, shorter configurable capability lifetimes, and revocation management remain future hardening work.
- The application polls the authorized job for updates. The current deployment is single-instance; SQLite and in-process behavior must not be scaled horizontally.

### Current UI routes

| Route | Purpose |
|---|---|
| `/` | Shared event catalogue, event management, quick rescue, and session rescue entry |
| `/intake` | Rescue intake and live organizer dashboard |
| `/portal/food-bank` | Simulated Food Bank inbox and collection view |
| `/portal/charity` | Simulated charity view |
| `/portal/compost` | Simulated compost request/collection view |
| `/portal/driver` | Simulated driver handover view |

Compatibility redirects also exist for older portal route names. The main operational pages use the current authorized rescue context rather than a cross-user global job.

## 6. Demo stories and controls

The demo includes preset stories to exercise common outcomes:

| Story | Intended walkthrough |
|---|---|
| Bigger than expected | First recipient declines; a later recipient may accept |
| Nothing left | Record no surplus and close without a donation |
| Nobody can take it | Recipient declines lead to the compost fallback |

Demo controls can select a story, adjust the demo clock, and expose role-scoped portal links/QRs. The 60× clock is for demonstration and does not represent real elapsed time. Use synthetic data in the public demo.

### Two-minute demo video run of show

| Time | Show | Suggested narration |
|---|---|---|
| 0:00–0:15 | Introduce a synthetic hotel event and its surplus-food coordination problem. | “After an event, staff have a short window to confirm surplus, coordinate a recipient, and preserve what happened.” |
| 0:15–0:35 | Open **Bigger than expected** and show intake details and the human review/confirmation step. | “The system can suggest or organize intake details, but staff review and confirm them before the workflow proceeds.” |
| 0:35–0:55 | Show the dashboard’s time estimate and weather context if it is available. | “This demo uses an illustrative time rule. Weather is shown only when the live lookup succeeds; neither is food-safety advice.” |
| 0:55–1:20 | Open the simulated recipient view and show the preset’s decline and next recipient attempt/status. | “A simulated response changes the workflow, and the rescue history keeps the decision visible. No real partner is contacted.” |
| 1:20–1:45 | Open the rescue record/PDF and show its event history and timestamps. | “The record preserves the sequence of actions for review; it is not an official certificate or proof of collection.” |
| 1:45–2:00 | Close on the prototype’s scope and next validation step. | “Next we need to test this workflow with hotel teams and approved partners, then measure time, outcomes, and operating cost.” |

**Keep the claims matched to the screen:** the “Bigger than expected” preset is described as a decline followed by a later recipient attempt; it does not guarantee that compost fallback, driver cancellation, live weather, or every other branch will occur in that one run. If you need to demonstrate the compost path, use the **Nobody can take it** preset as a separate short cut. Only call weather live when the UI actually shows a successful lookup, and only describe a PDF/audit record that you have opened during rehearsal.

## 7. Business model and profit plan — hypotheses, not results

### Revenue model to test

The leading hypothesis is B2B SaaS sold per property, with package boundaries based on event/rescue volume and reporting needs. Possible paid components to test:

- Core venue subscription for intake, coordination, history, and reporting.
- Higher tiers for multi-property oversight, retention, analytics, or workflow configuration.
- Optional post-event or monthly reporting packages, if customers value them.

Do not charge per kilogram donated or rank recipients by payment. Such incentives could conflict with the product’s purpose and trust model. A free public/community discovery layer may be considered later, but it is not required for initial venue value.

### Indicative price hypotheses

These are exploratory anchors from the project’s business notes—not approved prices, quotes, or evidence of willingness to pay:

| Segment hypothesis | Indicative monthly price |
|---|---:|
| Boutique or standalone venue | AED 800 |
| Standard venue | AED 1,200–1,500 |
| Large resort or convention venue | AED 2,200 |

Validate price, budget owner, procurement steps, sales cycle, implementation effort, and required integrations through customer discovery and paid pilots.

### Profitability model

Measure unit economics per venue and per rescue before making profitability claims:

```text
Monthly venue contribution =
  subscription revenue
  - variable rescue costs
  - hosting/support allocation

Variable rescue cost =
  model usage + hosting + messaging + external API/vendor charges

Break-even venues =
  ceiling(monthly fixed company costs / average monthly venue contribution)

CAC payback months =
  customer acquisition cost / monthly venue contribution
```

Track onboarding, integrations, customer support, sales labor, cloud/database, model tokens, weather/routing APIs, messaging, payment fees, churn, and taxes. Tag each number as **MEASURED**, **ESTIMATE**, or **TARGET**, and retain its period, source, and formula.

The current project has no validated customer revenue, cost per rescue, customer acquisition cost, customer retention, or venue-level savings. The price and margin examples in [business pitch context](./MDs/business_pitch_context.md) are placeholders only; do not present them as forecast, traction, or proof of profit.

### Worked unit-economics example — illustrative only

This example shows how to test the model; **none of these operating-cost or overhead figures are measured SafiOps costs or supplier quotes**.

| Monthly per-venue assumption | Amount |
|---|---:|
| Standard venue subscription hypothesis | AED 1,500 |
| Shared hosting/data allocation (estimate) | AED 150 |
| AI usage allowance (estimate) | AED 150 |
| Weather/routing services allowance (placeholder; provider terms to verify) | AED 50 |
| Support allocation (estimate) | AED 300 |
| **Illustrative contribution per venue** | **AED 850** |

With an assumed **AED 30,000/month fixed operating-cost pool**, the simple break-even estimate is `ceiling(30,000 / 850) = 36 venues`. This excludes acquisition costs, one-time onboarding and integrations, payment fees, taxes, and costs above the stated allowances. Actual AI usage, hosting, support, and data-provider costs must be measured in a pilot and replaced with supplier quotes before using this as a forecast.

### Go-to-market experiments

Possible channels to test—not existing partnerships—include direct outreach to hotel F&B/banquet/sustainability roles, hospitality associations and events, mentor introductions, food-waste technology providers, and referrals from relevant community organizations. Outreach does not imply endorsement or partnership.

Evidence to collect before claiming product-market fit:

1. Interviews with kitchen, banquet, and sustainability decision-makers.
2. Observed manual-vs-SafiOps workflow time, errors, and exception handling.
3. Pilot usage, rescue outcomes, recipient response times, and user feedback.
4. Measured direct costs and venue-level savings, where verifiable.
5. Paid conversion, renewal, support burden, and procurement-cycle data.
6. Properly sourced and dated market-sizing inputs.

## 8. Roadmap

The following is a proposed sequence, not a statement that these features exist today.

### Phase A — Validate the prototype

- Rehearse end-to-end flows and expand scenario tests for expiry, decline, acceptance, withdrawal, partial acceptance, and no-surplus.
- Test usability with kitchen and operations staff; record failures and revisions.
- Validate the intended buyer, pricing, workflow value, and data requirements.
- Obtain qualified review of all food-safety assumptions and decide whether a real pilot is appropriate.

### Phase B — Build a controlled pilot foundation

- Replace demo timing rules with reviewed, versioned jurisdiction policy packs; keep AI outside eligibility authority.
- Add durable workflow checkpointing and reliable job recovery.
- Add production identity, organization/venue tenancy, permissions, audit access controls, retention, and revocation.
- Move from single-instance SQLite to a production database and managed event/worker infrastructure before horizontal scaling.
- Add idempotent, monitored adapters and sandbox/live separation for each approved external partner.
- Add privacy review, threat modeling, rate limits, upload limits, backup/restore drills, alerting, and operational support procedures.

### Phase C — Prove business value and expand carefully

- Run paid or explicitly sponsored pilots with measurable success criteria.
- Measure coordination time, successful eligible handovers, failure/fallback rates, record completeness, partner response, user trust, and direct costs.
- Validate the Dubai operating model and local requirements with qualified stakeholders.
- Add additional jurisdictions only with local policy, legal review, partners, and localized workflows.
- Consider a community discovery product only after recipient operations and safety controls are proven.

## 9. Known limitations and readiness

This repository is a single-instance simulation/demo, not a production food-rescue service.

- No real recipient, charity, logistics, compost, or government integration is active.
- Current timer thresholds, ETA, buffer, and safety checks are illustrative assumptions requiring qualified review.
- SQLite deployment, in-memory LangGraph checkpointer, and in-process runtime are not multi-instance infrastructure.
- Signed share links are bearer credentials, not participant identity. A recipient can forward a link.
- Production identity/organization management, comprehensive rate limiting, upload quotas, and production observability are not implemented.
- AI providers can be unconfigured, rate-limited, or unavailable; some tasks fall back deterministically.
- Open-Meteo is a live contextual data source but is not a safety authority and may be unavailable.
- Browser speech recognition depends on browser/device support and permissions; typing remains available.
- The app does not prove that a food item was handled safely or physically collected/delivered.
- Impact calculations are estimates unless explicitly backed by measured, documented data.

Do not use the system to authorize real food handling, donation, or consumption. Before real-world use, complete safety, legal, privacy, security, operational, and partner reviews.

## 10. Run locally

Use two terminals from the repository root.

### Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

The API is available at `http://localhost:8000`; OpenAPI docs are at `http://localhost:8000/docs`.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. To point the frontend to another backend origin:

```bash
VITE_API_BASE_URL=http://localhost:8000 npm run dev
```

For phone testing on the same Wi-Fi, open the frontend using the computer's LAN hostname or IP and allow the phone to reach port 8000 on that computer. A configured `localhost` API URL is automatically changed to the current LAN host during development. In a deployed app, keep the API same-origin or configure a publicly reachable API URL; a phone's `localhost` refers to the phone, not the computer serving the app. Use HTTPS for browser location and speech features where required. Keep provider credentials in `backend/.env`; never place secrets in frontend variables or source control. Start from [backend/.env.example](./backend/.env.example).

### Deployment

See [docs/DEPLOY.md](./docs/DEPLOY.md) before deploying. It describes the single-instance Docker/Railway setup, volume, environment variables, health checks, and backup steps. Keep the public demo in simulation mode.

## 11. Configuration reference

The main supported variables are listed here; see [backend/.env.example](./backend/.env.example) for the complete template.

| Variable | Purpose |
|---|---|
| `ENVIRONMENT` | `production` enables startup checks for production secrets |
| `DATA_DIR` | SQLite data directory; use a persistent volume for deployment |
| `DATABASE_URL` | SQLite connection URL; PostgreSQL is not currently supported |
| `PUBLIC_BASE_URL` | Public origin used when generating links and QR codes |
| `ALLOWED_ORIGINS` | Comma-separated CORS origin allowlist |
| `DEMO_ADMIN_TOKEN` | Backend-only production secret validated at startup; never sent to or entered in the browser |
| `PORTAL_CAPABILITY_SECRET` | HMAC signer for scoped partner capabilities; minimum 32 characters in production |
| `AI_PROVIDER_ORDER` | Provider order, normally `nvidia,gemini,fallback` |
| `AI_CALLS_PER_JOB_MAX` | Maximum model calls before deterministic fallback |
| `AI_CACHE_ENABLED` | Controls provider response cache |
| `GEMINI_API_KEY` | Optional Gemini credential |
| `NVIDIA_API_KEY` and model variables | Optional NVIDIA chat/vision configuration |
| `RECORD_TIMEZONE` | Timezone used in generated records; default is `Asia/Dubai` |
| `MEALS_PER_KG` | Estimate factor used for meal counts |
| `CO2E_KG_PER_KG`, `CO2E_FACTOR_SOURCE` | Optional sourced CO₂e estimation factor |
| `RECORD_FONT_PATH` | Optional Unicode TrueType font path for PDF generation |

## 12. Tests and quality checks

Backend tests:

```bash
cd backend
python3 -m unittest discover -s tests
```

Frontend tests, TypeScript check/production build, and lint:

```bash
cd frontend
npm test
npm run build
npm run lint
```

### Verification snapshot

Locally run on **2026-12-29** against this worktree:

| Check | Result |
|---|---|
| Backend `python3 -m unittest discover -s tests` | **137 tests passed** |
| Frontend `npm test` | **77 tests passed** across 3 test files |
| Frontend `npm run build` | **Passed** — TypeScript project check and Vite production build |

These are automated prototype checks, not production uptime, partner-integration, or real-world food-safety validation.

## 13. Repository map

```text
backend/
  app/
    ai/                    # provider adapters, routing, judgement, and fallbacks
    domain/                # models, safety-window demo policy, records, SQLite storage
    graph/                 # LangGraph rescue workflow
    integrations/simulated # local partner and service simulations
  tests/                   # backend workflow, API, safety, and record tests
frontend/
  src/
    components/            # shared UI components
    lib/                   # API client, session capabilities, job synchronization
    pages/                 # event hub, organizer console, and simulation portals
docs/                      # deployment and lifecycle documentation
MDs/                       # product, technical, business, and demo context
evidence/                  # source register and research artifacts
```

## 14. Business and product claim discipline

- Distinguish **implemented**, **simulated**, **planned**, **estimated**, and **measured**.
- Do not claim a real partner integration, partnership, endorsement, government approval, or certification without written evidence and permission.
- Do not claim safety, donation eligibility, or compliance based on an AI response.
- Do not claim time saved, disposal costs avoided, emissions reduced, customer demand, or profitability without a documented method and evidence.
- Date and cite external market or regulatory claims; verify exact source language before using it.

Further assumptions and supporting source notes are maintained in [business pitch context](./MDs/business_pitch_context.md) and [evidence](./evidence/).
