import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { StatusPill } from '../components/StatusPill'
import { downloadJobFile, getAudit } from '../lib/api'
import { useDemoSession } from '../lib/demoSession'
import type { AuditSummary } from '../types'

function shortHash(value: string) {
  return value ? `${value.slice(0, 16)}...${value.slice(-8)}` : 'No events recorded'
}

export function AuditPage() {
  const session = useDemoSession()
  const [audit, setAudit] = useState<AuditSummary | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      setAudit(await getAudit(session.batch_id))
      setError('')
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load the audit package.')
    } finally {
      setLoading(false)
    }
  }, [session.batch_id])

  useEffect(() => {
    let active = true
    getAudit(session.batch_id)
      .then((loadedAudit) => {
        if (active) {
          setAudit(loadedAudit)
          setError('')
        }
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load the audit package.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [session.batch_id])

  if (!session.intake_confirmed) {
    return (
      <section className="panel empty-workflow">
        <div className="eyebrow">07 / Activity record</div>
        <h1>Enter food details to start a record</h1>
        <p className="subtitle">This page lists updates and estimates for one food request.</p>
        <Link className="button" to="/chef">Enter food details</Link>
      </section>
    )
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">07 / Activity record</div>
          <h1>Food request activity record</h1>
          <p className="subtitle">Updates and clearly labelled estimates for request {session.batch_id}.</p>
        </div>
        {audit && <StatusPill tone={audit.hash_chain_verified ? 'success' : 'blocked'}>{audit.hash_chain_verified ? 'RECORD CHECK PASSED' : 'RECORD CHECK FAILED'}</StatusPill>}
      </div>

      <div className="notice" style={{ marginBottom: 16 }}>
        <span aria-hidden="true">!</span>
        <span>These figures are estimates, not measured impact. Meal and greenhouse-gas factors are examples and need verified sources before external reporting.</span>
      </div>

      <div className="grid three" style={{ marginBottom: 16 }}>
        <div className="metric-card"><div className="metric-label">Extra-food weight · estimate</div><div className="metric-value">{loading ? '...' : `${audit?.total_weight_kg ?? 0} kg`}</div></div>
        <div className="metric-card"><div className="metric-label">Meals · estimate</div><div className="metric-value">{loading ? '...' : audit?.estimated_meals ?? 0}</div></div>
        <div className="metric-card"><div className="metric-label">Greenhouse-gas impact · estimate</div><div className="metric-value">{loading ? '...' : `${audit?.estimated_co2e_kg ?? 0} kg CO₂e`}</div></div>
      </div>

      {audit && (
        <div className="grid two" style={{ alignItems: 'start' }}>
          <section className="panel">
            <div className="panel-head">
              <div><h2>Activity history</h2><p className="panel-description">Each update is linked to the one before it so changes can be checked.</p></div>
              <StatusPill tone={audit.hash_chain_verified ? 'success' : 'blocked'}>{`${audit.events.length} UPDATES`}</StatusPill>
            </div>
            {audit.events.length === 0 ? <div className="empty-state">No events recorded yet for this batch.</div> : (
              <div className="trace-list">
                {audit.events.map((event) => (
                  <article className="trace-item hash-event" key={event.id}>
                    <span className="trace-dot" />
                    <div className="trace-copy">
                      <strong>{event.event_type.replaceAll('_', ' ')}</strong>
                      <span>{event.summary}</span>
                      <span className="small-mono">{event.status.replaceAll('_', ' ')} · Record check {shortHash(event.event_hash)}</span>
                    </div>
                    <span className="trace-time">{new Date(event.created_at).toLocaleTimeString()}</span>
                  </article>
                ))}
              </div>
            )}
            <div className="hash-head">Latest record check: <code>{shortHash(audit.head_hash)}</code></div>
          </section>

          <section className="panel">
            <div className="panel-head"><div><h2>Estimated impact</h2><p className="panel-description">Food details and calculation assumptions.</p></div></div>
            <div className="food-offer compact">
              <div><span>Venue</span><strong>{session.venue_name}</strong></div>
              <div><span>Menu items</span><strong>{session.selected_dishes.join(', ')}</strong></div>
              <div><span>Photo</span><strong>{session.photo_name || 'Recorded in browser session'}</strong></div>
              <div><span>Meal estimate factor</span><strong>{`${audit.meal_estimate_assumption_kg} kg per meal`}</strong></div>
              <div><span>Greenhouse-gas estimate factor</span><strong>{`${audit.co2e_estimate_factor_kg_per_kg} kg CO₂e / kg extra food`}</strong></div>
              <div><span>Estimate basis</span><strong>{audit.estimate_notice}</strong></div>
            </div>
            <div className="button-row">
              <button className="button" onClick={() => void downloadJobFile(
                session.batch_id,
                `/api/demo/audit/${encodeURIComponent(session.batch_id)}/pdf`,
                `audit-${session.batch_id}.pdf`,
              ).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not download the activity record PDF.'))} type="button">Download activity record</button>
              <button className="button secondary" onClick={() => void refresh()} type="button">Refresh record</button>
            </div>
            <p className="footer-note">This PDF is a demo record, not a certificate, official submission, or proof of regulatory compliance.</p>
          </section>
        </div>
      )}
      {error && <div className="result-banner error" role="alert">{error}</div>}
    </>
  )
}
