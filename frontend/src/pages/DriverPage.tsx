import { useCallback, useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Link } from 'react-router-dom'
import { StatusPill } from '../components/StatusPill'
import { getEvents, recordCustody } from '../lib/api'
import { useDemoSession } from '../lib/demoSession'
import type { SimulationEvent } from '../types'

export function DriverPage() {
  const session = useDemoSession()
  const [events, setEvents] = useState<SimulationEvent[]>([])
  const [temperature, setTemperature] = useState(4)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const refresh = useCallback(async () => {
    if (!session.batch_id) return
    setEvents(await getEvents(session.batch_id))
  }, [session.batch_id])

  useEffect(() => {
    let active = true
    getEvents(session.batch_id)
      .then((loadedEvents) => {
        if (active) setEvents(loadedEvents)
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load pickup and delivery updates.')
      })
    return () => {
      active = false
    }
  }, [session.batch_id])

  const pickupRecorded = events.some((event) => event.event_type === 'DRIVER_PICKUP_CONFIRMED')
  const handoverRecorded = events.some((event) => event.event_type === 'HANDOVER_CONFIRMED')

  async function submit(action: 'pickup' | 'handover') {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const event = await recordCustody(session.batch_id, action === 'pickup'
        ? { action, temperature_c: temperature }
        : { action, handover_pin: pin })
      setMessage(event.summary)
      await refresh()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not record this pickup or delivery step.')
    } finally {
      setBusy(false)
    }
  }

  if (!session.rescue_result) {
    return (
      <section className="panel empty-workflow">
        <div className="eyebrow">04 / Pickup and delivery</div>
        <h1>Collection is not ready</h1>
        <p className="subtitle">Enter food details and get a food bank or charity reply before the demo driver pickup.</p>
        <Link className="button" to="/chef">Start food details</Link>
      </section>
    )
  }

  if (session.rescue_result.selected_recipient === 'reloop') {
    return (
      <section className="panel empty-workflow">
        <div className="eyebrow">04 / Pickup and delivery</div>
        <h1>No food donation pickup</h1>
        <p className="subtitle">This food was sent to the demo organic-waste option. A food delivery is not authorized.</p>
        <Link className="button" to="/compost">View waste pickup request</Link>
      </section>
    )
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">04 / Pickup and delivery</div>
          <h1>Record pickup and delivery</h1>
          <p className="subtitle">Scan the demo QR, record the pickup temperature, then enter the food bank’s one-time code at delivery.</p>
        </div>
        <StatusPill tone={handoverRecorded ? 'success' : 'simulated'}>{handoverRecorded ? 'DELIVERY CONFIRMED' : 'DEMO DRIVER'}</StatusPill>
      </div>

      <div className="notice" style={{ marginBottom: 16 }}>
        <span aria-hidden="true">!</span>
        <span>This demo records pickup and delivery only. It does not send a real driver or set a legal temperature limit. Delivery cannot be undone after the food bank’s code is confirmed.</span>
      </div>

      <div className="grid two" style={{ alignItems: 'start' }}>
        <section className="panel qr-panel">
          <div className="panel-head">
            <div>
              <h2>Pickup QR</h2>
              <p className="panel-description">This demo QR opens the pickup record for this food request.</p>
            </div>
          </div>
          <div className="qr-card">
            <QRCodeSVG value={`surplusops://custody/${session.batch_id}`} size={192} level="M" />
            <strong>{session.batch_id}</strong>
            <span>Demo QR only — no real driver is contacted</span>
          </div>
          <div className="food-offer compact">
            <div><span>Pickup from</span><strong>{session.pickup_location}</strong></div>
            <div><span>Deliver to</span><strong>{session.rescue_result.selected_recipient.replaceAll('-', ' ')}</strong></div>
            <div><span>Offer</span><strong>{session.food_summary}</strong></div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Pickup and delivery steps</h2>
              <p className="panel-description">Record pickup before confirming delivery to the food bank.</p>
            </div>
          </div>
          <div className="custody-step">
            <span className={`step-number${pickupRecorded ? ' done' : ''}`}>1</span>
            <div className="step-content">
              <strong>{pickupRecorded ? 'Pickup recorded' : 'Pickup at kitchen'}</strong>
              <p>Scan the demo QR and enter the pickup temperature.</p>
              {pickupRecorded ? (
                <StatusPill tone="success">RECORDED</StatusPill>
              ) : (
                <>
                  <div className="field temperature-field">
                    <label htmlFor="temperature">Measured food temperature (°C)</label>
                    <input id="temperature" type="number" step="0.1" value={temperature} onChange={(event) => setTemperature(Number(event.target.value))} />
                  </div>
                  <button className="button" disabled={busy} onClick={() => void submit('pickup')} type="button">Record demo pickup</button>
                </>
              )}
            </div>
          </div>
          <div className="custody-step">
            <span className={`step-number${handoverRecorded ? ' done' : ''}`}>2</span>
            <div className="step-content">
              <strong>{handoverRecorded ? 'Delivery confirmed' : 'Food bank delivery'}</strong>
              <p>Enter the one-time code provided for this food request.</p>
              {handoverRecorded ? (
                <StatusPill tone="success">FINAL / LOCKED</StatusPill>
              ) : (
                <>
                  <div className="field temperature-field">
                    <label htmlFor="pin">Enter food bank code</label>
                    <input autoComplete="one-time-code" enterKeyHint="done" id="pin" inputMode="numeric" maxLength={6} pattern="[0-9]*" type="text" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))} />
                  </div>
                  <button className="button" disabled={!pickupRecorded || pin.length !== 6 || busy} onClick={() => void submit('handover')} type="button">Confirm delivery</button>
                </>
              )}
            </div>
          </div>
          {message && <div className="result-banner" role="status">{message}</div>}
          {error && <div className="result-banner error" role="alert">{error}</div>}
        </section>
      </div>
    </>
  )
}
