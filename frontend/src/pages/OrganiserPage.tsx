import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { StatusPill } from '../components/StatusPill'
import { recordOrganiserTakeover } from '../lib/api'
import { useDemoSession } from '../lib/demoSession'

export function OrganiserPage() {
  const session = useDemoSession()
  const [seconds, setSeconds] = useState(30 * 60)
  const [running, setRunning] = useState(false)
  const [takingOver, setTakingOver] = useState(false)
  const [takenOver, setTakenOver] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!running || takenOver) return
    const timer = window.setInterval(() => {
      setSeconds((value) => {
        if (value <= 1) {
          window.clearInterval(timer)
          setRunning(false)
          return 0
        }
        return value - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [running, takenOver])

  function startTimer() {
    setRunning(true)
  }

  async function takeOver() {
    setTakingOver(true)
    setError('')
    try {
      await recordOrganiserTakeover(
        session.batch_id,
        'Hotel organiser took control at the 30-minute escalation threshold.',
      )
      setTakenOver(true)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not record organiser takeover.')
    } finally {
      setTakingOver(false)
    }
  }

  const displayTime = `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

  if (!session.intake_confirmed) {
    return (
      <section className="panel empty-workflow">
        <div className="eyebrow">05 / Organiser oversight</div>
        <h1>No active food plan</h1>
        <p className="subtitle">Enter food details first, then ask a manager to review the plan if needed.</p>
        <Link className="button" to="/chef">Enter food details</Link>
      </section>
    )
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">05 / Manager review</div>
          <h1>Manager review</h1>
          <p className="subtitle">This demo timer illustrates manager review only. It is separate from the venue-approved pickup deadline and is not a food-safety timer.</p>
        </div>
        <StatusPill tone={takenOver ? 'success' : 'blocked'}>{takenOver ? 'MANAGER IN CONTROL' : 'REVIEW NEEDED'}</StatusPill>
      </div>

      <section className="panel escalation-panel">
        <div className="escalation-header">
          <div>
            <span className="small-mono">BATCH {session.batch_id}</span>
            <h2>{session.venue_name} · {session.event_name}</h2>
          </div>
          <StatusPill tone="blocked">ILLUSTRATIVE DEMO TIMER</StatusPill>
        </div>
        <div className="countdown-large" aria-live="polite">{displayTime}</div>
        <p className="panel-description">This example countdown is not a food-safety timer and does not come from a venue system.</p>
        <div className="button-row">
          <button className="button secondary" disabled={running || seconds === 0 || takenOver} onClick={startTimer} type="button">
            {running ? 'Demo timer running...' : 'Start or resume demo timer'}
          </button>
          <button className="button danger-button" disabled={takingOver || takenOver} onClick={() => void takeOver()} type="button">
            {takingOver ? 'Saving manager review...' : takenOver ? 'Manager review saved' : 'Pause and review plan'}
          </button>
        </div>
        {takenOver && <div className="result-banner">Manager review is recorded in the activity history. The agent should pause until a person decides what happens next.</div>}
        {error && <div className="result-banner error" role="alert">{error}</div>}
      </section>
    </>
  )
}
