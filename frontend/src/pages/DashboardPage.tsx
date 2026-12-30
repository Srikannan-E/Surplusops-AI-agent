import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { StatusPill } from '../components/StatusPill'
import { getEvents, revokeRescue } from '../lib/api'
import { saveDemoSession, useDemoSession } from '../lib/demoSession'
import type { SimulationEvent } from '../types'

function statusForStep(
  kind: 'policy' | 'recipient' | 'dispatch' | 'handover',
  events: SimulationEvent[],
) {
  const types = events.map((event) => event.event_type)
  if (kind === 'policy') {
    if (types.includes('DETERMINISTIC_SAFETY_GATE')) return 'CHECKED'
    if (types.includes('CHEF_INTAKE_CONFIRMED')) return 'IN REVIEW'
  }
  if (kind === 'recipient' && types.some((type) => type.includes('OFFER'))) return 'OFFER SENT'
  if (kind === 'dispatch' && types.includes('RESCUE_PLAN_COMPLETE')) return 'COLLECTION SET'
  if (kind === 'dispatch' && types.includes('RESCUE_REVOKED')) return 'STOPPED · WASTE PICKUP'
  if (kind === 'dispatch' && types.includes('SAFE_DISPOSAL_FALLBACK')) return 'WASTE PICKUP'
  if (kind === 'handover' && types.includes('HANDOVER_CONFIRMED')) return 'DELIVERED'
  if (kind === 'handover' && types.includes('DRIVER_PICKUP_CONFIRMED')) return 'PICKED UP'
  return 'WAITING'
}

export function DashboardPage() {
  const session = useDemoSession()
  const [events, setEvents] = useState<SimulationEvent[]>([])
  const [now, setNow] = useState(Date.now)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [revokeMessage, setRevokeMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const loadEvents = async () => {
      try {
        const latest = await getEvents(session.batch_id)
        if (active) {
          setEvents(latest)
          setError('')
        }
      } catch (requestError) {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : 'Could not load plan updates.')
        }
      }
    }
    void loadEvents()
    const timer = window.setInterval(() => void loadEvents(), 5000)
    const clock = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      active = false
      window.clearInterval(timer)
      window.clearInterval(clock)
    }
  }, [session.batch_id])

  const stoppedEvent = events.find((event) =>
    [
      'HANDOVER_CONFIRMED',
      'RESCUE_REVOKED',
      'SAFE_DISPOSAL_FALLBACK',
      'AUDIT_SEALED',
      'RESCUE_PLAN_COMPLETE',
      'RESCUE_PLAN_CANCELLED',
    ].includes(event.event_type),
  )
  const timerStopped = Boolean(stoppedEvent)
  const timerOrigin = session.intake_confirmed_at ? new Date(session.intake_confirmed_at).getTime() : 0
  const timerEnd = stoppedEvent ? new Date(stoppedEvent.created_at).getTime() : now
  const secondsElapsed = timerOrigin
    ? Math.max(0, Math.floor((timerEnd - timerOrigin) / 1000))
    : 0
  const secondsLeft = Math.max(0, session.remaining_safe_minutes * 60 - secondsElapsed)
  const minutesLeft = Math.ceil(secondsLeft / 60)
  const countdown = `${String(Math.floor(secondsLeft / 3600)).padStart(2, '0')}:${String(Math.floor((secondsLeft % 3600) / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`
  const handoverLocked = events.some((event) => event.event_type === 'HANDOVER_CONFIRMED')
  const rescueRevoked = events.some((event) => event.event_type === 'RESCUE_REVOKED')

  async function revokeCurrentRescue() {
    setRevoking(true)
    setError('')
    try {
      const result = await revokeRescue(session.batch_id, 'A manager stopped the food donation plan and chose organic-waste pickup.')
      saveDemoSession({ ...session, rescue_result: result })
      setConfirmRevoke(false)
      setRevokeMessage('The food donation plan was stopped. Demo organic-waste pickup was recorded; driver pickup is blocked.')
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not stop the food donation plan.')
    } finally {
      setRevoking(false)
    }
  }

  const steps = [
    { title: 'Confirm food details', kind: 'policy' as const, detail: 'Person in charge confirms the food and timing' },
    { title: 'Ask food bank or charity', kind: 'recipient' as const, detail: 'If one cannot accept, try the next option' },
    { title: 'Arrange collection', kind: 'dispatch' as const, detail: 'Demo driver or organic-waste pickup' },
    { title: 'Confirm pickup and delivery', kind: 'handover' as const, detail: 'Record temperature and one-time codes' },
  ]

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">SafiOps / Plan dashboard</div>
          <h1>Extra-food plan</h1>
          <p className="subtitle">The agent suggests next steps. Fixed demo checks apply, and people confirm food details, pickup, and delivery.</p>
        </div>
        <StatusPill tone="simulated">DEMO ONLY</StatusPill>
      </div>

      <div className="notice" style={{ marginBottom: 16 }}>
        <span aria-hidden="true">!</span>
        <span>All partner replies, collection steps, timer settings, and impact figures are part of this demo. No government, charity, driver, or waste service is contacted.</span>
      </div>

      <div className="command-summary">
        <section className="panel countdown-panel">
          <div className="eyebrow">{timerStopped ? 'Plan timer · stopped' : 'Demo time remaining'}</div>
          <div className={`countdown-large${minutesLeft <= 30 ? ' warning' : ''}`} aria-live="polite">{countdown}</div>
          <p className="panel-description">This demo timer is not a food-safety decision.</p>
          <span className="small-mono">BATCH {session.batch_id}</span>
        </section>
        <section className="panel">
          <div className="panel-head"><div><h2>Plan updates</h2><p className="panel-description">Recent updates for this food request.</p></div><StatusPill tone="neutral">{`${events.length} UPDATES`}</StatusPill></div>
          {!session.intake_confirmed ? (
            <div className="empty-workflow-inline">
              <p>Start with a food photo and the chef’s two confirmations.</p>
              <Link className="button" to="/chef">Enter food details</Link>
            </div>
          ) : events.length === 0 ? (
            <div className="empty-workflow-inline">
              <p>Food details are confirmed. Send a demo offer to the food bank or charity.</p>
              <Link className="button" to="/recipient">View food offer</Link>
            </div>
          ) : (
            <div className="trace-list compact-trace">
              {events.map((event) => (
                <article className="trace-item" key={event.id}>
                  <span className="trace-dot" />
                  <div className="trace-copy">
                    <strong>{event.event_type.replaceAll('_', ' ')}</strong>
                    <span>{event.summary}</span>
                    <span className="small-mono">{event.status.replaceAll('_', ' ')} · Record {event.event_hash.slice(0, 12)}</span>
                  </div>
                  <span className="trace-time">{new Date(event.created_at).toLocaleTimeString()}</span>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="grid two" style={{ marginTop: 16, alignItems: 'start' }}>
        <section className="panel">
          <div className="panel-head"><div><h2>Plan steps</h2><p className="panel-description">Each step shows its current status.</p></div></div>
          <div className="ladder-list">
            {steps.map((step, index) => {
              const status = statusForStep(step.kind, events)
              return (
                <article className="ladder-step" key={step.title}>
                  <span className={`ladder-number${status !== 'WAITING' ? ' done' : ''}`}>{index + 1}</span>
                  <div className="ladder-content"><strong>{step.title}</strong><span>{step.detail}</span></div>
                  <StatusPill tone={status === 'WAITING' ? 'neutral' : status.includes('STOPPED') ? 'blocked' : 'success'}>{status}</StatusPill>
                </article>
              )
            })}
          </div>
          <div className="button-row">
            {!session.intake_confirmed && <Link className="button" to="/chef">Enter food details</Link>}
            {session.intake_confirmed && !session.rescue_result && <Link className="button" to="/recipient">View food offer</Link>}
            {session.rescue_result && session.rescue_result.selected_recipient !== 'reloop' && <Link className="button" to="/driver">Continue to pickup and delivery</Link>}
            {session.rescue_result?.selected_recipient === 'reloop' && <Link className="button" to="/compost">View organic-waste pickup</Link>}
            <Link className="button secondary" to="/organiser">Ask a manager to review</Link>
          </div>
          {session.rescue_result && session.rescue_result.selected_recipient !== 'reloop' && !handoverLocked && !rescueRevoked && (
            <div className="revoke-panel">
              <strong>Can be stopped before delivery is confirmed</strong>
              <span>Stopping blocks driver pickup and records the organic-waste option.</span>
              {confirmRevoke ? (
                <div className="button-row">
                  <button className="button danger-button" disabled={revoking} onClick={() => void revokeCurrentRescue()} type="button">
                    {revoking ? 'Stopping...' : 'Confirm and stop plan'}
                  </button>
                  <button className="button secondary" disabled={revoking} onClick={() => setConfirmRevoke(false)} type="button">Keep food plan active</button>
                </div>
              ) : (
                <button className="button secondary" onClick={() => setConfirmRevoke(true)} type="button">Stop food donation plan</button>
              )}
            </div>
          )}
          {revokeMessage && <div className="result-banner" role="status">{revokeMessage}</div>}
          {handoverLocked && <div className="notice final-lock-note" style={{ marginTop: 14 }}>Delivery is confirmed. This physical handover cannot be undone here.</div>}
        </section>

        <section className="panel">
          <div className="panel-head"><div><h2>Checks and current request</h2><p className="panel-description">Visible controls for the demo.</p></div></div>
          <div className="safeguard-list">
            <div><span className={session.untouched_confirmed ? 'safeguard-check' : 'safeguard-wait'}>{session.untouched_confirmed ? '✓' : '!'}</span><span><strong>Person in charge confirmed</strong><small>{session.untouched_confirmed ? 'Food is unserved' : 'Not confirmed — sharing is blocked'}</small></span></div>
            <div><span className="safeguard-check">✓</span><span><strong>Fixed checks, not AI decisions</strong><small>Demo rules decide whether to continue</small></span></div>
            <div><span className="safeguard-check">✓</span><span><strong>People confirm each handover</strong><small>Temperature and one-time code are recorded</small></span></div>
            <div><span className="safeguard-check">✓</span><span><strong>Delivery confirmation locks the plan</strong><small>Completed physical handover cannot be undone here</small></span></div>
          </div>
          <div className="divider" />
          <div className="food-offer compact">
            <div><span>Menu</span><strong>{session.food_summary}</strong></div>
            <div><span>Allergens (venue menu)</span><strong>{session.allergens_from_menu.join(', ') || 'None listed'}</strong></div>
            <div><span>Halal status (venue-provided)</span><strong>{session.halal_status.replaceAll('_', ' ')}</strong></div>
            <div><span>Estimated weight</span><strong>{`${session.estimated_weight_kg} kg`}</strong></div>
          </div>
          <div className="button-row">
            <Link className="button secondary" to="/compost">Organic-waste option</Link>
            <Link className="button secondary" to="/audit">Open activity record</Link>
            <Link className="button secondary" to="/requests">View service requests</Link>
          </div>
        </section>
      </div>
      {error && <div className="result-banner error" role="alert">{error}</div>}
    </>
  )
}
