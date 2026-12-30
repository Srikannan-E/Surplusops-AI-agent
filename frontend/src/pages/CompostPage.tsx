import { useState, type FormEvent } from 'react'
import { StatusPill } from '../components/StatusPill'
import { submitPortalRequest } from '../lib/api'
import { useDemoSession } from '../lib/demoSession'
import type { PortalRecord } from '../types'

function collectionDate() {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000)
  return date.toISOString().slice(0, 10)
}

export function CompostPage() {
  const session = useDemoSession()
  const [record, setRecord] = useState<PortalRecord | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('The food bank or charity declined, or food details were not confirmed.')
  const [date, setDate] = useState(collectionDate)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      setRecord(await submitPortalRequest('reloop', {
        venue_name: session.venue_name,
        waste_stream: 'food_organics',
        estimated_weight_kg: session.estimated_weight_kg,
        collection_date: date,
        collection_window: 'Next available (simulated)',
        collection_point: session.pickup_location,
        notes: `Food plan ${session.batch_id}. Reason for organic-waste collection: ${reason}`,
      }))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not create the demo organic-waste request.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">06 / Organic-waste pickup</div>
          <h1>Organic-waste collection option</h1>
          <p className="subtitle">Create a demo collection request if a food bank or charity declines, or food details are not confirmed.</p>
        </div>
        <StatusPill tone="simulated">DEMO ONLY</StatusPill>
      </div>
      <div className="notice" style={{ marginBottom: 16 }}>
        <span aria-hidden="true">!</span>
        <span>This saves a demo request only. It does not contact Reloop or arrange a real waste pickup.</span>
      </div>
      <div className="grid two" style={{ alignItems: 'start' }}>
        <section className="panel">
          <div className="panel-head"><div><h2>Request details</h2><p className="panel-description">Review the information before saving this demo request.</p></div></div>
          <form onSubmit={(event) => void submit(event)}>
            <div className="form-grid">
              <div className="field"><label>Food plan reference</label><input readOnly value={session.batch_id} /></div>
              <div className="field"><label>Venue</label><input readOnly value={session.venue_name} /></div>
              <div className="field"><label>Estimated extra-food weight (kg)</label><input readOnly value={session.estimated_weight_kg} /></div>
              <div className="field"><label htmlFor="collection-date">Requested collection date</label><input id="collection-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></div>
              <div className="field full"><label>Collection point</label><input readOnly value={session.pickup_location} /></div>
              <div className="field full"><label htmlFor="fallback-reason">Why is collection needed?</label><textarea id="fallback-reason" required value={reason} onChange={(event) => setReason(event.target.value)} /></div>
            </div>
            <div className="button-row"><button className="button" disabled={busy} type="submit">{busy ? 'Saving request...' : 'Save demo waste-pickup request'}</button></div>
          </form>
          {record && <div className="result-banner" role="status"><strong>Request recorded: {record.id}</strong><br />Status: {record.status.replaceAll('_', ' ')} · DEMO</div>}
          {error && <div className="result-banner error" role="alert">{error}</div>}
        </section>
        <section className="panel">
          <div className="panel-head"><div><h2>When to use this option</h2><p className="panel-description">Use this route if people should not receive the food or details are uncertain.</p></div></div>
          <div className="trace-list">
            <article className="trace-item"><span className="trace-dot" /><div className="trace-copy"><strong>Food details are uncertain</strong><span>Do not guess or offer it for people to eat.</span></div></article>
            <article className="trace-item"><span className="trace-dot" /><div className="trace-copy"><strong>No food bank or charity can collect</strong><span>Ask a manager or use an approved waste service.</span></div></article>
            <article className="trace-item"><span className="trace-dot" /><div className="trace-copy"><strong>Keep a record</strong><span>Save this request in the demo activity record.</span></div></article>
          </div>
        </section>
      </div>
    </>
  )
}
