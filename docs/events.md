# Event lifecycle and audit events

SafiOps uses one persisted active job as the source of truth. Commands are validated by the API, stored as hash-chained events, and published to console and portal clients through SSE with polling fallback. Clients do not own authoritative state.

## Event and intent data

An event card contains:

```text
Event {
  id, name, type, venue, pickup_location, location_latitude?, location_longitude?,
  start, end, guest_count, contact, status,
  menu_items: MenuItem[]
}

MenuItem {
  id, name, category, allergens[], halal, diet_tags[],
  planned_qty, holding, serving, source, confirmed
}
```

Menu allergens and halal details are venue-declared. AI extraction creates drafts; a manager confirms the event menu before saving it.

Creating an event card automatically creates one simulated Food Bank inbox notice with its event name, confirmed menu, venue, contact, pickup address, event time, and guest count. Editing an event does not create another notice. Deleting an event removes its associated notice from the simulated Food Bank inbox; notices for other events remain unchanged. Event notices are separate from active rescue offers and do not mean a real Food Bank was contacted or acknowledged the notice. A card without a menu is still recorded with the other available details and an explicit empty menu.

The job keeps a `DonationIntent`:

```json
{
  "status": "standby | confirmed | cancelled_no_surplus",
  "size_class": "none_likely | small | medium | large | null",
  "is_estimate": true
}
```

`size_class` is a non-binding estimate. Its quantitative thresholds are unset; do not infer kilograms from a size class. The confirmed end-of-service weight replaces the estimate.

The `reconcile` object stores explicit variance signals, confirmed actual weight, unsafe or compost-only items, event delay, and per-dish recipient acceptance. A recipient accepting only part of an offer must also enter the estimated weight for the accepted dishes; otherwise the command is rejected.

## State transitions

```text
DRAFT / EVENT_READY
  ├─ HEADS_UP_SENT → standby (estimated, non-binding)
  │    └─ SLOT_ACKNOWLEDGED
  ├─ END_OF_SERVICE_CONFIRMED(nothing_left)
  │    └─ HEADS_UP_CANCELLED (if sent) → slot released → SEALED(no_surplus)
  └─ END_OF_SERVICE_CONFIRMED(some_left | not_sure)
       ├─ no heads-up → ADHOC_REQUESTED
       └─ photo analysis and chef confirmation
            ├─ cooked time + venue setting + food type + staff confirmation → estimate → OFFERING
            └─ uncertain / unsafe → compost-only path

OFFERING → OFFER_ACCEPTED | OFFER_DECLINED → REPLAN
  → COLLECTION_DISPATCHED → PICKUP_CONFIRMED → DELIVERY_CONFIRMED → AUDIT_SEALED
  → WINDOW_EXPIRED → COMPOST_REQUESTED → COMPOST_ACCEPTED
       → COMPOST_SCHEDULED → COMPOST_CONFIRMED → AUDIT_SEALED
```

The countdown stays stopped in `DRAFT`. Before confirming surplus, venue staff must provide the cooked time, choose indoor or outdoor conditions, choose the food type, and confirm the displayed estimate. Indoors uses an assumed 23°C; outdoors requires a live Open-Meteo reading. The prototype applies the illustrative time bands shown in the intake screen and requires at least 60 minutes to remain before an off-site offer can be sent. Outdoor estimates fail closed when live weather is unavailable. These time bands are not verified UAE guidance or a food-safety determination. Without confirmation that food is untouched and its handling history is known, deterministic policy prevents offers to people. `not_sure` can be reviewed and explicitly changed to `some_left`; a no-surplus outcome is final.

The dashboard and portals display time remaining in the prototype estimate; it is not a validated food-safety limit or advice. They do not apply a second client-side countdown. The job snapshot poll refreshes once per second, so the selected demo clock speed is applied only by the backend. Weather affects the calculation only when outdoor is selected; indoor uses the stated 23°C assumption.

Every `OFFER_SENT` includes an `estimated_pickup_at` timestamp. The current prototype ETA is a roughly 20-minute demo estimate, not live routing; no real recipient coordinates or route service are configured, so it must not be presented as accurate travel time. The server recalculates the prototype estimate before sending an offer and blocks offers if the 60-minute minimum or demo ETA check fails. If an accepted plan is later cancelled, `RESCUE_PLAN_CANCELLED` records notices to both recipient simulations and, when logistics has started, the logistics simulation. The console's accepted/tracking panel displays plan events newest first.

The Food Bank portal shows event-card notices while the job is in `DRAFT`; when a rescue starts, it replaces that notice view with the current rescue offer rather than appending the offer to the event details. After acceptance, the dashboard displays the driver's one-time pickup code. Once pickup is recorded, the Food Bank portal's accepted-offer view displays the one-time delivery PIN for the driver to confirm handover; the PIN endpoint is available only after pickup. Accepted-job snapshots restore missing pickup credentials for older jobs; scheduler persistence preserves private credentials while omitting them from public snapshots.

## Commands and event mapping

Commands are submitted to `POST /api/jobs/{batch_id}/commands` with an idempotency key. The server validates the actor and state, updates the job snapshot, appends events, and broadcasts the new snapshot.

| Command | Actor | Event(s) |
|---|---|---|
| Event card created / deleted | organiser | Create / remove the matching simulated Food Bank request record with `SIMULATED_EVENT_NOTICE_SENT` status; event edits do not create inbox records |
| Event selection | chef | `EVENT_READY` |
| `HEADS_UP_SENT` | organiser | `HEADS_UP_SENT`, `TOOL_CALL(send_heads_up)` |
| `SLOT_ACKNOWLEDGED` | recipient | `SLOT_ACKNOWLEDGED` |
| `REMINDER_SENT` | organiser | `REMINDER_SENT`, `TOOL_CALL(send_reminder)` |
| `END_OF_SERVICE_CONFIRMED` | chef | `END_OF_SERVICE_CONFIRMED`; no-surplus also cancels/releases and seals |
| `CHEF_CONFIRMED` | chef | `ITEMS_PROPOSED`, `CHEF_CONFIRMED`, `SURPLUS_CONFIRMED`, `WINDOW_COMPUTED` |
| Partial recipient acceptance | recipient | `INSPECTION_RESULT`, `REQUEST_UPDATED`, `OFFER_ACCEPTED` |
| Recipient acceptance / pickup / delivery | recipient / driver | Acceptance generates one-time pickup and delivery credentials; `PICKUP_CONFIRMED`, `DELIVERY_CONFIRMED` record custody |
| `COMPOST_ACCEPTED` | composter | Partner accepts the simulated booking |
| `COMPOST_SCHEDULED` | composter | Partner proposes and records a timezone-aware future collection time |
| Compost collection | composter | `COMPOST_CONFIRMED`, `AUDIT_SEALED`; OTP confirms collection, not booking acceptance |

Pickup addresses are entered by the venue. Device coordinates are optional and require browser location permission; coordinates are shown to simulated recipient portals as location context, not as verified directions.

Existing event names such as `OFFER_SENT`, `OFFER_ACCEPTED`, `OFFER_DECLINED`, `REPLAN`, `RESCUE_PLAN_CANCELLED`, `ESCALATED`, `HUMAN_TAKEOVER`, `WINDOW_EXPIRED`, `COMPOST_REQUESTED`, `DEMO_CLOCK_CHANGED`, `JOB_RESET`, and `AUDIT_SEALED` remain unchanged. Tool activity uses `TOOL_CALL`, `POLICY_BLOCK`, or `FALLBACK`.

The event envelope includes event ID, sequence, timestamp, actor, simulated flag, type, payload, previous hash, and hash. One-time pickup, delivery, and compost codes are not included in public snapshots or audit event payloads.

## Assumptions

All partner records and partner acknowledgements are simulations. The size-class labels, standby workflow, reminder timing, and any collection slot are illustrative and unverified. They must not be presented as UAE Food Bank requirements. The venue enters the cooked time and selects indoor or outdoor conditions; SafiOps then calculates an illustrative prototype estimate using the disclosed assumptions above. These assumptions are not verified UAE requirements or a food-safety determination. The displayed pickup ETA is a prototype estimate, not a live routing result or guarantee.
