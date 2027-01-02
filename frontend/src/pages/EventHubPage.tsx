import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Camera, MapPin, Pencil, Plus, Route, Trash2, Upload } from 'lucide-react'
import { BrandMark } from '../components/BrandMark'
import { createDemoJob, createFoodEvent, deleteFoodEvent, extractEventMenu, getFoodEvents, menuExtractionFailureMessage, setSessionDemoJobId, updateFoodEvent } from '../lib/api'
import { compressImageFile, getFileContentType } from '../lib/image'
import { useJobSync } from '../lib/useJobSync'
import type { EventMenuItem, FoodEvent } from '../types'
import './JobConsole.css'

type EventDraft = {
  name: string
  venue: string
  pickup_location: string
  contact: string
}

const DEFAULT_JUDGE_EVENT_ID = 'event-demo-banquet'

function emptyDraft(): EventDraft {
  return { name: '', venue: '', pickup_location: '', contact: '' }
}

function toLocalDateTime(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function localDateTimeValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function getEventCookedAt(event: FoodEvent): string {
  return event.cooked_at || ''
}

function eventScheduleLabel(event: FoodEvent): string {
  const date = new Date(event.start)
  if (!Number.isFinite(date.getTime())) return 'Schedule not available'
  if (event.id !== DEFAULT_JUDGE_EVENT_ID) return date.toLocaleString()
  return `${formatDubaiDateTime(event.start)} · Dubai time`
}

function formatDubaiDateTime(value: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return 'Time not available'
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Dubai',
  }).format(date)
}

export function EventHubPage() {
  const navigate = useNavigate()
  const { job } = useJobSync()
  const menuInput = useRef<HTMLInputElement>(null)
  const [events, setEvents] = useState<FoodEvent[]>([])
  const [editing, setEditing] = useState<FoodEvent | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [draft, setDraft] = useState<EventDraft>(emptyDraft)
  const [cookedAt, setCookedAt] = useState('')
  const [menuItems, setMenuItems] = useState<EventMenuItem[]>([])
  const [menuConfirmed, setMenuConfirmed] = useState(false)
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null)
  const [locationStatus, setLocationStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [now] = useState(() => new Date())
  const cookedAtMin = localDateTimeValue(new Date(now.getFullYear(), now.getMonth(), now.getDate()))
  const cookedAtMax = localDateTimeValue(now)

  const loadEvents = async () => {
    try {
      setEvents(await getFoodEvents())
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load events.')
    }
  }

  useEffect(() => {
    void loadEvents()
    const timer = window.setInterval(() => void loadEvents(), 5 * 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const beginCreate = () => {
    setEditing(null)
    setDraft(emptyDraft())
    setCookedAt('')
    setMenuItems([])
    setMenuConfirmed(false)
    setCoordinates(null)
    setLocationStatus('')
    setError('')
    setNotice('')
    setShowForm(true)
  }

  const beginEdit = (event: FoodEvent) => {
    setEditing(event)
    setDraft({
      name: event.name,
      venue: event.venue,
      pickup_location: event.pickup_location || event.venue,
      contact: event.contact,
    })
    setCookedAt(toLocalDateTime(getEventCookedAt(event)))
    setMenuItems(event.menu_items)
    setMenuConfirmed(event.menu_items.every((item) => item.confirmed))
    setCoordinates(event.location_latitude != null && event.location_longitude != null
      ? { latitude: event.location_latitude, longitude: event.location_longitude }
      : null)
    setLocationStatus('')
    setError('')
    setNotice('')
    setShowForm(true)
  }

  const extractMenu = async (change: ChangeEvent<HTMLInputElement>) => {
    const file = change.currentTarget.files?.[0]
    change.currentTarget.value = ''
    if (!file) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const contentType = getFileContentType(file)
      const isText = contentType.startsWith('text/')
      const uploadFile = !isText && contentType.startsWith('image/')
        ? await compressImageFile(file)
        : file
      const dataUrl = isText ? '' : await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error(`Could not read ${uploadFile.name}.`))
        reader.readAsDataURL(uploadFile)
      })
      const result = await extractEventMenu({
        text: isText ? await file.text() : '',
        filename: file.name,
        content_type: isText ? contentType : uploadFile.type || contentType,
        file_base64: dataUrl.split(',')[1] ?? '',
      })
      setMenuItems(result.items)
      setMenuConfirmed(false)
      if (!draft.name) setDraft((current) => ({ ...current, name: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') }))
      if (!result.items.length) setError(`${menuExtractionFailureMessage(result.model)} The event can still be saved for a quick food plan.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not extract the menu.')
    } finally {
      setBusy(false)
    }
  }

  const captureLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus('This browser does not provide device location. Enable Location Services and retry; event coordinates are required for weather checks.')
      return
    }
    setLocationStatus('Requesting location permission…')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setCoordinates({ latitude: coords.latitude, longitude: coords.longitude })
        setLocationStatus('Coordinates captured. Enter or confirm the pickup address.')
      },
      (error) => {
        const detail = error.code === error.PERMISSION_DENIED
          ? 'Location permission is denied or Location Services are off.'
          : error.code === error.POSITION_UNAVAILABLE
            ? 'The device could not determine its location.'
            : 'The location request timed out.'
        setLocationStatus(`${detail} Turn on Location Services, allow this browser to use location, then tap Use device location again. Event coordinates are required for weather checks.`)
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  const saveEvent = async (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault()
    if (!coordinates) {
      setError('Capture pickup coordinates to enable the live weather check before saving this event.')
      return
    }
    if (!editing && cookedAt) {
      const cookedAtDate = new Date(cookedAt)
      const current = new Date()
      if (
        !Number.isFinite(cookedAtDate.getTime())
        || cookedAtDate > current
        || cookedAtDate.toDateString() !== current.toDateString()
      ) {
        setError('Food cooked time must be earlier than now today.')
        return
      }
    }
    if (menuItems.length && (!menuConfirmed || menuItems.some((item) => !item.confirmed))) {
      setError('Confirm the menu details, or remove the menu and save this as a quick food plan.')
      return
    }
    setBusy(true)
    setError('')
    const now = new Date()
    const event: FoodEvent = {
      id: editing?.id ?? `event-${crypto.randomUUID()}`,
      name: draft.name.trim(),
      type: editing?.type ?? 'Event',
      venue: draft.venue.trim(),
      pickup_location: draft.pickup_location.trim(),
      location_latitude: coordinates?.latitude ?? null,
      location_longitude: coordinates?.longitude ?? null,
      cooked_at: editing ? editing.cooked_at : cookedAt ? new Date(cookedAt).toISOString() : undefined,
      start: editing?.start ?? now.toISOString(),
      end: editing?.end ?? new Date(now.getTime() + 4 * 60 * 60_000).toISOString(),
      guest_count: editing?.guest_count ?? 1,
      contact: draft.contact.trim(),
      status: editing?.status ?? 'planned',
      menu_items: menuItems.map((item) => ({ ...item, confirmed: menuConfirmed })),
    }
    try {
      const saved = editing ? await updateFoodEvent(editing.id, event) : await createFoodEvent(event)
      setEvents((current) => [saved, ...current.filter((item) => item.id !== saved.id)])
      setShowForm(false)
      setNotice(editing
        ? 'Event details updated. The Food Bank notice is only recorded when an event is first created.'
        : 'Event saved. A simulated Food Bank notice with its food, contact, and pickup details is now in the Food Bank inbox.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this event.')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (event: FoodEvent) => {
    if (!window.confirm(`Delete “${event.name}”?`)) return
    setBusy(true)
    setError('')
    try {
      await deleteFoodEvent(event.id)
      setEvents((current) => current.filter((item) => item.id !== event.id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the event.')
    } finally {
      setBusy(false)
    }
  }

  const startIntake = async (event?: FoodEvent, quick = false) => {
    if (!job) {
      setError('The active food plan is still loading. Try again in a moment.')
      return
    }
    if (event && (event.location_latitude == null || event.location_longitude == null)) {
      setError(`Add pickup coordinates to ${event.name} before starting a food plan so live weather can be checked.`)
      return
    }
    try {
      const targetJob = job.status === 'DRAFT' ? job : await createDemoJob()
      if (targetJob.batch_id !== job.batch_id) setSessionDemoJobId(targetJob.batch_id)
      const query = new URLSearchParams()
      query.set('job', targetJob.batch_id)
      if (quick) query.set('quick', '1')
      if (event) query.set('event_id', event.id)
      navigate(`/intake?${query.toString()}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start a new food plan.')
    }
  }

  const rescueInProgress = Boolean(job && job.status !== 'DRAFT' && job.status !== 'SEALED')
  const orderedEvents = [...events].sort((a, b) =>
    Number(b.id === DEFAULT_JUDGE_EVENT_ID) - Number(a.id === DEFAULT_JUDGE_EVENT_ID),
  )

  return <div className="simple-console event-hub">
    <header className="simple-header">
      <a aria-label="SafiOps home" className="simple-brand" href="/"><BrandMark className="simple-brand-logo" /></a>
      <span className="event-hub-caption">EVENTS</span>
    </header>
    <main className="event-hub-main">
      <div className="event-hub-heading">
        <div><p className="simple-eyebrow">VENUE OPERATIONS</p><h1>Events</h1></div>
        {!showForm && <button className="simple-primary" onClick={beginCreate} type="button"><Plus size={17} />Create event</button>}
      </div>
      {error && <p className="simple-error" role="alert">{error}</p>}
      {notice && <p className="result-banner" role="status">{notice}</p>}
      {rescueInProgress && <div className="active-rescue-banner"><span><strong>A food plan is in progress in this browser session</strong><small>Resume it here or start a separate plan. Other devices use separate sessions.</small></span><button className="simple-primary" onClick={() => navigate(`/intake?job=${encodeURIComponent(job?.batch_id ?? '')}`)} type="button">Resume food plan</button></div>}
      {showForm ? <form className="event-edit-form" onSubmit={(event) => void saveEvent(event)}>
        <div className="event-edit-header"><h2>{editing ? 'Edit event' : 'New event'}</h2><button className="simple-secondary" onClick={() => setShowForm(false)} type="button">Cancel</button></div>
        <div className="event-edit-grid">
          <label>Event name<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>Venue<input required value={draft.venue} onChange={(event) => setDraft({ ...draft, venue: event.target.value })} /></label>
          <label>Person in charge · phone<input required value={draft.contact} onChange={(event) => setDraft({ ...draft, contact: event.target.value })} placeholder="Name · mobile number" /></label>
          <label className="event-location-field">Pickup address<input required value={draft.pickup_location} onChange={(event) => setDraft({ ...draft, pickup_location: event.target.value })} placeholder="Building, entrance, loading bay" /></label>
          {editing
            ? <label>Food cooked at<input aria-label="Food cooked at" disabled type="datetime-local" value={cookedAt} /></label>
            : <label>Food cooked at (optional)<input aria-label="Food cooked at (optional)" max={cookedAtMax} min={cookedAtMin} type="datetime-local" value={cookedAt} onChange={(event) => setCookedAt(event.target.value)} /><small>Choose a time today, no later than now.</small></label>}
          <button aria-label="Capture required pickup coordinates" className="simple-secondary location-capture" onClick={captureLocation} type="button"><MapPin size={16} />{coordinates ? 'Refresh device location' : 'Use device location'}</button>
        </div>
        {locationStatus && <p className="location-status" role={/denied|turned off|could not|unavailable|timed out|does not provide/i.test(locationStatus) ? 'alert' : 'status'}>{locationStatus}</p>}
        {coordinates
          ? <p className="location-status">Weather location: {coordinates.latitude.toFixed(5)}, {coordinates.longitude.toFixed(5)}</p>
          : <p className="location-status">Pickup coordinates are required for live weather checks.</p>}
        <div className="event-menu-tools">
          <div><strong>Menu</strong><small>Optional. Food-only menu images go to the configured AI provider for draft extraction; SafiOps does not save the image.</small></div>
          <input ref={menuInput} accept=".csv,.pdf,.docx,image/*" className="visually-hidden" onChange={(event) => void extractMenu(event)} type="file" />
          <button className="simple-secondary" disabled={busy} onClick={() => menuInput.current?.click()} type="button"><Upload size={16} />{busy ? 'Reading…' : menuItems.length ? 'Replace menu' : 'Upload menu'}</button>
        </div>
        {menuItems.length > 0 && <div className="event-menu-preview">
          {menuItems.map((item, index) => <label key={item.id}><input checked={item.confirmed} onChange={(event) => {
            setMenuConfirmed(false)
            setMenuItems((current) => current.map((menuItem, menuIndex) => menuIndex === index ? { ...menuItem, confirmed: event.target.checked } : menuItem))
          }} type="checkbox" /><span>{item.name}</span><small>{item.allergens.join(', ') || 'No allergens listed'}</small></label>)}
          <button className="event-remove-menu" onClick={() => { setMenuItems([]); setMenuConfirmed(false) }} type="button"><Trash2 size={14} />Remove menu</button>
          <label className="event-menu-confirm"><input checked={menuConfirmed} onChange={(event) => {
            setMenuConfirmed(event.target.checked)
            setMenuItems((current) => current.map((item) => ({ ...item, confirmed: event.target.checked })))
          }} type="checkbox" />I confirm menu and dietary details</label>
        </div>}
        <div className="event-edit-actions"><button className="simple-primary" disabled={busy} type="submit">{busy ? 'Saving…' : editing ? 'Save changes' : 'Save event'}</button></div>
      </form> : <>
        <div className="event-hub-actions">
          <button className="quick-rescue-entry" onClick={() => void startIntake(undefined, true)} type="button"><Route size={19} /><span><strong>Quick food plan</strong><small>No event card or menu needed</small></span></button>
          <span className="event-count">{events.length} saved event{events.length === 1 ? '' : 's'}</span>
        </div>
        {events.length ? <div className="event-hub-list">{orderedEvents.map((event) => <article className={`event-hub-item${event.id === DEFAULT_JUDGE_EVENT_ID ? ' judge-demo-event' : ''}`} key={event.id}>
          <div className="event-hub-item-main"><CalendarDays size={18} /><div><h2>{event.name}{event.id === DEFAULT_JUDGE_EVENT_ID && <span className="judge-demo-badge">JUDGE DEMO · DUBAI</span>}</h2><p>{event.type} · {event.venue}</p><small>{eventScheduleLabel(event)} · {event.menu_items.length ? `${event.menu_items.length} menu items` : 'No menu'}</small>{event.id === DEFAULT_JUDGE_EVENT_ID && event.cooked_at && <small>Food cooked at · {formatDubaiDateTime(event.cooked_at)} Dubai time</small>}<small><MapPin size={13} />{event.pickup_location || event.venue} · {event.contact}</small>{event.food_bank_notice?.status === 'SIMULATED_EVENT_NOTICE_SENT' && <small className="event-notice-status" role="status">Food Bank notified · simulated</small>}</div></div>
          <div className="event-hub-item-actions">
            <button aria-label={`Edit ${event.name}`} className="icon-action" onClick={() => beginEdit(event)} title="Edit event" type="button"><Pencil size={16} /></button>
            {event.id !== DEFAULT_JUDGE_EVENT_ID && <button aria-label={`Delete ${event.name}`} className="icon-action danger-action" disabled={busy} onClick={() => void remove(event)} title="Delete event" type="button"><Trash2 size={16} /></button>}
            {event.menu_items.length > 0
              ? <button className="simple-primary" onClick={() => void startIntake(event)} type="button"><Camera size={16} />Use event menu</button>
              : <button className="simple-primary" onClick={() => void startIntake(event, true)} type="button"><Route size={16} />Quick food plan</button>}
          </div>
        </article>)}</div> : <div className="event-hub-empty"><CalendarDays size={26} /><p>No saved events yet</p><span>Create an event, or start a quick food plan for a small event.</span></div>}
      </>}
    </main>
  </div>
}