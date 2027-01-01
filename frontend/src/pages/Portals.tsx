import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { AgentMessage } from '../components/AgentMessage'
import { getRecipientDeliveryPin, getRecipientHandoverDetails, getRecords, hasPortalCapability, normalizeOneTimeCode, sendPartnerReply, sendSurpriseUpdate } from '../lib/api'
import { useJobSync } from '../lib/useJobSync'
import type { DemoJob, PortalRecord } from '../types'
import './JobConsole.css'

function clockText(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function displayDateTime(value?: string | null) {
  if (!value) return 'Not provided'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Not provided' : date.toLocaleString()
}

function SafeWindowStatus({ job }: { job: DemoJob }) {
  const [monotonicNow, setMonotonicNow] = useState(() => performance.now())
  const snapshotAt = useRef(performance.now())
  const snapshotKey = `${job.server_time}:${job.remaining_safe_seconds}:${job.clock_speed}`
  const started = job.status !== 'DRAFT'
  const terminal = ['SEALED', 'WINDOW_EXPIRED'].includes(job.status)
  useEffect(() => {
    snapshotAt.current = performance.now()
    setMonotonicNow(snapshotAt.current)
  }, [snapshotKey])
  useEffect(() => {
    if (!started || terminal) return
    const timer = window.setInterval(() => setMonotonicNow(performance.now()), 1000)
    return () => window.clearInterval(timer)
  }, [started, terminal])
  const elapsed = !terminal
    ? Math.max(0, (monotonicNow - snapshotAt.current) / 1000) * Math.max(1, job.clock_speed)
    : 0
  const remaining = started
    ? Math.max(0, Math.ceil(job.remaining_safe_seconds - elapsed))
    : job.remaining_safe_seconds
  const expiresAt = started
    ? new Date(Date.now() + remaining / Math.max(1, job.clock_speed) * 1000)
    : null
  return <section aria-label="Prototype food time estimate countdown" className={`safe-window-status${remaining <= 900 && started && !terminal ? ' safe-window-urgent' : ''}`}>
    <div><strong>Time remaining in prototype estimate</strong><span>{!started ? 'Starts when the kitchen confirms the food' : terminal ? 'Estimate ended' : `Demo clock ${job.clock_speed}×`}</span></div>
    <strong className="safe-window-clock" aria-live="off">{started ? clockText(remaining) : 'Not started'}</strong>
    {started && expiresAt && !terminal && <small>Prototype estimate ends · {expiresAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</small>}
    {started && terminal && <small>Countdown stops when the estimate expires or the plan is complete</small>}
    <p>This timer comes from a prototype calculation, not an official UAE food-safety rule or a safety approval.</p>
  </section>
}

function defaultCollectionTime() {
  const date = new Date(Date.now() + 60 * 60_000)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}

function pickupLocationText(job: DemoJob) {
  const coordinates = job.pickup_location_coordinates
  if (!coordinates) return job.pickup_location || job.venue_name
  return `${job.pickup_location || job.venue_name} · ${coordinates.latitude.toFixed(5)}, ${coordinates.longitude.toFixed(5)}`
}

function PortalFrame({ children, error, reconnecting, serviceName }: {
  children: ReactNode
  error: string
  reconnecting: boolean
  serviceName: string
}) {
  const { job, refresh } = useJobSync()
  return <main className="portal-screen">
    <header className="portal-header"><strong className="portal-service-name">{serviceName}</strong><div className="portal-header-badges">{job?.clock_speed === 60 && <span className="clock-badge">Sped up</span>}<span className="simulated-tag">DEMO ONLY</span></div></header>
    {reconnecting && <div className="portal-reconnect" role="status">◌ Reconnecting to the demo job…</div>}
    {error && <div className="portal-error" role="alert"><span>{error}</span>{!reconnecting && <button className="button button-outline" onClick={() => void refresh()} type="button">Retry</button>}</div>}
    {children}
    <footer className="portal-footer">Demo portal · no external service contacted</footer>
  </main>
}

function PortalLoading({ title }: { title: string }) {
  return <div className="portal-loading" aria-live="polite"><span className="spinner" />Connecting to the active food plan…<small>{title}</small></div>
}

function RescueCancellationStatus({ job }: { job: DemoJob }) {
  const cancellation = [...job.events].reverse().find((event) => event.type === 'RESCUE_PLAN_CANCELLED')
  const message = cancellation?.payload.message ?? cancellation?.payload.reason
  return <section aria-label="Food pickup cancellation status" className="portal-state-card stopped-state" role="status">
    <span className="state-symbol">i</span>
    <h2>Rescue plan cancelled</h2>
    <p>{typeof message === 'string' ? `${message} Do not collect. Check the latest update in the shared activity record.` : 'This food pickup plan was stopped. Do not collect. Check the latest update in the shared activity record.'}</p>
  </section>
}

function SafetyHoldStatus({ job }: { job: DemoJob }) {
  const missing = job.events
    .filter((event) => event.type === 'SAFETY_DETAILS_NOT_PROVIDED')
    .flatMap((event) => Array.isArray(event.payload.missing_details) ? event.payload.missing_details : [])
    .filter((detail): detail is string => typeof detail === 'string')
  const details = missing.map((detail) => detail === 'Food handling history is known'
    ? 'Food handling history was not confirmed'
    : detail === 'Food is untouched and has not been served'
      ? 'Untouched, unserved status was not confirmed'
      : detail)
  return <section className="portal-state-card safety-hold-state" role="status">
    <span className="state-symbol">i</span>
    <h2>Food donation not offered</h2>
    <p>Food Bank acceptance is unavailable because required kitchen details were not confirmed{details.length ? `: ${details.join('; ')}.` : '.'}</p>
    <p>Only review food for donation when the venue can confirm its handling history and that it has not been served.</p>
    <div className="offer-data">
      <div><span>Event</span><strong>{job.event_name}</strong></div>
      <div><span>Food</span><strong>{job.dishes.join(', ') || job.food_summary}</strong></div>
      <div><span>Food cooked at</span><strong>{displayDateTime(job.cooked_at)}</strong></div>
      <div><span>Estimated weight</span><strong>{job.estimated_weight_kg} kg</strong></div>
      <div><span>Pickup location</span><strong>{pickupLocationText(job)}</strong></div>
      <div><span>Venue contact</span><strong>{job.contact || 'Not provided'}</strong></div>
      <div><span>Request reference</span><strong>{job.batch_id}</strong></div>
    </div>
    <p className="portal-caveat">No food-bank or charity request was sent, so there is no accept/decline action. The prototype timer stopped when the plan moved to its safety fallback.</p>
  </section>
}

function NoDonationOfferStatus({ job }: { job: DemoJob }) {
  return <section className="portal-state-card" role="status">
    <span className="state-symbol">◌</span>
    <h2>No food donation offer is active</h2>
    <p>This plan is using its non-donation route. No Food Bank acceptance or collection action is available.</p>
    <div className="offer-data">
      <div><span>Food</span><strong>{job.dishes.join(', ') || job.food_summary}</strong></div>
      <div><span>Food cooked at</span><strong>{displayDateTime(job.cooked_at)}</strong></div>
      <div><span>Pickup location</span><strong>{pickupLocationText(job)}</strong></div>
      <div><span>Venue contact</span><strong>{job.contact || 'Not provided'}</strong></div>
    </div>
  </section>
}

function NoDriverPickupStatus() {
  return <section className="portal-state-card" role="status">
    <span className="state-symbol">◌</span>
    <h2>No food pickup is assigned</h2>
    <p>This plan has no Food Bank or charity delivery for logistics. Do not collect food; follow the latest shared activity record.</p>
  </section>
}

function ActiveFoodRequestNotice({ job, recipient }: { job: DemoJob; recipient: string }) {
  return <section aria-label="New food request" className="event-notice-card partner-request-notice" role="status">
    <div className="event-notice-title"><h2>Food request sent to {recipient}</h2><span>RESPONSE NEEDED</span></div>
    <p className="event-notice-simulation">Simulated request · no external service contacted</p>
    <dl className="event-notice-details">
      <div><dt>Food</dt><dd>{job.food_summary || job.dishes.join(', ')}</dd></div>
      <div><dt>Pickup location</dt><dd>{pickupLocationText(job)}</dd></div>
      <div><dt>Estimated pickup</dt><dd>{displayDateTime(job.estimated_pickup_at)}</dd></div>
      <div><dt>Venue contact</dt><dd>{job.contact || 'Not provided'}</dd></div>
    </dl>
    <p className="portal-caveat">The countdown is directly above. Accept or decline this request in the response card below.</p>
  </section>
}

function InactivePartnerRequestNotice({ job, targetTier }: { job: DemoJob; targetTier: 1 | 2 }) {
  const service = targetTier === 1 ? 'food-bank' : 'charity'
  const request = job.external_tracking?.find((item) => item.service === service)
  if (!request) return null
  const activeRecipient = job.current_tier === 1 ? 'UAE Food Bank' : 'Registered Charity'
  const status = request.status === 'declined'
    ? 'Declined'
    : request.status === 'accepted'
      ? 'Accepted, then closed'
      : 'No longer active'
  return <section aria-label="Previous food request details" className="event-notice-card partner-request-notice">
    <div className="event-notice-title"><h2>Food request details · {targetTier === 1 ? 'UAE Food Bank' : 'Registered Charity'}</h2><span>{status.toUpperCase()}</span></div>
    <p className="event-notice-simulation">This request is not awaiting a response. The active offer is with {activeRecipient}.</p>
    <dl className="event-notice-details">
      <div><dt>Food</dt><dd>{job.food_summary || job.dishes.join(', ')}</dd></div>
      <div><dt>Food cooked at</dt><dd>{displayDateTime(job.cooked_at)}</dd></div>
      <div><dt>Estimated amount</dt><dd>{job.estimated_weight_kg} kg</dd></div>
      <div><dt>Pickup location</dt><dd>{pickupLocationText(job)}</dd></div>
      <div><dt>Estimated pickup</dt><dd>{displayDateTime(request.estimated_pickup_at || job.estimated_pickup_at)}</dd></div>
      <div><dt>Venue contact</dt><dd>{job.contact || 'Not provided'}</dd></div>
    </dl>
    <p className="portal-caveat">Offers are handled one at a time in this demo. No accept or decline action is available for this earlier request.</p>
  </section>
}

export function RecipientPortalPage() {
  return <FoodBankPortalPage />
}

export function FoodBankPortalPage() {
  const { job } = useJobSync()
  const [tab, setTab] = useState<'inbox' | 'collection'>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'collection' ? 'collection' : 'inbox',
  )
  const canOpenLogistics = Boolean(job && hasPortalCapability(job.batch_id, 'driver'))
  const [accessNotice, setAccessNotice] = useState('')
  const serviceName = tab === 'inbox' ? 'UAE Food Bank' : 'Food Donation Logistics'
  const openLogistics = () => {
    if (!canOpenLogistics) {
      setAccessNotice('Open the Food Donation Logistics link shared from Demo controls to use pickup and delivery actions.')
      return
    }
    setAccessNotice('')
    setTab('collection')
  }
  return <div className="portal-tabs">
    <nav aria-label="Food Bank portal sections" className="portal-tab-list">
      <button aria-pressed={tab === 'inbox'} className="simple-secondary" onClick={() => setTab('inbox')} type="button">Event notices & food requests</button>
      <button aria-pressed={tab === 'collection'} className="simple-secondary" onClick={openLogistics} type="button">Food pickup & delivery</button>
    </nav>
    {accessNotice && <p className="portal-caveat portal-access-notice" role="status">{accessNotice}</p>}
    {tab === 'inbox'
      ? <RecipientPortalContent serviceName={serviceName} targetTier={1} />
      : canOpenLogistics
        ? <DriverPortalContent serviceName={serviceName} />
        : <section className="portal-state-card"><h2>Food Donation Logistics access needed</h2><p>Open the separate Food Donation Logistics link shared from Demo controls. Food Bank access does not include pickup and delivery actions.</p></section>}
  </div>
}

export function CharityPortalPage() {
  return <RecipientPortalContent serviceName="Registered Charity" targetTier={2} />
}

function RecipientPortalContent({ targetTier, serviceName }: { targetTier: 1 | 2; serviceName: string }) {
  const { job, loading, error, reconnecting, command, pending } = useJobSync()
  const [reason, setReason] = useState('')
  const [acceptedSelection, setAcceptedSelection] = useState<{ batchId: string; dishes: string[] } | null>(null)
  const [acceptedWeight, setAcceptedWeight] = useState('')
  const [pickupDetails, setPickupDetails] = useState<{ batchId: string; code?: string; error?: string } | null>(null)
  const [deliveryPin, setDeliveryPin] = useState<{ batchId: string; pin?: string; error?: string } | null>(null)
  const acceptedByThisPortal = targetTier === 1
    ? job?.selected_recipient === 'uae-food-bank'
    : Boolean(job?.selected_recipient && job.selected_recipient !== 'uae-food-bank')
  const offerAccepted = targetTier === 2
    && Boolean(job && job.status === 'ACCEPTED' && acceptedByThisPortal)
  useEffect(() => {
    if (!offerAccepted || !job) return
    let active = true
    void getRecipientHandoverDetails(job.batch_id).then((result) => {
      if (active) setPickupDetails({ batchId: job.batch_id, code: result.pickup_code })
    }).catch((cause: unknown) => {
      if (active) {
        setPickupDetails({
          batchId: job.batch_id,
          error: cause instanceof Error ? cause.message : 'Could not load the driver pickup code.',
        })
      }
    })
    return () => { active = false }
  }, [offerAccepted, job?.batch_id])
  const recipientPickedUp = job?.status === 'PICKED_UP' && acceptedByThisPortal
  useEffect(() => {
    if (!recipientPickedUp || !job) return
    let active = true
    void getRecipientDeliveryPin(job.batch_id).then((result) => {
      if (active) setDeliveryPin({ batchId: job.batch_id, pin: result.delivery_pin })
    }).catch((cause: unknown) => {
      if (active) {
        setDeliveryPin({
          batchId: job.batch_id,
          error: cause instanceof Error ? cause.message : 'Could not load the delivery PIN.',
        })
      }
    })
    return () => { active = false }
  }, [recipientPickedUp, job?.batch_id])
  if (loading || !job) return <PortalFrame error={error} reconnecting={reconnecting} serviceName={serviceName}><PortalLoading title={serviceName} /></PortalFrame>
  const awaiting = job.status === 'OFFERING' && job.current_tier === targetTier
  const delivered = job.events.some((event) => event.type === 'DELIVERY_CONFIRMED')
  const accepted = ['ACCEPTED', 'PICKED_UP'].includes(job.status) && job.selected_recipient
  const currentRecipient = targetTier === 1 ? 'UAE Food Bank' : 'Registered Charity'
  const presetAccepts = job.scenario === 'nothing_left' || job.scenario === 'happy_path'
    || ((job.scenario === 'bigger_expected' || job.scenario === 'decline_then_recover') && targetTier === 2)
  const presetReason = targetTier === 1 ? 'No capacity' : 'Pickup window too short'
  const presetLabel = presetAccepts ? 'Accept' : 'Decline'
  const selectedDishes = acceptedSelection?.batchId === job.batch_id ? acceptedSelection.dishes : job.dishes
  const acknowledgeHeadsUp = () => command('SLOT_ACKNOWLEDGED', 'recipient', { response: 'acknowledged' })
  const submit = async (type: 'OFFER_ACCEPTED' | 'OFFER_DECLINED') => {
    if (type === 'OFFER_DECLINED') {
      await command(type, 'recipient', { reason })
    } else {
      const partial = selectedDishes.length !== job.dishes.length
      if (partial) {
        // v2.1: use OFFER_PARTIALLY_ACCEPTED for partial selections
        await command('OFFER_PARTIALLY_ACCEPTED', 'recipient', {
          accepted_items: selectedDishes,
          accepted_weight_kg: Number(acceptedWeight),
        })
      } else {
        await command('OFFER_ACCEPTED', 'recipient', {
          accepted_items: selectedDishes,
        })
      }
    }
    setReason('')
  }
  const applyPreset = () => command(
    presetAccepts ? 'OFFER_ACCEPTED' : 'OFFER_DECLINED',
    'recipient',
    presetAccepts ? {
      accepted_items: selectedDishes,
      ...(selectedDishes.length !== job.dishes.length ? { accepted_weight_kg: Number(acceptedWeight) } : {}),
    } : { reason: presetReason },
  )
  return <PortalFrame error={error} reconnecting={reconnecting} serviceName={serviceName}>
    <div className="portal-content">
    <div className="portal-heading"><span className="step-kicker">{serviceName.toUpperCase()} · DEMO</span><h1>{accepted ? 'Food request accepted' : awaiting ? `Food request: ${job.estimated_weight_kg} kg of ${job.dishes.join(' and ')}` : 'Waiting for a food request'}</h1><p>Plan reference · {job.batch_id}</p></div>
    <SafeWindowStatus job={job} />
    {awaiting && <ActiveFoodRequestNotice job={job} recipient={currentRecipient} />}
    {!awaiting && job.status === 'OFFERING' && job.current_tier !== targetTier && (
      <InactivePartnerRequestNotice job={job} targetTier={targetTier} />
    )}
      {targetTier === 1 && job.status === 'DRAFT' && job.heads_up_sent ? <section className="offer-card">
        <div className="offer-partner"><span className="partner-avatar">♡</span><span><strong>Early event notice</strong><small>DEMO · estimate only</small></span><span className="offer-live">STANDBY</span></div>
        <div className="offer-data"><div><span>Event</span><strong>{job.event_name}</strong></div><div><span>Expected amount</span><strong>{job.donation_intent?.size_class ?? 'Not stated'} · Estimate</strong></div></div>
        <p className="portal-caveat">This is not a confirmed donation or collection. Confirmed food details follow the end-of-service check.</p>
        <button className="button button-primary portal-wide" disabled={pending || job.slot_acknowledged} onClick={() => void acknowledgeHeadsUp()} type="button">{job.slot_acknowledged ? 'Notice acknowledged' : 'Acknowledge notice'}</button>
      </section> : awaiting ? <section className="offer-card">
        <div className="offer-partner"><span className="partner-avatar">♡</span><span><strong>{currentRecipient}</strong><small>Food donation request</small></span><span className="offer-live">RESPONSE NEEDED</span></div>
        <div className="offer-dishes"><span>ESTIMATED PICKUP TIME</span><strong>{displayDateTime(job.estimated_pickup_at)}</strong></div>
        <div className="offer-data">
          <div><span>Event and venue</span><strong>{job.event_name} · {job.venue_name}</strong></div>
          <div><span>Food cooked at</span><strong>{displayDateTime(job.cooked_at)}</strong></div>
          <div><span>Estimated amount</span><strong>{job.estimated_weight_kg} kg</strong></div>
          <div><span>Venue contact</span><strong>{job.contact || 'Not provided'}</strong></div>
        </div>
        <div className="offer-dishes"><span>FOOD DETAILS</span><strong>{job.food_summary || job.dishes.join(', ')}</strong></div>
        <fieldset className="dish-acceptance"><legend>Choose the food you can accept</legend>
          {job.dishes.map((dish) => <label key={dish}><input checked={selectedDishes.includes(dish)} onChange={(event) => {
            const next = event.target.checked
              ? [...selectedDishes, dish]
              : selectedDishes.filter((item) => item !== dish)
            setAcceptedSelection({ batchId: job.batch_id, dishes: next })
          }} type="checkbox" />{dish}</label>)}
        </fieldset>
        {selectedDishes.length > 0 && selectedDishes.length < job.dishes.length && <label className="portal-field">Estimated weight for accepted dishes (kg) <span className="assumed-badge">Required for partial</span><input inputMode="decimal" min="0.1" max={job.estimated_weight_kg} step="0.1" type="number" value={acceptedWeight} onChange={(event) => setAcceptedWeight(event.target.value)} /></label>}
        <div className="offer-data"><div><span>Pickup point</span><strong>{pickupLocationText(job)}</strong></div><div><span>Allergens</span><strong>{job.allergens.join(', ') || 'None listed'}</strong></div><div><span>Halal status</span><strong>{job.halal_status}</strong></div></div>
        <p className="portal-caveat">Dietary details come from the venue and are not independently checked. An offer does not certify food safety.</p>
        <div className="preset-response"><span>Demo response: {presetLabel}{presetAccepts ? '' : ` · ${presetReason}`}</span><button className="text-button" disabled={pending} onClick={() => void applyPreset()} type="button">Use suggested response</button></div>
        <button className="button button-primary portal-wide" disabled={pending || selectedDishes.length === 0 || (selectedDishes.length !== job.dishes.length && (!acceptedWeight || Number(acceptedWeight) <= 0 || Number(acceptedWeight) > job.estimated_weight_kg))} onClick={() => void submit('OFFER_ACCEPTED')} type="button">Accept food donation request{selectedDishes.length < job.dishes.length ? ' (partial)' : ''}</button>
        <div className="decline-block"><span>Choose a reason if you can’t accept</span><div className="reason-chips">{['No capacity', 'Pickup time too short', 'Food type not accepted'].map((value) => <button aria-pressed={reason === value} className={`reason-chip${reason === value ? ' selected' : ''}`} key={value} onClick={() => setReason(value)} type="button">{value}</button>)}</div><button className="button button-outline portal-wide" disabled={pending || !reason} onClick={() => void submit('OFFER_DECLINED')} type="button">Decline food request</button></div>
      </section>       : delivered ? <section className="portal-state-card success-state"><span className="state-symbol">✓</span><h2>Food received</h2><p>The delivery PIN was confirmed and the handover is complete.</p></section>
        : accepted && targetTier === job.current_tier ? <section className="portal-state-card success-state"><span className="state-symbol">✓</span><h2>{job.status === 'PICKED_UP' ? 'Driver has collected the food' : 'Waiting for driver'}</h2><p>{job.status === 'PICKED_UP' ? 'Share this one-time delivery PIN with the driver at handover.' : `${currentRecipient} accepted the offer. Keep the food ready for the simulated pickup scan.`}</p>
          {job.status === 'ACCEPTED' && targetTier === 2 && acceptedByThisPortal && <div className="console-verification-code recipient-verification-code" aria-label="Pickup code for driver">
            <strong>Pickup code for driver</strong>
            {pickupDetails?.batchId === job.batch_id && pickupDetails.code
              ? <><span>{pickupDetails.code}</span><small>When the driver arrives to collect the food, give them this 8-digit code. They will enter it to confirm pickup.</small></>
              : <p role={pickupDetails?.error ? 'alert' : 'status'}>{pickupDetails?.error ?? 'Loading the pickup code…'}</p>}
          </div>}
          {job.status === 'PICKED_UP' && acceptedByThisPortal && <div className="console-verification-code recipient-verification-code" aria-label="Delivery PIN for driver">
            <strong>Delivery PIN for driver</strong>
            {deliveryPin?.batchId === job.batch_id && deliveryPin.pin
              ? <><span>{deliveryPin.pin}</span><small>When the driver arrives with the food, give them this 6-digit PIN to confirm the handover.</small></>
              : <p role={deliveryPin?.error ? 'alert' : 'status'}>{deliveryPin?.error ?? 'Loading the delivery PIN…'}</p>}
          </div>}
          {/* v2.1: transport confirmation */}
          {job.allocations && job.allocations.some(a => a.status === 'OFFERED' && a.recipient_id !== 'recipient-compost') && <form className="transport-confirm-form" onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            const who = (form.elements.namedItem('who') as HTMLInputElement).value
            const eta = Number((form.elements.namedItem('eta') as HTMLInputElement).value)
            const tempCtrl = (form.elements.namedItem('temp_controlled') as HTMLInputElement).checked
            void command('TRANSPORT_CONFIRMED', 'recipient', { who, eta_min: eta, temp_controlled: tempCtrl })
          }}>
            <h3 style={{ margin: '12px 0 8px', fontSize: '15px' }}>Confirm transport details <span className="assumed-badge">Required</span></h3>
            <label className="portal-field">Logistics provider / vehicle<input name="who" placeholder="e.g. Partner vehicle · Acme logistics" required /></label>
            <label className="portal-field">Estimated ETA (minutes)<input name="eta" type="number" min="1" max="120" defaultValue="20" required /></label>
            <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input name="temp_controlled" type="checkbox" />
              Temperature-controlled vehicle <span className="assumed-badge">Required for cooked items</span>
            </label>
            <button className="button button-primary portal-wide" disabled={pending} type="submit">Confirm transport</button>
          </form>}
          </section>
        : job.status === 'COMPOST_REQUESTED' && job.events.some((event) => event.type === 'SAFETY_DETAILS_NOT_PROVIDED')
          ? <SafetyHoldStatus job={job} />
          : job.cancelled ? <RescueCancellationStatus job={job} />
          : job.status === 'COMPOST_REQUESTED' ? <NoDonationOfferStatus job={job} />
          : <section className="portal-state-card"><span className="state-symbol">◌</span><h2>{job.heads_up_sent && !job.end_of_service_outcome ? 'Waiting for service to end' : 'No open offer'}</h2><p>{job.heads_up_sent ? 'The early notice is only an estimate. A confirmed offer will appear after the kitchen reports the extra food.' : 'An incoming offer will appear here after the kitchen confirms the food details.'}</p></section>}
      {targetTier === 1 && <EventNoticeInbox />}
      <RescueAgentPanel batchId={job.batch_id} partner={targetTier === 1 ? 'food_bank' : 'charity'} showPartnerDecision={awaiting} />
    </div>
  </PortalFrame>
}

function isRescueQuestion(text: string): boolean {
  const normalized = text.trim()
  return normalized.endsWith('?')
    || /^(what|where|when|who|why|how|can i|can we|do we|does|is|are|tell me|explain|describe|could you|would you)\b/i.test(normalized)
}

function isOperationalUpdate(text: string): boolean {
  return /\b(delay(?:ed)?|late|running behind|vehicle|driver|truck|weather|temperature|location changed|dish rejected|quantity changed|withdraw(?:al|ing|n)|cancel(?:led|ing)?)\b/i.test(text)
}

function RescueAgentPanel({ batchId, partner, showPartnerDecision = false }: {
  batchId: string
  partner?: 'food_bank' | 'charity' | 'compost'
  showPartnerDecision?: boolean
}) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [cancellationReason, setCancellationReason] = useState('')

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPending(true)
    setError('')
    setMessage('')
    try {
      const submittedText = text.trim()
      const shouldSubmitPartnerDecision = Boolean(
        partner
        && showPartnerDecision
        && !isRescueQuestion(submittedText)
        && !isOperationalUpdate(submittedText),
      )
      const result = shouldSubmitPartnerDecision && partner
        ? await sendPartnerReply(batchId, partner, submittedText)
        : await sendSurpriseUpdate(batchId, submittedText)
      if ('cancellation_confirmation_required' in result && result.cancellation_confirmation_required) {
        setCancellationReason(submittedText)
        setMessage('')
      } else {
        setMessage(result.reply)
      }
      setText('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your message could not be sent.')
    } finally {
      setPending(false)
    }
  }

  const confirmCancellation = async () => {
    setPending(true)
    setError('')
    try {
      const result = await sendSurpriseUpdate(batchId, cancellationReason, true)
      setMessage(result.reply)
      setCancellationReason('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The food plan could not be cancelled.')
    } finally {
      setPending(false)
    }
  }

  return <section aria-label="Service messages" className="offer-card portal-surprise-update">
    <form onSubmit={(event) => void submit(event)}>
      <h2>Service messages</h2>
      <label className="portal-field">Ask a question or send an update<textarea maxLength={1200} required value={text} onChange={(event) => setText(event.target.value)} placeholder="Ask about this food plan, reply to a request, or report a change…" /></label>
      {showPartnerDecision && <p className="portal-caveat">Your message will be recorded as a request response or an update based on what you write.</p>}
      <button className="button button-outline portal-wide" disabled={pending || !text.trim()} type="submit">{pending ? 'Reviewing message…' : 'Send service message'}</button>
    </form>
    {message && <div role="status"><AgentMessage text={message} /></div>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {cancellationReason && <div className="agent-reply-backdrop">
      <section aria-label="Confirm rescue cancellation" aria-modal="true" className="agent-reply-dialog" role="dialog">
        <h2>Cancel this food pickup?</h2>
        <p><strong>Reason provided:</strong> {cancellationReason}</p>
        <p>Confirming closes the food plan and notifies the demo recipient and any active collection service. This cannot be undone.</p>
        <div className="agent-confirm-actions">
          <button className="button button-outline" disabled={pending} onClick={() => setCancellationReason('')} type="button">Keep food plan active</button>
          <button className="button button-primary" disabled={pending} onClick={() => void confirmCancellation()} type="button">{pending ? 'Cancelling…' : 'Confirm cancellation'}</button>
        </div>
      </section>
    </div>}
  </section>
}

function EventNoticeInbox() {
  const { job } = useJobSync()
  const batchId = job?.batch_id
  const [records, setRecords] = useState<PortalRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!batchId) return
    let active = true
    let timer: number | undefined
    const refresh = async () => {
      try {
        const latest = await getRecords('uae-food-bank', batchId)
        if (active) {
          setRecords(latest)
          setError('')
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load Food Bank event notices.')
      } finally {
        if (active) {
          setLoading(false)
          timer = window.setTimeout(() => void refresh(), 5000)
        }
      }
    }
    void refresh()
    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [batchId])

  const noticesByEvent = new Map<string, PortalRecord>()
  for (const record of records) {
    if (record.payload.request_type !== 'event_notice' || typeof record.payload.event_id !== 'string') continue
    const existing = noticesByEvent.get(record.payload.event_id)
    if (!existing || record.created_at > existing.created_at) noticesByEvent.set(record.payload.event_id, record)
  }
  const notices = [...noticesByEvent.values()].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const safetyAcknowledgements = records
    .filter((record) => record.payload.request_type === 'safety_details_acknowledgement')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  const display = (value: unknown) => typeof value === 'string' && value.trim() ? value : 'Not provided'
  const eventTime = (value: unknown) => {
    if (typeof value !== 'string') return 'Not provided'
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
  }

  return <section aria-label="Food Bank event notices" className="event-notice-inbox">
    <div className="event-notice-heading"><h2>Event notices</h2><span>DEMO INBOX</span></div>
    {loading && <p role="status">Loading event notices…</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {!loading && !error && !notices.length && !safetyAcknowledgements.length && <p className="portal-caveat">No event notices yet. Newly saved event cards will appear here.</p>}
    {safetyAcknowledgements.map((record) => {
      const missingDetails = Array.isArray(record.payload.missing_details)
        ? record.payload.missing_details.map((detail) => detail === 'Food handling history is known'
          ? 'Food handling history was not confirmed'
          : detail === 'Food is untouched and has not been served'
            ? 'Untouched, unserved status was not confirmed'
            : String(detail))
        : []
      return (
      <article className="event-notice-card" key={record.id}>
        <div className="event-notice-title"><h3>{display(record.payload.event_name)}</h3><span>KITCHEN DETAILS NOT CONFIRMED</span></div>
        <p className="event-notice-simulation">Demo acknowledgement · no external service contacted</p>
        <p>No food donation request was sent because required kitchen details were not confirmed. No acceptance action is available for this plan.</p>
        {missingDetails.length > 0 && <ul>{missingDetails.map((detail) => <li key={detail}>{detail}</li>)}</ul>}
        {Array.isArray(record.payload.items) && <p><strong>Food:</strong> {record.payload.items.map(String).join(', ')}</p>}
      </article>
    )})}
    {notices.map((record) => {
      const payload = record.payload
      const action = payload.action
      const withdrawn = action === 'withdrawn'
      const foodItems = Array.isArray(payload.food_items)
        ? payload.food_items.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        : []
      return <article className={`event-notice-card${withdrawn ? ' event-notice-withdrawn' : ''}`} key={record.id}>
        <div className="event-notice-title"><h3>{display(payload.event_name)}</h3><span>{withdrawn ? 'WITHDRAWN' : 'EVENT NOTICE'}</span></div>
        <p className="event-notice-simulation">Demo update · no external service contacted</p>
        <dl className="event-notice-details">
          <div><dt>Venue</dt><dd>{display(payload.venue)}</dd></div>
          <div><dt>Pickup address</dt><dd>{display(payload.pickup_location)}</dd></div>
          <div><dt>Contact</dt><dd>{display(payload.contact)}</dd></div>
          <div><dt>Event time</dt><dd>{eventTime(payload.start)} – {eventTime(payload.end)}</dd></div>
          <div><dt>Food cooked at</dt><dd>{eventTime(payload.cooked_at)}</dd></div>
        </dl>
        <div className="event-notice-food"><strong>Food and menu</strong>
          {foodItems.length ? <ul>{foodItems.map((item, index) => {
            const quantity = typeof item.planned_qty === 'object' && item.planned_qty !== null
              ? item.planned_qty as Record<string, unknown>
              : {}
            const details = [
              display(item.category),
              Array.isArray(item.allergens) && item.allergens.length ? `Allergens: ${item.allergens.join(', ')}` : '',
              quantity.value != null ? `Planned quantity: ${quantity.value} ${display(quantity.unit)}` : '',
            ].filter(Boolean)
            return <li key={`${String(item.id ?? item.name)}-${index}`}><strong>{display(item.name)}</strong>{details.length > 0 && <small>{details.join(' · ')}</small>}</li>
          })}</ul> : <p>No menu details were provided on this event card.</p>}
        </div>
      </article>
    })}
  </section>
}

export function DriverPortalPage() {
  return <DriverPortalContent serviceName="Food Donation Logistics" />
}

function DriverPortalContent({ serviceName }: { serviceName: string }) {
  const { job, loading, error, reconnecting, command, pending } = useJobSync()
  const [pickupCode, setPickupCode] = useState('')
  const [temperature, setTemperature] = useState('4')
  const [pin, setPin] = useState('')
  const [formError, setFormError] = useState('')
  if (loading || !job) return <PortalFrame error={error} reconnecting={reconnecting} serviceName={serviceName}><PortalLoading title={serviceName} /></PortalFrame>
  const pickedUp = job.status === 'PICKED_UP'
  const delivered = job.events.some((event) => event.type === 'DELIVERY_CONFIRMED')
  const stopped = job.cancelled
  const pickup = async () => {
    setFormError('')
    try {
      await command('PICKUP_CONFIRMED', 'driver', { pickup_code: pickupCode.trim(), temperature_c: Number(temperature) })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Pickup could not be recorded.')
    }
  }
  const handover = async () => {
    setFormError('')
    try {
      await command('DELIVERY_CONFIRMED', 'driver', { pin })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Delivery could not be confirmed.')
    }
  }
  return <PortalFrame error={error} reconnecting={reconnecting} serviceName={serviceName}>
    <div className="portal-content">
      <div className="portal-heading"><span className="step-kicker">{serviceName.toUpperCase()} · DEMO</span><h1>Food pickup and delivery</h1><p>Plan reference · {job.batch_id} · Pickup: {pickupLocationText(job)}</p></div>
      <SafeWindowStatus job={job} />
      <section className="driver-card">
        {stopped ? <RescueCancellationStatus job={job} />
          : delivered ? <div className="portal-state-card success-state"><span className="state-symbol">✓</span><h2>Handover complete</h2><p>Delivery PIN recorded. Physical handover is locked.</p></div>
            : ['COMPOST_REQUESTED', 'HUMAN_TAKEOVER'].includes(job.status) ? <NoDriverPickupStatus />
            : <>
              {job.status === 'ACCEPTED' ? <div className="driver-step"><h2>Step 1 · Food pickup</h2><p>Enter the 8-digit pickup code shown on the collection ticket for this food plan.</p><label className="portal-field">Pickup code<input autoComplete="one-time-code" enterKeyHint="done" inputMode="numeric" maxLength={8} pattern="[0-9]*" type="text" value={pickupCode} onChange={(event) => setPickupCode(normalizeOneTimeCode(event.target.value))} placeholder="8-digit code" /></label><label className="portal-field">Recorded temperature (°C)<input inputMode="decimal" type="number" value={temperature} onChange={(event) => setTemperature(event.target.value)} /></label><p className="portal-caveat">Use only the code for this food plan. Temperature is recorded at pickup, not monitored live.</p><button className="button button-primary portal-wide" disabled={pending || pickupCode.length !== 8} onClick={() => void pickup()} type="button">Confirm food pickup</button></div>
                : pickedUp ? <div className="driver-step"><h2>Step 2 · Delivery</h2><p>When you arrive with the food, ask the Food Bank or charity staff for their 6-digit delivery PIN, then enter it here to confirm handover.</p><label className="portal-field">Recipient delivery PIN<input autoComplete="one-time-code" enterKeyHint="done" inputMode="numeric" maxLength={6} pattern="[0-9]*" type="text" value={pin} onChange={(event) => setPin(normalizeOneTimeCode(event.target.value))} placeholder="6-digit PIN" /></label><p className="portal-caveat">This is a different code from the pickup code. Do not enter it at pickup.</p><button className="button button-primary portal-wide" disabled={pending || pin.length !== 6} onClick={() => void handover()} type="button">Verify PIN & confirm delivery</button></div>
                  : <div className="portal-state-card"><span className="state-symbol">◌</span><h2>Waiting for an accepted offer</h2><p>A pickup QR and code will be available after a recipient accepts.</p></div>}
            </>}
        {formError && <p className="inline-error" role="alert">{formError}</p>}
      </section>
      <RescueAgentPanel batchId={job.batch_id} />
    </div>
  </PortalFrame>
}

export function ComposterPortalPage() {
  return <ComposterPortalContent />
}

function ComposterPortalContent() {
  const { job, loading, error, reconnecting, command, pending } = useJobSync()
  const [verificationCode, setVerificationCode] = useState('')
  const [formError, setFormError] = useState('')
  const [scheduledLocal, setScheduledLocal] = useState(defaultCollectionTime)
  const confirmed = job?.events.some((event) => event.type === 'COMPOST_CONFIRMED') ?? false
  if (loading || !job) return <PortalFrame error={error} reconnecting={reconnecting} serviceName="Food Waste Recycling"><PortalLoading title="Food Waste Recycling" /></PortalFrame>
  const requested = job.status === 'COMPOST_REQUESTED'
  const accepted = job.compost_booking_status === 'accepted'
  const scheduledAt = job.compost_scheduled_at
  const acceptBooking = async () => {
    setFormError('')
    try {
      await command('COMPOST_ACCEPTED', 'composter')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not accept this booking.')
    }
  }
  const scheduleCollection = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')
    try {
      await command('COMPOST_SCHEDULED', 'composter', { scheduled_at: new Date(scheduledLocal).toISOString() })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not schedule collection.')
    }
  }
  const confirmCollection = async () => {
    setFormError('')
    try {
      await command('COMPOST_CONFIRMED', 'composter', { verification_code: verificationCode })
      setVerificationCode('')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Collection code verification failed.')
    }
  }
  return <PortalFrame error={error} reconnecting={reconnecting} serviceName="Food Waste Recycling">
    <div className="portal-content">
      <div className="portal-heading"><span className="step-kicker">FOOD WASTE RECYCLING · DEMO</span><h1>{requested ? 'Food-waste pickup request' : 'Food-waste recycling'}</h1><p>Plan reference · {job.batch_id}</p></div>
      {confirmed ? <section className="portal-state-card success-state"><span className="state-symbol">✓</span><h2>Collection complete</h2><p>The collection code was checked and the demo outcome was saved in the activity record.</p></section>
        : job.status === 'SEALED' && job.cancelled ? <RescueCancellationStatus job={job} /> : requested ? <section className="offer-card compost-card">
        <ol className="compost-progress" aria-label="Collection booking progress">
          <li className="complete"><span>1</span><strong>Requested</strong></li>
          <li className={accepted ? 'complete' : 'current'}><span>2</span><strong>Accept</strong></li>
          <li className={scheduledAt ? 'complete' : accepted ? 'current' : ''}><span>3</span><strong>Schedule</strong></li>
          <li className={confirmed ? 'complete' : scheduledAt ? 'current' : ''}><span>4</span><strong>Verify</strong></li>
        </ol>
        <div className="offer-partner"><span className="partner-avatar">♻</span><span><strong>Demo organic-waste collection</strong><small>DEMO SERVICE</small></span><span className="offer-live">{accepted ? scheduledAt ? 'SCHEDULED' : 'ACCEPTED' : 'BOOKING REQUESTED'}</span></div>
        <div className="offer-dishes"><span>FOOD STREAM</span><strong>{job.dishes.join(' and ')}</strong></div>
        <div className="offer-data"><div><span>Estimated weight</span><strong>{job.estimated_weight_kg} kg</strong></div><div><span>Pickup point</span><strong>{pickupLocationText(job)}</strong></div><div><span>Request reference</span><strong>{job.batch_id}</strong></div></div>
        {!accepted ? <>
          <p className="portal-caveat">Accepting confirms this demo booking. Collection is confirmed separately at the scheduled time with the kitchen code.</p>
          <button className="button button-primary portal-wide" disabled={pending} onClick={() => void acceptBooking()} type="button">Accept food-waste pickup</button>
        </> : !scheduledAt ? <>
          <p className="portal-caveat">Booking accepted. Choose the collection time your service can support; the kitchen will see this scheduled time.</p>
          <form onSubmit={(event) => void scheduleCollection(event)}>
            <label className="portal-field">Proposed collection time<input required type="datetime-local" value={scheduledLocal} onChange={(event) => setScheduledLocal(event.target.value)} /></label>
            <button className="button button-primary portal-wide" disabled={pending || !scheduledLocal} type="submit">Schedule food-waste pickup</button>
          </form>
        </> : <>
          <div className="scheduled-collection"><strong>Collection scheduled</strong><span>{new Date(scheduledAt).toLocaleString()}</span></div>
          <p className="portal-caveat">When the recycling collector arrives to take the food waste, ask the kitchen for the 6-digit collection code and enter it here.</p>
          <label className="portal-field">Kitchen collection code<input autoComplete="one-time-code" enterKeyHint="done" inputMode="numeric" maxLength={6} pattern="[0-9]*" type="text" value={verificationCode} onChange={(event) => setVerificationCode(normalizeOneTimeCode(event.target.value))} placeholder="6-digit code" /></label>
          <button className="button button-primary portal-wide" disabled={pending || verificationCode.length !== 6} onClick={() => void confirmCollection()} type="button">Verify code & confirm recycling pickup</button>
        </>}
        {formError && <p className="inline-error" role="alert">{formError}</p>}
      </section>
        : <section className="portal-state-card"><span className="state-symbol">◌</span><h2>No collection request yet</h2><p>If food donation is unsafe or no recipient can accept it, SafiOps can request organic-waste collection here.</p></section>}
      <RescueAgentPanel batchId={job.batch_id} partner="compost" showPartnerDecision={requested} />
    </div>
  </PortalFrame>
}
