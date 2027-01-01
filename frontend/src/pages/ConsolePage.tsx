import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { BrandMark } from '../components/BrandMark'
import { AgentMessage } from '../components/AgentMessage'
import {
  Camera, Mic, Route, Settings, Plus, Trash2, MapPin, Truck, Recycle,
  Landmark, HeartHandshake, CloudRain, CalendarClock, Users, ClipboardCheck,
  ShieldAlert, Check, X, ShoppingBag, Ticket, Menu as MenuIcon,
} from 'lucide-react'
import {
  analyzeEventLeftovers, createFoodEvent, deleteFoodEvent, describeQuickRescueFood,
  getCompostVerificationCode, getRecipientHandoverDetails, extractEventMenu,
  downloadJobFile, getFoodEvents, getFoodSafetyEstimate, getJob, getHotelRecord,
  buildPortalShareHref, getPublicBaseUrl,
  createDemoJob, setSessionDemoJobId,
  menuExtractionFailureMessage, portalCapabilitiesUpdatedEvent, portalCapabilityStorageKey,
  sendSurpriseUpdate, selectFoodEvent,
} from '../lib/api'
import { compressImageFile, getFileContentType } from '../lib/image'
import { useJobSync } from '../lib/useJobSync'
import type { DemoJob, EventAnalysis, EventMenuItem, FoodEvent, FoodSafetyEstimate, HotelRecordData, JobEvent } from '../types'
import './JobConsole.css'

type ConsoleState = 'start' | 'working' | 'done'
type VenueSetting = 'indoor' | 'outdoor'
type FoodCategory = 'cooked_perishable' | 'low_risk'
type SpeechResult = { transcript: string }
type SpeechRecognitionLike = {
  lang: string
  interimResults: boolean
  onresult: ((event: { results: { [index: number]: { [index: number]: SpeechResult }; length: number } }) => void) | null
  onerror: ((event: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike
  webkitSpeechRecognition?: new () => SpeechRecognitionLike
}

const getConsoleState = (job: DemoJob): ConsoleState =>
  job.status === 'DRAFT' ? 'start' : job.status === 'SEALED' ? 'done' : 'working'

const getOutcome = (job: DemoJob) =>
  job.outcome === 'cancelled_by_user' ? 'cancelled'
    : job.outcome === 'no_surplus' ? 'no_surplus'
    : job.outcome === 'window_expired_closed_without_compost' ? 'closed'
    : job.events.some((e) => e.type === 'COMPOST_CONFIRMED') ? 'compost'
      : job.events.some((e) => e.type === 'DELIVERY_CONFIRMED') ? 'delivered' : 'human'

const formatClock = (totalSeconds: number) =>
  `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}`

const TIMER_FULL_SECONDS = 3600

function dateTimeLocalValue(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function suggestMenuDishes(description: string, menuItems: EventMenuItem[]) {
  const normalize = (word: string) => ({ biriyani: 'biryani', biriani: 'biryani' })[word.toLocaleLowerCase()] ?? word.toLocaleLowerCase()
  const mentionedWords = new Set(description.toLocaleLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 3).map(normalize))
  return menuItems
    .filter((item) => item.name.toLocaleLowerCase().split(/[^a-z0-9]+/).some((word) => word.length >= 3 && mentionedWords.has(normalize(word))))
    .map((item) => item.name)
}

function suggestUnlistedFoods(description: string, menuItems: EventMenuItem[]) {
  const ignored = new Set([
    'about', 'approx', 'approximately', 'and', 'are', 'back', 'cooked', 'fresh', 'from',
    'house', 'in', 'is', 'left', 'of', 'over', 'remain', 'remains', 'serving', 'still',
    'the', 'there', 'tray', 'trays', 'plate', 'plates', 'bowl', 'bowls', 'portion',
    'portions', 'kg', 'kilo', 'kilos', 'untouched', 'one', 'two', 'three', 'four',
    'five', 'six', 'seven', 'eight', 'nine', 'ten',
  ])
  const normalize = (word: string) => ({ biriyani: 'biryani', biriani: 'biryani' })[word.toLocaleLowerCase()] ?? word.toLocaleLowerCase()
  const menuWords = new Set(menuItems.flatMap((item) => item.name.toLocaleLowerCase().split(/[^a-z0-9]+/).map(normalize)))
  const chunks = description.split(/[,;]|\b(?:and|plus)\b/i)
  return chunks.map((chunk) => {
    const words = chunk.toLocaleLowerCase().split(/[^a-z0-9]+/).filter((word) =>
      word.length > 1 && !ignored.has(word) && !/^\d+(?:\.\d+)?$/.test(word),
    )
    const dishWords = words.filter((word) => !menuWords.has(normalize(word)))
    return dishWords.join(' ').trim()
  }).filter(Boolean)
}

function timerPaint(remainingSeconds: number) {
  const ratio = Math.max(0, Math.min(1, remainingSeconds / TIMER_FULL_SECONDS))
  const mix = (from: [number, number, number], to: [number, number, number], amount: number) => {
    const t = Math.max(0, Math.min(1, amount))
    const channel = (index: number) => Math.round(from[index] + (to[index] - from[index]) * t)
    return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`
  }
  const green: [number, number, number] = [46, 150, 96]
  const amber: [number, number, number] = [224, 140, 42]
  const red: [number, number, number] = [196, 62, 54]
  const ended = remainingSeconds <= 0
  const low = !ended && remainingSeconds <= 900
  const color = ended || low
    ? 'rgb(196, 62, 54)'
    : ratio >= 0.66
      ? mix(amber, green, (ratio - 0.66) / 0.34)
      : mix(red, amber, (ratio - 0.25) / 0.41)
  return {
    color,
    arc: ended ? 100 : ratio * 100,
    level: ended ? 'ended' : low ? 'low' : ratio > 0.66 ? 'high' : 'mid',
  }
}

function useLiveRemainingSeconds(job: DemoJob) {
  const stopped = ['SEALED', 'WINDOW_EXPIRED'].includes(job.status)
  const speed = job.clock_speed > 0 ? job.clock_speed : 1
  const snapshotKey = `${job.server_time}:${job.remaining_safe_seconds}:${speed}`
  const [monotonicNow, setMonotonicNow] = useState(() => performance.now())
  const snapshotAt = useRef(performance.now())
  useEffect(() => {
    snapshotAt.current = performance.now()
    setMonotonicNow(snapshotAt.current)
  }, [snapshotKey])
  useEffect(() => {
    if (stopped) return
    const timer = window.setInterval(() => setMonotonicNow(performance.now()), 1000)
    return () => window.clearInterval(timer)
  }, [stopped])
  if (stopped) return Math.max(0, job.remaining_safe_seconds)
  const elapsed = Math.max(0, (monotonicNow - snapshotAt.current) / 1000)
  return Math.max(0, Math.ceil(job.remaining_safe_seconds - elapsed * speed))
}

function rescueHero(job: DemoJob) {
  if (job.status === 'HUMAN_TAKEOVER' || job.human_takeover) {
    return {
      title: 'Food plan: A person has taken over',
      mobile: 'Human review',
      caption: 'A person is placing this food',
      mobileCaption: 'Person alerted',
    }
  }
  if (job.status === 'COMPOST_REQUESTED') {
    return {
      title: job.scenario === 'nobody_accepts'
        ? 'Food plan: No one could accept it'
        : 'Food plan: Organic-waste collection is scheduled',
      mobile: 'Food pickup',
      caption: 'Collection code is ready to share',
      mobileCaption: 'Visual timer',
    }
  }
  if (job.status === 'WINDOW_EXPIRED') {
    return {
      title: 'Prototype food-time estimate elapsed',
      mobile: 'Estimate elapsed',
      caption: 'The prototype food-time estimate elapsed before collection. Choose organic-waste collection or close this food plan.',
      mobileCaption: 'Choose collection or close the plan',
    }
  }
  if (job.status === 'PICKED_UP') {
    return {
      title: 'Food plan: Pickup is on the way',
      mobile: 'Food pickup',
      caption: 'Time left to complete delivery',
      mobileCaption: 'Visual timer',
    }
  }
  if (job.status === 'ACCEPTED') {
    return {
      title: 'Food plan: Pickup is booked',
      mobile: 'Food pickup',
      caption: 'Time left to hand over the food safely',
      mobileCaption: 'Visual timer',
    }
  }
  if (job.scenario === 'bigger_expected') {
    return {
      title: 'Food plan: More food than expected',
      mobile: 'Food pickup',
      caption: 'Time left to find a home for the extra food',
      mobileCaption: 'Visual timer',
    }
  }
  if (job.scenario === 'nobody_accepts') {
    return {
      title: 'Food plan: Finding a recipient',
      mobile: 'Food pickup',
      caption: 'Time left to place the food safely',
      mobileCaption: 'Visual timer',
    }
  }
  if (job.scenario === 'decline_then_recover') {
    return {
      title: 'Food plan: Contacting the next charity',
      mobile: 'Food pickup',
      caption: 'Time left to place the food safely',
      mobileCaption: 'Visual timer',
    }
  }
  if (job.scenario === 'nothing_left') {
    return {
      title: 'Food plan: Checking what is left',
      mobile: 'Food pickup',
      caption: 'Time left to confirm the outcome',
      mobileCaption: 'Visual timer',
    }
  }
  return {
    title: 'Food plan: Finding a recipient',
    mobile: 'Food pickup',
    caption: 'Time left to place it safely',
    mobileCaption: 'Visual timer',
  }
}

function offerOutcome(job: DemoJob, matcher: RegExp) {
  const match = [...job.events].reverse().find((event) =>
    ['OFFER_ACCEPTED', 'OFFER_PARTIALLY_ACCEPTED', 'OFFER_DECLINED'].includes(event.type)
    && matcher.test(`${event.payload.recipient ?? ''} ${event.summary}`),
  )
  if (!match) return 'none' as const
  return match.type === 'OFFER_DECLINED' ? 'declined' as const : 'accepted' as const
}

const isDuplicateEvent = (event: JobEvent, index: number, events: JobEvent[]) =>
  event.type === 'SCENARIO_SELECTED' || events.findIndex((c) => c.type === event.type && c.summary === event.summary) !== index

function readPortalCapabilities(batchId: string): Record<string, string> {
  const key = portalCapabilityStorageKey(batchId)
  const rawCapabilities = window.localStorage.getItem(key)
  if (!rawCapabilities) return {}
  try {
    const parsed: unknown = JSON.parse(rawCapabilities)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    )
  } catch {
    window.localStorage.removeItem(key)
    return {}
  }
}

function portalCapabilitiesMissing(capabilities: Record<string, string>) {
  return ['food_bank', 'driver', 'charity', 'compost'].some((scope) => !capabilities[scope])
}

function PortalLinks({
  showQr, batchId, canRecover, recovering, recoveryError, onRecover,
}: {
  showQr: boolean
  batchId: string
  canRecover: boolean
  recovering: boolean
  recoveryError: string
  onRecover: () => void
}) {
  const [capabilities, setCapabilities] = useState(() => readPortalCapabilities(batchId))
  useEffect(() => {
    const refresh = () => setCapabilities(readPortalCapabilities(batchId))
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === portalCapabilityStorageKey(batchId)) refresh()
    }
    window.addEventListener(portalCapabilitiesUpdatedEvent, refresh)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(portalCapabilitiesUpdatedEvent, refresh)
      window.removeEventListener('storage', onStorage)
    }
  }, [batchId])
  const links = [
    ['UAE Food Bank', '/portal/food-bank', capabilities.food_bank],
    ['Food Donation Logistics', '/portal/food-bank?tab=collection', capabilities.driver],
    ['Registered Charity', '/portal/charity', capabilities.charity],
    ['Food Waste Recycling', '/portal/compost', capabilities.compost],
  ] as const
  return (
    <div className="simple-portal-links" aria-label="Shareable service links">
      {links.map(([label, path, capability]) => {
        const href = capability ? buildPortalShareHref(path, batchId, capability) : path
        const publicHref = capability ? new URL(href, getPublicBaseUrl()).toString() : href
        return (
        <div className="simple-portal-link" key={path}>
          {showQr && (capability
            ? <QRCodeSVG aria-label={`${label} portal QR code`} value={publicHref} size={240} level="M" marginSize={2} />
            : <span className="portal-qr-pending">QR after confirmation</span>)}
          <span>{label}</span>
          {capability
            ? <a href={publicHref} target="_blank" rel="noreferrer">Open ↗</a>
            : <span aria-label={`${label} link available after chef confirmation`}>Link after confirmation</span>}
        </div>
      )})}
      {portalCapabilitiesMissing(capabilities) && (
        <>
          <p className="portal-links-pending" role="status">
            {canRecover
              ? 'Secure links are missing for this food plan. Restore them to open service pages.'
              : 'Secure links are issued after the kitchen confirms the food details.'}
          </p>
          {canRecover && (
            <button className="simple-secondary portal-links-recover" disabled={recovering} onClick={onRecover} type="button">
              {recovering ? 'Restoring secure links…' : 'Restore links for this food plan'}
            </button>
          )}
          {recoveryError && <p className="simple-error" role="alert">{recoveryError}</p>}
        </>
      )}
      <small>Share these links only with the intended people. Each QR opens this food plan, and anyone with a link can view it. For phone scanning, this page must be reachable from the phone.</small>
    </div>
  )
}

function HallContextLink({ event }: { event: FoodEvent }) {
  const url = new URL(`/?hall=${encodeURIComponent(event.id)}`, getPublicBaseUrl()).toString()
  return (
    <div className="hall-context-link">
      <QRCodeSVG aria-label={`${event.name} hall QR code`} value={url} size={200} level="M" marginSize={2} />
      <span>Hall QR · {event.venue}</span>
      <a href={url} target="_blank" rel="noreferrer">Open chef link</a>
    </div>
  )
}

function ConsoleHeader({ job, reconnecting, onDemo }: { job: DemoJob; reconnecting: boolean; onDemo: () => void }) {
  const working = job.status !== 'DRAFT' && job.status !== 'SEALED'
  return (
    <header className={`simple-header${working ? ' simple-header-working' : ''}`}>
      <a className="simple-brand" href="/" aria-label="SafiOps home"><BrandMark className="simple-brand-logo" /></a>
      {working && (
        <div className="dual-progress" aria-label="Food plan progress">
          <Journey job={job} />
          <IntakeStepper job={job} />
        </div>
      )}
      <div className="simple-header-actions">
        {reconnecting && <span className="simple-reconnect" role="status">Reconnecting</span>}
        {job.clock_speed === 60 && <span className="simple-speed" role="status">Sped up</span>}
        <button aria-label="Open demo controls" className="simple-secondary demo-controls-button" onClick={onDemo} type="button">
          <MenuIcon aria-hidden="true" className="demo-controls-icon" size={18} />
          <span>Demo</span>
        </button>
      </div>
    </header>
  )
}

function IntakeStepper({ job }: { job: DemoJob }) {
  const steps = ['Event', 'Photos', 'Check', 'Place'] as const
  const has = (types: string[]) => job.events.some((event) => types.includes(event.type))
  const states = [
    Boolean(job.event_id || (job.event_name && job.venue_name)),
    Boolean(job.photos?.length) || has(['CHEF_CONFIRMED', 'SURPLUS_CONFIRMED']),
    has(['CHEF_CONFIRMED', 'SURPLUS_CONFIRMED']),
    has(['OFFER_SENT', 'OFFER_ACCEPTED', 'OFFER_PARTIALLY_ACCEPTED', 'OFFER_DECLINED']),
  ]
  const activeIndex = Math.min(states.findIndex((complete) => !complete), steps.length - 1)
  return (
    <ol className="intake-stepper" aria-label="Food plan setup progress">
      {steps.map((label, index) => (
        <li className={states[index] ? 'complete' : index === activeIndex ? 'current' : ''} key={label}>
          <span aria-hidden="true">{states[index] ? '✓' : index + 1}</span>{label}
        </li>
      ))}
    </ol>
  )
}

function Journey({ job }: { job: DemoJob }) {
  const labels = ['Asking', 'Pickup', 'Delivered']
  const delivered = job.events.some((event) => event.type === 'DELIVERY_CONFIRMED')
  const pickedUp = job.events.some((event) => event.type === 'PICKUP_CONFIRMED') || job.status === 'PICKED_UP'
  const accepted = job.events.some((event) => event.type === 'OFFER_ACCEPTED' || event.type === 'OFFER_PARTIALLY_ACCEPTED') || ['ACCEPTED', 'PICKED_UP'].includes(job.status)
  const current = delivered ? 3 : pickedUp ? 2 : accepted ? 1 : 0
  return (
    <ol className="simple-journey" aria-label="Food plan progress">
      {labels.map((label, index) => (
        <li className={index < current ? 'complete' : index === current ? 'current' : ''} key={label}>
          <span aria-hidden="true">{index < current ? '✓' : index + 1}</span>
          <strong>{label}</strong>
        </li>
      ))}
    </ol>
  )
}

function SafetyEstimateFields({
  idPrefix,
  cookedAt,
  cookedAtLocked = false,
  venueSetting,
  foodCategory,
  estimateError,
  confirmed,
  onCookedAtChange,
  onVenueSettingChange,
  onFoodCategoryChange,
  onConfirmedChange,
}: {
  idPrefix: string
  cookedAt: string
  cookedAtLocked?: boolean
  venueSetting: VenueSetting
  foodCategory: FoodCategory
  estimateError: string
  confirmed: boolean
  onCookedAtChange: (value: string) => void
  onVenueSettingChange: (value: VenueSetting) => void
  onFoodCategoryChange: (value: FoodCategory) => void
  onConfirmedChange: (value: boolean) => void
}) {
  const confirmationId = `${idPrefix}-details-confirmed`
  return (
    <section className="safety-confirmation-fields" aria-label="Food details for pickup request">
      <label className="menu-location-field" htmlFor={`${idPrefix}-cooked-at`}>
        Food cooked at
        <input id={`${idPrefix}-cooked-at`} required type="datetime-local" max={dateTimeLocalValue(new Date().toISOString())} value={cookedAt} disabled={cookedAtLocked} readOnly={cookedAtLocked} onChange={(event) => onCookedAtChange(event.target.value)} />
      </label>
      {cookedAtLocked && <small>Using the cooked time saved with this event.</small>}
      <fieldset className="voice-menu-dishes">
        <legend>Where is the food being held?</legend>
        <label><input checked={venueSetting === 'indoor'} name={`${idPrefix}-setting`} onChange={() => onVenueSettingChange('indoor')} type="radio" />Indoors with air conditioning</label>
        <label><input checked={venueSetting === 'outdoor'} name={`${idPrefix}-setting`} onChange={() => onVenueSettingChange('outdoor')} type="radio" />Outdoors / not air-conditioned</label>
      </fieldset>
      <fieldset className="voice-menu-dishes">
        <legend>Which type best describes this food?</legend>
        <label><input checked={foodCategory === 'cooked_perishable'} name={`${idPrefix}-category`} onChange={() => onFoodCategoryChange('cooked_perishable')} type="radio" />Cooked or perishable food</label>
        <label><input checked={foodCategory === 'low_risk'} name={`${idPrefix}-category`} onChange={() => onFoodCategoryChange('low_risk')} type="radio" />Dry, low-risk food only (such as bread, dry snacks, or whole fruit)</label>
      </fieldset>
      {estimateError && <p className="safety-estimate-error" role="alert">{estimateError}</p>}
      <label className="food-details-confirmation" htmlFor={confirmationId}>
        <input id={confirmationId} checked={confirmed} onChange={(event) => onConfirmedChange(event.target.checked)} type="checkbox" />
        I reviewed the cooked time, venue setting, and food type.
      </label>
    </section>
  )
}

function StartView({ job }: { job: DemoJob }) {
  const { command, pending, refresh } = useJobSync()
  const [quickMode] = useState(() => new URLSearchParams(window.location.search).get('quick') === '1')
  const photoInput = useRef<HTMLInputElement>(null)
  const quickPhotoInput = useRef<HTMLInputElement>(null)
  const menuInput = useRef<HTMLInputElement>(null)
  const recognition = useRef<SpeechRecognitionLike | null>(null)

  const [events, setEvents] = useState<FoodEvent[]>([])
  const [eventsLoaded, setEventsLoaded] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<FoodEvent | null>(null)
  const [managerSelectedEvent, setManagerSelectedEvent] = useState<FoodEvent | null>(null)
  const [step, setStep] = useState<'event' | 'photos' | 'check'>('photos')
  const [photos, setPhotos] = useState<File[]>([])
  const [analysis, setAnalysis] = useState<EventAnalysis | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [selectedNewFoods, setSelectedNewFoods] = useState<string[]>([])
  const [looksRight, setLooksRight] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState('')
  const [voiceNote, setVoiceNote] = useState('')
  const [voiceSelectedDishes, setVoiceSelectedDishes] = useState<string[]>([])
  const [voiceUntouched, setVoiceUntouched] = useState(false)
  const [voiceHandlingKnown, setVoiceHandlingKnown] = useState(false)
  const [foodCookedAt, setFoodCookedAt] = useState('')
  const [venueSetting, setVenueSetting] = useState<VenueSetting>('indoor')
  const [foodCategory, setFoodCategory] = useState<FoodCategory>('cooked_perishable')
  const [pickupPlanConfirmed, setPickupPlanConfirmed] = useState(false)
  const [foodSafetyEstimate, setFoodSafetyEstimate] = useState<FoodSafetyEstimate | null>(null)
  const [estimateError, setEstimateError] = useState('')
  const [listening, setListening] = useState(false)
  const [managerMode, setManagerMode] = useState(false)
  const [showNewEvent, setShowNewEvent] = useState(false)
  const [eventName, setEventName] = useState('')
  const [eventVenue, setEventVenue] = useState('')
  const [eventCookedAt, setEventCookedAt] = useState('')
  const [pickupPoint, setPickupPoint] = useState('')
  const [pickupCoordinates, setPickupCoordinates] = useState<{ latitude: number; longitude: number } | null>(null)
  const [locationStatus, setLocationStatus] = useState('')
  const [menuItems, setMenuItems] = useState<EventMenuItem[]>([])
  const [menuFiles, setMenuFiles] = useState<File[]>([])
  const [menuExtractionProvider, setMenuExtractionProvider] = useState('')
  const [menuExtractionFallback, setMenuExtractionFallback] = useState(false)
  const [menuConfirmed, setMenuConfirmed] = useState(false)
  const [menuError, setMenuError] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [headsUpSizeClass, setHeadsUpSizeClass] = useState<'none_likely' | 'small' | 'medium' | 'large'>('small')
  const [pendingEndOutcome, setPendingEndOutcome] = useState<'some_left' | 'not_sure' | null>(null)
  const [surplusWeightKg, setSurplusWeightKg] = useState(String(job.estimated_weight_kg || 24))
  const [quickDetails, setQuickDetails] = useState<{
    eventName: string
    contact: string
    pickupLocation: string
    foodDescription: string
    cookedAt: string
    venueSetting: VenueSetting
    foodCategory: FoodCategory
    untouched: boolean
    handlingKnown: boolean
    pickupPlanConfirmed: boolean
  }>({
    eventName: '', contact: '', pickupLocation: '', foodDescription: '', cookedAt: '',
    venueSetting: 'indoor', foodCategory: 'cooked_perishable',
    untouched: false, handlingKnown: false, pickupPlanConfirmed: false,
  })
  const [quickPhotoStatus, setQuickPhotoStatus] = useState('')

  useEffect(() => {
    let active = true
    const loadEvents = async () => {
      try {
        const available = await getFoodEvents()
        if (!active) return
        setEvents(available)
        const params = new URLSearchParams(window.location.search)
        const requestedId = params.get('hall') ?? params.get('event_id')
        const matchingEvent = requestedId
          ? available.find((item) => item.id === requestedId) ?? null
          : !quickMode && job.event_id
            ? available.find((item) => item.id === job.event_id) ?? null
            : !quickMode && available.length === 1 ? available[0] : null
        if (matchingEvent) {
          if (!quickMode && job.event_id !== matchingEvent.id) await selectFoodEvent(matchingEvent.id, job.batch_id)
          if (active) {
            setSelectedEvent(matchingEvent)
            setFoodCookedAt(dateTimeLocalValue(matchingEvent.cooked_at))
            setPickupCoordinates(matchingEvent.location_latitude != null && matchingEvent.location_longitude != null
              ? { latitude: matchingEvent.location_latitude, longitude: matchingEvent.location_longitude }
              : null)
            setStep(quickMode ? 'event' : 'photos')
            setQuickDetails((current) => ({
              ...current,
              eventName: matchingEvent.name,
              contact: matchingEvent.contact,
              pickupLocation: matchingEvent.pickup_location || matchingEvent.venue,
              foodDescription: current.foodDescription || matchingEvent.menu_items.map((item) => item.name).join(', '),
            }))
          }
        } else {
          setStep('event')
        }
      } catch (cause) {
        if (active) setFormError(cause instanceof Error ? cause.message : 'Could not load the venue menu.')
      } finally {
        if (active) setEventsLoaded(true)
      }
    }
    void loadEvents()
    return () => { active = false; recognition.current?.stop() }
  }, [job.event_id, quickMode])

  const estimateCookedAt = quickMode ? quickDetails.cookedAt : foodCookedAt
  const estimateVenueSetting = quickMode ? quickDetails.venueSetting : venueSetting
  const estimateFoodCategory = quickMode ? quickDetails.foodCategory : foodCategory

  useEffect(() => {
    let active = true
    setFoodSafetyEstimate(null)
    setEstimateError('')
    if (!quickMode && step !== 'check') {
      return () => { active = false }
    }
    if (!estimateCookedAt) {
      return () => { active = false }
    }
    const cookedAt = new Date(estimateCookedAt)
    if (!Number.isFinite(cookedAt.getTime())) {
      setEstimateError('Enter a valid cooked time.')
      return () => { active = false }
    }
    const coordinates = pickupCoordinates ?? (
      selectedEvent?.location_latitude != null && selectedEvent.location_longitude != null
        ? { latitude: selectedEvent.location_latitude, longitude: selectedEvent.location_longitude }
        : null
    )
    if (estimateVenueSetting === 'outdoor' && !coordinates) {
      setEstimateError('Pickup coordinates are required to check outdoor conditions.')
      return () => { active = false }
    }

    const timer = window.setTimeout(() => {
      void getFoodSafetyEstimate({
        food_cooked_at: cookedAt.toISOString(),
        venue_setting: estimateVenueSetting,
        food_category: estimateFoodCategory,
        ...(coordinates ? { latitude: coordinates.latitude, longitude: coordinates.longitude } : {}),
      }).then((estimate) => {
        if (active) setFoodSafetyEstimate(estimate)
      }).catch((cause: unknown) => {
        if (active) setEstimateError(cause instanceof Error ? cause.message : 'Could not check the outdoor conditions.')
      })
    }, 250)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [
    quickMode, step, estimateCookedAt, estimateVenueSetting, estimateFoodCategory,
    pickupCoordinates?.latitude, pickupCoordinates?.longitude,
    selectedEvent?.location_latitude, selectedEvent?.location_longitude,
  ])

  const readFileBase64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '')
      reader.onerror = () => reject(new Error(`Could not read ${file.name}.`))
      reader.readAsDataURL(file)
    })

  const analyzePhotos = async (files: File[]) => {
    if (!selectedEvent) return
    if (selectedEvent.location_latitude == null || selectedEvent.location_longitude == null) {
      setFormError('Pickup coordinates are required for a live weather check. Edit this event and capture its location before analyzing photos.')
      return
    }
    if (!files.length || files.length > 3) {
      setFormError('Choose between one and three leftover photos.')
      return
    }
    setPhotos(files); setAnalysis(null); setLooksRight(false); setBusy(true)
    setAnalysisProgress(`Analyzing ${files.length} photo${files.length === 1 ? '' : 's'}…`); setFormError('')
    try {
      let completed = 0
      const results = await Promise.all(files.map(async (file, index) => {
        setAnalysisProgress(`Analyzing photo ${index + 1} of ${files.length}…`)
        const compressed = await compressImageFile(file)
        const result = await analyzeEventLeftovers(selectedEvent.id, job.batch_id, {
          photo_name: file.name, photo_base64: await readFileBase64(compressed),
          voice_note: voiceNote.trim(), served_status: 'untouched',
        })
        completed += 1
        setAnalysisProgress(completed === files.length ? 'Combining results…' : `Processed ${completed} of ${files.length} photos…`)
        return result
      }))
      const currentJob = await getJob(job.batch_id)
      const observations = currentJob.observations ?? []
      const matched = new Set(observations.filter((item) => item.detected).map((item) => item.menu_item))
      const result: EventAnalysis = {
        observations,
        unmatched: currentJob.unmatched ?? [],
        menu_items_not_seen: selectedEvent.menu_items.map((item) => item.name).filter((name) => !matched.has(name)),
        approved_items: currentJob.approved_items ?? [],
        compost_only: currentJob.compost_only ?? [],
        model: {
          provider: [...new Set(results.map((item) => item.model.provider))].join(', '),
          fallback: results.some((item) => item.model.fallback),
        },
      }
      setAnalysis(result)
      setSelected([...new Set(voiceSelectedDishes)])
      setSelectedNewFoods([])
      setLooksRight(false)
      setStep('check')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Photo analysis failed.')
    } finally {
      setBusy(false)
    }
  }

  const choosePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (!files.length) return
    if (pendingEndOutcome && job.event_id) {
      try {
        await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: pendingEndOutcome })
      } catch (cause) {
        setFormError(cause instanceof Error ? cause.message : 'Could not record the end-of-service outcome.')
        setPendingEndOutcome(null)
        return
      }
    }
    setPendingEndOutcome(null)
    await analyzePhotos(files)
  }

  const chooseQuickPhotos = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (!files.length) return
    if (files.length > 3) {
      setFormError('Choose up to three food photos at a time.')
      return
    }

    setBusy(true)
    setFormError('')
    setQuickPhotoStatus(`Preparing ${files.length} food photo${files.length === 1 ? '' : 's'}…`)
    try {
      const suggestions = await Promise.all(files.map(async (file) => {
        const compressed = await compressImageFile(file)
        const result = await describeQuickRescueFood({
          photo_name: file.name,
          content_type: compressed.type,
          photo_base64: await readFileBase64(compressed),
        })
        return result.description
      }))
      const draft = suggestions.filter(Boolean).join('; ')
      if (!draft) throw new Error('No food description was suggested. Type or dictate the food details instead.')
      setQuickDetails((current) => ({
        ...current,
        foodDescription: [current.foodDescription.trim(), draft].filter(Boolean).join('; '),
      }))
      setQuickPhotoStatus('Photo suggestions added as an editable draft. Review them; photos are not saved by SafiOps.')
    } catch (cause) {
      setQuickPhotoStatus('')
      setFormError(cause instanceof Error ? cause.message : 'Could not analyze the food photo.')
    } finally {
      setBusy(false)
    }
  }

  const startVoiceNote = (update: (value: string) => void = (value) => setVoiceNote((c) => `${c} ${value}`.trim())) => {
    if (!window.isSecureContext) {
      setFormError('Voice input needs a secure HTTPS page on this device.')
      return
    }
    const SpeechRecognition = (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition
    if (!SpeechRecognition) {
      setFormError('Voice dictation is not available in this browser.')
      return
    }
    const instance = new SpeechRecognition()
    instance.lang = navigator.language || 'en'
    instance.interimResults = false
    instance.onresult = (e) => update(Array.from({ length: e.results.length }, (_, i) => e.results[i]?.[0]?.transcript ?? '').join(' '))
    instance.onerror = (event) => {
      setListening(false)
      const message = event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'Allow microphone and speech recognition access in your browser, or type the food details.'
        : event.error === 'network'
          ? 'Browser speech recognition needs an internet connection. Type the food details instead.'
          : 'Voice note was not captured. Type the food details instead.'
      setFormError(message)
    }
    instance.onend = () => setListening(false)
    recognition.current = instance
    setListening(true)
    try { instance.start() } catch { setListening(false); setFormError('Could not access voice input.') }
  }

  const extractMenuFiles = async (files: File[], notes: string) => {
    if (!files.length) return
    setBusy(true); setMenuError('')
    try {
      const extracted = await Promise.all(files.map(async (file) => {
        const contentType = getFileContentType(file)
        const isText = contentType.startsWith('text/')
        const uploadFile = !isText && contentType.startsWith('image/')
          ? await compressImageFile(file)
          : file
        return extractEventMenu({
          text: isText ? `${await file.text()}\n${notes}` : notes,
          filename: file.name, content_type: isText ? contentType : uploadFile.type || contentType,
          file_base64: isText ? '' : await readFileBase64(uploadFile),
        })
      }))
      const uniqueItems = new Map<string, EventMenuItem>()
      extracted.flatMap((r) => r.items).forEach((item) => {
        const key = item.name.trim().toLocaleLowerCase()
        if (!uniqueItems.has(key)) uniqueItems.set(key, { ...item, confirmed: false })
      })
      const items = [...uniqueItems.values()]
      setMenuItems(items); setMenuConfirmed(false)
      setMenuExtractionProvider([...new Set(extracted.map((r) => r.model.provider))].join(', '))
      setMenuExtractionFallback(extracted.some((r) => r.model.fallback))
      if (!items.length) {
        const detail = extracted.map((result) => result.model).find((model) => model.reason)
        setMenuError(menuExtractionFailureMessage(detail ?? { fallback: extracted.some((result) => result.model.fallback) }))
      }
    } catch (cause) {
      setMenuError(cause instanceof Error ? cause.message : 'Menu extraction failed.')
    } finally {
      setBusy(false)
    }
  }

  const chooseMenuFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? [])
    event.currentTarget.value = ''
    if (!files.length) return
    if (files.length > 3) { setMenuError('Upload one menu document or up to three menu images.'); return }
    setMenuFiles(files)
    setEventName((files[0]?.name ?? 'Event menu').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '))
    setMenuConfirmed(false)
    await extractMenuFiles(files, '')
  }

  const saveEvent = async () => {
    if (!pickupCoordinates) {
      setMenuError('Capture pickup coordinates to enable the live weather check before saving this event.')
      return
    }
    if (!menuFiles.length || !menuItems.length || !menuConfirmed) {
      setMenuError('Upload a menu, review the dietary details and confirm them to save.')
      return
    }
    if (!eventVenue.trim() || !pickupPoint.trim()) {
      setMenuError('Enter the venue name and pickup point before saving.')
      return
    }
    setBusy(true)
    try {
      const now = new Date()
      const event = await createFoodEvent({
        id: `event-${crypto.randomUUID()}`,
        name: eventName.trim() || 'Event menu',
        type: 'Event menu',
        venue: eventVenue.trim() || 'Venue details to confirm',
        pickup_location: pickupPoint.trim() || eventVenue.trim() || 'Venue details to confirm',
        cooked_at: eventCookedAt ? new Date(eventCookedAt).toISOString() : undefined,
        location_latitude: pickupCoordinates?.latitude ?? null,
        location_longitude: pickupCoordinates?.longitude ?? null,
        start: now.toISOString(),
        end: new Date(now.getTime() + 4 * 60 * 60_000).toISOString(),
        guest_count: 1, contact: 'Venue manager', status: 'planned',
        menu_items: menuItems.map((item) => ({ ...item, confirmed: true })),
      })
      setEvents((c) => [event, ...c]); setManagerSelectedEvent(event); setShowNewEvent(false); setMenuError('')
    } catch (cause) {
      setMenuError(cause instanceof Error ? cause.message : 'Could not save this event.')
    } finally {
      setBusy(false)
    }
  }

  const captureLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus('This browser does not provide device location. Enable Location Services and retry; event coordinates are required for weather checks.')
      return
    }
    setLocationStatus('Requesting device location…')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { setPickupCoordinates({ latitude: coords.latitude, longitude: coords.longitude }); setLocationStatus('Coordinates captured.') },
      (error) => {
        const detail = error.code === error.PERMISSION_DENIED
          ? 'Location permission is denied or Location Services are off.'
          : error.code === error.POSITION_UNAVAILABLE
            ? 'The device could not determine its location.'
            : 'The location request timed out.'
        setLocationStatus(`${detail} Turn on Location Services, allow this browser to use location, then retry. Event coordinates are required for weather checks.`)
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  const chooseEvent = async (event: FoodEvent) => {
    if (event.location_latitude == null || event.location_longitude == null) {
      setFormError(`Add pickup coordinates to ${event.name} before starting a rescue so live weather can be checked.`)
      return
    }
    setBusy(true)
    try {
      await selectFoodEvent(event.id, job.batch_id)
      setSelectedEvent(event)
      setPickupCoordinates({ latitude: event.location_latitude, longitude: event.location_longitude })
      setPhotos([])
      setAnalysis(null)
      setSelected([])
      setVoiceNote('')
      setVoiceSelectedDishes([])
      setVoiceUntouched(false)
      setVoiceHandlingKnown(false)
      setFoodCookedAt(dateTimeLocalValue(event.cooked_at))
      setPickupPlanConfirmed(false)
      setFoodSafetyEstimate(null)
      setEstimateError('')
      setLooksRight(false)
      setStep('photos')
      setManagerMode(false)
      setFormError('')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not select this event.')
    } finally {
      setBusy(false)
    }
  }

  const removeEvent = async (event: FoodEvent) => {
    if (!window.confirm(`Delete the saved menu “${event.name}”?`)) return
    setBusy(true); setMenuError('')
    try {
      await deleteFoodEvent(event.id)
      setEvents((c) => c.filter((s) => s.id !== event.id))
      if (managerSelectedEvent?.id === event.id) setManagerSelectedEvent(null)
    } catch (cause) {
      setMenuError(cause instanceof Error ? cause.message : 'Could not delete this menu.')
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    const confirmedDishes = [...new Set([...selected, ...selectedNewFoods])]
    if (!confirmedDishes.length || !looksRight || !selectedEvent) {
      setFormError(!looksRight ? 'Review and confirm the food details before continuing.' : 'Select at least one food item.')
      return
    }
    const confirmedWeight = Number(surplusWeightKg)
    if (!Number.isFinite(confirmedWeight) || confirmedWeight <= 0) { setFormError('Enter a valid weight.'); return }
    const cookedAt = new Date(foodCookedAt)
    if (!foodCookedAt || !Number.isFinite(cookedAt.getTime()) || cookedAt.getTime() > Date.now()) {
      setFormError('Enter when the food was cooked. The time cannot be in the future.')
      return
    }
    if (!foodSafetyEstimate) {
      setFormError('Wait for the pickup estimate to finish before continuing.')
      return
    }
    if (!pickupPlanConfirmed) {
      setFormError('Review the cooked time, venue setting, and food type before continuing.')
      return
    }
    const menuSelectionIntake = !analysis && selected.length > 0 && !voiceNote.trim() && selectedNewFoods.length === 0
    const descriptionIntake = menuSelectionIntake || (!analysis
      ? Boolean(voiceNote.trim()) || selectedNewFoods.length > 0
      : Boolean(voiceNote.trim())
      || selectedNewFoods.length > 0
      || selected.some((dish) => !analysis.observations.some((item) => item.detected && item.menu_item === dish)))
    const foodDescription = voiceNote.trim() || confirmedDishes.join(', ')
    try {
      if (job.event_id && job.end_of_service_outcome !== 'some_left') await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'some_left' })
      await command('CHEF_CONFIRMED', 'chef', {
        dishes: confirmedDishes,
        photo_name: photos.map((p) => p.name).join(', ') || 'voice-description',
        ...(descriptionIntake ? {
          intake_method: menuSelectionIntake ? 'menu_selection' : 'combined',
          ...(!menuSelectionIntake ? { voice_note: foodDescription } : {}),
        } : {}),
        confirmed_new_items: selectedNewFoods,
        food_description: foodDescription,
        untouched_confirmed: voiceUntouched,
        handling_history_confirmed: voiceHandlingKnown,
        estimated_weight_kg: confirmedWeight,
        cooked_at: cookedAt.toISOString(),
        venue_setting: venueSetting,
        food_category: foodCategory,
        pickup_plan_confirmed: true,
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The rescue could not be started.')
    }
  }

  const submitVoiceIntake = async () => {
    if (!selectedEvent) return
    const description = voiceNote.trim()
    if (!description && !voiceSelectedDishes.length && !analysis) {
      setFormError('Add a description, choose a saved-menu dish, or upload a food photo.')
      return
    }
    setSelected([...new Set(voiceSelectedDishes)])
    setSelectedNewFoods([])
    setLooksRight(false)
    setFormError('')
    setStep('check')
  }

  const submitQuickRescue = async () => {
    if (!pickupCoordinates) {
      setFormError('Capture the pickup coordinates to enable the live weather check.')
      return
    }
    const foodDescription = quickDetails.foodDescription.trim()
    const weight = Number(surplusWeightKg)
    if (!quickDetails.eventName.trim() || !quickDetails.contact.trim() || !quickDetails.pickupLocation.trim() || !foodDescription) {
      setFormError('Fill in all required event and food details.')
      return
    }
    if (!Number.isFinite(weight) || weight <= 0) { setFormError('Enter a valid weight.'); return }
    const cookedAt = new Date(quickDetails.cookedAt)
    if (!quickDetails.cookedAt || !Number.isFinite(cookedAt.getTime()) || cookedAt.getTime() > Date.now()) {
      setFormError('Enter when the food was cooked. The time cannot be in the future.')
      return
    }
    if (!foodSafetyEstimate) {
      setFormError('Wait for the pickup estimate to finish before continuing.')
      return
    }
    if (!quickDetails.pickupPlanConfirmed) {
      setFormError('Review the cooked time, venue setting, and food type before continuing.')
      return
    }
    try {
      await command('CHEF_CONFIRMED', 'chef', {
        quick_rescue: true, dishes: [foodDescription.slice(0, 160)],
        photo_name: 'quick-rescue',
        untouched_confirmed: quickDetails.untouched, handling_history_confirmed: quickDetails.handlingKnown,
        estimated_weight_kg: weight, event_name: quickDetails.eventName.trim(),
        venue_name: quickDetails.eventName.trim(), contact: quickDetails.contact.trim(),
        pickup_location: quickDetails.pickupLocation.trim(), pickup_location_coordinates: pickupCoordinates,
        cooked_at: cookedAt.toISOString(),
        venue_setting: quickDetails.venueSetting,
        food_category: quickDetails.foodCategory,
        pickup_plan_confirmed: true,
        food_description: foodDescription,
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not start this quick rescue.')
    }
  }

  const confirmNothingLeft = async () => {
    if (pending) return
    try { await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'nothing_left' }) }
    catch (cause) { setFormError(cause instanceof Error ? cause.message : 'Could not record outcome.') }
  }

  const sendHeadsUp = async (event: FoodEvent) => {
    setBusy(true); setFormError('')
    try {
      if (job.event_id !== event.id) { await selectFoodEvent(event.id, job.batch_id); await refresh() }
      await command('HEADS_UP_SENT', 'organiser', { size_class: headsUpSizeClass })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not send the event notice.')
    } finally {
      setBusy(false)
    }
  }

  const managerView = (
    <section className="simple-intake">
      <div className="simple-intake-title">
        <p className="simple-eyebrow">DAYTIME SETUP</p>
        <h1>Dish library</h1>
        <p>Prepare menus and hall QR codes before service.</p>
      </div>
      {managerSelectedEvent ? (
        <section className="manager-event-detail">
          <button className="simple-text-button" onClick={() => setManagerSelectedEvent(null)} type="button">← All menus</button>
          <h2>{managerSelectedEvent.name}</h2>
          <p>{managerSelectedEvent.venue} · {managerSelectedEvent.menu_items.length} dishes</p>
          <HallContextLink event={managerSelectedEvent} />
          <ul className="manager-menu-list">
            {managerSelectedEvent.menu_items.map((item) => (
              <li key={item.id}>
                <strong>{item.name}</strong>
                <span>{item.allergens.length ? `Allergens: ${item.allergens.join(', ')}` : 'No allergens listed'} · Halal: {item.halal}</span>
              </li>
            ))}
          </ul>
          <label className="heads-up-size">Estimated surplus size <span className="assumed-badge">Estimate</span>
            <select value={headsUpSizeClass} onChange={(e) => setHeadsUpSizeClass(e.target.value as typeof headsUpSizeClass)}>
              <option value="none_likely">None likely</option>
              <option value="small">Small</option>
              <option value="medium">Medium</option>
              <option value="large">Large</option>
            </select>
          </label>
          <button className="simple-secondary" disabled={busy || job.heads_up_sent || job.status !== 'DRAFT'} onClick={() => void sendHeadsUp(managerSelectedEvent)} type="button">
            {job.heads_up_sent && job.event_id === managerSelectedEvent.id ? 'Event notice sent' : 'Send event notice to UAE Food Bank'}
          </button>
          <button className="simple-secondary" disabled={busy} onClick={() => void removeEvent(managerSelectedEvent)} type="button"><Trash2 size={16} />Delete saved menu</button>
          <button className="simple-primary" disabled={busy} onClick={() => void chooseEvent(managerSelectedEvent)} type="button">
            {busy ? 'Opening food details…' : 'Open food details'}
          </button>
        </section>
      ) : !showNewEvent ? (
        <>
          {events.length ? (
            <div className="event-list">
              {events.map((event) => (
                <div className="event-setup-card" key={event.id}>
                  <button className="event-card" onClick={() => setManagerSelectedEvent(event)} type="button">
                    <strong>{event.name}</strong><span>{event.venue}</span><small>{event.menu_items.length} dishes</small>
                  </button>
                  <HallContextLink event={event} />
                  <button aria-label={`Delete ${event.name}`} className="simple-text-button event-delete-button" disabled={busy} onClick={() => void removeEvent(event)} type="button"><Trash2 size={15} />Delete</button>
                </div>
              ))}
            </div>
          ) : <p className="simple-hint">No saved menus yet.</p>}
          <button className="simple-primary" onClick={() => { setMenuFiles([]); setMenuItems([]); setEventCookedAt(''); setShowNewEvent(true) }} type="button"><Plus size={18} />Add event menu</button>
        </>
      ) : (
        <div className="new-event-form menu-upload-panel">
          <h2>{eventName || 'Add a menu'}</h2>
          <label className="menu-location-field">Venue name<input required value={eventVenue} onChange={(e) => setEventVenue(e.target.value)} placeholder="Hotel or venue name" /></label>
          <label className="menu-location-field">Food cooked at (optional)<input type="datetime-local" value={eventCookedAt} onChange={(e) => setEventCookedAt(e.target.value)} /></label>
          <label className="menu-location-field">Pickup point<input required value={pickupPoint} onChange={(e) => setPickupPoint(e.target.value)} placeholder="Building, entrance, loading bay" /></label>
          <button aria-label="Capture required pickup coordinates" className="simple-secondary" onClick={captureLocation} type="button">{pickupCoordinates ? 'Refresh device coordinates' : 'Capture device coordinates'}</button>
          {locationStatus && <p className="location-status" role={/denied|turned off|could not|unavailable|timed out|does not provide/i.test(locationStatus) ? 'alert' : 'status'}>{locationStatus}</p>}
          <input ref={menuInput} accept=".csv,.pdf,.docx,image/*" className="visually-hidden" multiple onChange={(e) => void chooseMenuFiles(e)} type="file" />
          <button className="simple-primary" disabled={busy} onClick={() => menuInput.current?.click()} type="button">{busy ? 'Reading menu…' : 'Upload menu files'}</button>
          {menuExtractionProvider && <p className="ai-source-label">Menu reader: {menuExtractionProvider} · {menuExtractionFallback ? 'fallback' : 'AI draft'}</p>}
          {menuItems.length > 0 && (
            <div className="menu-dietary-summary">
              {menuItems.map((item, idx) => (
                <fieldset key={item.id}>
                  <strong>{item.name}</strong>
                  <label>Allergens<input value={item.allergens.join(', ')} onChange={(e) => setMenuItems((c) => c.map((x, i) => i === idx ? { ...x, allergens: e.target.value.split(',').map((v) => v.trim()).filter(Boolean) } : x))} /></label>
                  <label>Halal<select value={item.halal} onChange={(e) => setMenuItems((c) => c.map((x, i) => i === idx ? { ...x, halal: e.target.value as EventMenuItem['halal'] } : x))}><option value="unknown">Not confirmed</option><option value="yes">Yes</option><option value="no">No</option></select></label>
                </fieldset>
              ))}
              <label className="menu-confirm-row"><input checked={menuConfirmed} onChange={(e) => setMenuConfirmed(e.target.checked)} type="checkbox" /> I confirm these dishes and details.</label>
            </div>
          )}
          {menuError && <p className="simple-error" role="alert">{menuError}</p>}
          <div className="intake-actions">
            <button className="simple-secondary" onClick={() => setShowNewEvent(false)} type="button">Cancel</button>
            <button className="simple-primary" disabled={busy || !menuItems.length} onClick={() => void saveEvent()} type="button">{busy ? 'Saving…' : 'Create event card'}</button>
          </div>
        </div>
      )}
      {formError && <p className="simple-error" role="alert">{formError}</p>}
    </section>
  )

  const quickView = (
    <section className="simple-intake chef-intake">
      {!selectedEvent ? (
        <div className="simple-intake-title"><p className="simple-eyebrow">HALL MENU</p><h1>{eventsLoaded ? 'Choose this hall’s menu' : 'Loading hall menu…'}</h1></div>
      ) : (
        <div className="simple-intake-title"><p className="simple-eyebrow">FOOD DETAILS · {selectedEvent.venue}</p><h1>Food left over?</h1><p>Add one to three photos or a short description.</p></div>
      )}
      {!selectedEvent && events.length > 0 && (
        <div className="event-list">
          {events.map((event) => (
            <button className="event-card" disabled={busy} key={event.id} onClick={() => void chooseEvent(event)} type="button">
              <strong>{event.name}</strong><span>{event.venue}</span>
            </button>
          ))}
        </div>
      )}
      <input ref={photoInput} accept="image/*" className="visually-hidden" multiple onChange={(e) => void choosePhoto(e)} type="file" />
      {selectedEvent && (
        <>
          <div className="end-of-service-choices" aria-label="End of service outcome">
            <p>End of service: what is left?</p>
            <button className="simple-secondary" disabled={pending || job.end_of_service_outcome === 'nothing_left'} onClick={() => void confirmNothingLeft()} type="button">Nothing left</button>
            <button className="simple-primary photo-button" disabled={busy} onClick={() => { setPendingEndOutcome('some_left'); photoInput.current?.click() }} type="button"><Camera size={18} />{busy ? 'Checking…' : 'Check food photo'}</button>
            <button className="simple-secondary" disabled={busy} onClick={() => { setPendingEndOutcome('not_sure'); photoInput.current?.click() }} type="button">Not sure — review photos</button>
          </div>
          <div className="voice-intake-panel">
            <p className="location-status">Add food photos, a description, saved-menu dishes, or any combination. Photos are sent to the configured AI provider for draft suggestions and are not saved by SafiOps.</p>
            {analysisProgress && <p className="simple-processing-status" role="status"><span className="simple-processing-spinner" />{analysisProgress}</p>}
            <label className="leftover-note" htmlFor="voice-note">Short description (optional)<textarea id="voice-note" rows={2} value={voiceNote} onChange={(e) => setVoiceNote(e.target.value)} /></label>
            <div className="voice-safety-checks" aria-label="Food safety confirmations">
              <label><input checked={voiceUntouched} onChange={(e) => setVoiceUntouched(e.target.checked)} type="checkbox" />Food is untouched and has not been served</label>
              <label><input checked={voiceHandlingKnown} onChange={(e) => setVoiceHandlingKnown(e.target.checked)} type="checkbox" />Food handling history is known</label>
            </div>
            <fieldset className="voice-menu-dishes">
              <legend>Which saved-menu dishes are left?</legend>
              {selectedEvent.menu_items.map((item) => (
                <label key={item.id}>
                  <input
                    checked={voiceSelectedDishes.includes(item.name)}
                    onChange={(e) => setVoiceSelectedDishes((current) => e.target.checked
                      ? [...current, item.name]
                      : current.filter((dish) => dish !== item.name))}
                    type="checkbox"
                  />
                  {item.name}
                </label>
              ))}
            </fieldset>
            <label className="surplus-weight-field voice-weight-field">Approximate weight (kg)<input inputMode="decimal" min="0.1" step="0.1" type="number" value={surplusWeightKg} onChange={(e) => setSurplusWeightKg(e.target.value)} /></label>
            <button className={`simple-secondary voice-action-button${listening ? ' is-listening' : ''}`} onClick={() => listening ? recognition.current?.stop() : startVoiceNote()} type="button">
              {listening ? <span aria-hidden="true" className="voice-wave"><i /><i /><i /><i /><i /></span> : <Mic size={18} />}
              {listening ? 'Stop listening' : 'Voice description'}
            </button>
            {listening && <p className="voice-listening-status" role="status">Listening — speak now</p>}
            <button className="simple-primary" disabled={pending || (!voiceNote.trim() && !voiceSelectedDishes.length && !analysis)} onClick={() => void submitVoiceIntake()} type="button"><Route size={18} />Review food details</button>
          </div>
        </>
      )}
      {formError && <p className="simple-error" role="alert">{formError}</p>}
    </section>
  )

  const suggestedMenuDishes = selectedEvent
    ? [...new Set([
      ...(analysis?.observations ?? []).filter((item) => item.detected).map((item) => item.menu_item),
      ...suggestMenuDishes(voiceNote, selectedEvent.menu_items),
    ])]
    : []
  const unlistedFoodSuggestions = selectedEvent
    ? [...new Set([
      ...(analysis?.unmatched ?? []),
      ...suggestUnlistedFoods(voiceNote, selectedEvent.menu_items),
      ...selectedNewFoods,
    ])].filter((name) => !selectedEvent.menu_items.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
    : []

  const verifyView = step === 'check' && selectedEvent ? (
    <section className="simple-intake" aria-label="Verify food details">
      <div className="simple-intake-title"><p className="simple-eyebrow">KITCHEN CHECK</p><h1>{looksRight ? 'Confirm food details' : 'Review food details'}</h1><p>Check the photo suggestions, description, and selected dishes before the food plan starts.</p></div>
      {analysis?.model.fallback && <p className="location-status" role="status">Basic demo suggestions are not image recognition. Verify every dish yourself.</p>}
      {analysis && <div className="detected-food-list">
        {analysis.observations.filter((item) => item.detected).map((item) => (
          <div className="detected-food-item" key={item.menu_item}>
            <span>✓</span><strong>{item.menu_item}</strong><small>{item.tray_count_min}–{item.tray_count_max} trays</small>
          </div>
        ))}
      </div>}
      <label className="leftover-note" htmlFor="confirmed-food-description">Food description (optional)<textarea id="confirmed-food-description" rows={3} value={voiceNote} onChange={(event) => setVoiceNote(event.target.value)} placeholder="Describe the leftover food or preparation details" /></label>
      <fieldset className="voice-menu-dishes">
        <legend>Confirm which saved-menu dishes are left</legend>
        {selectedEvent.menu_items.map((item) => (
          <label key={item.id}>
            <input checked={selected.includes(item.name)} onChange={(event) => setSelected((current) => event.target.checked
              ? [...new Set([...current, item.name])]
              : current.filter((dish) => dish !== item.name))} type="checkbox" />
            {item.name}{suggestedMenuDishes.includes(item.name) && <small> · Suggested by photo or description — confirm this exact dish</small>}
          </label>
        ))}
      </fieldset>
      {unlistedFoodSuggestions.length > 0 && <fieldset className="voice-menu-dishes">
        <legend>Additional food not on the saved menu — confirm if present</legend>
        {unlistedFoodSuggestions.map((item) => (
          <label key={item}>
            <input checked={selectedNewFoods.includes(item)} onChange={(event) => setSelectedNewFoods((current) => event.target.checked
              ? [...new Set([...current, item])]
              : current.filter((dish) => dish !== item))} type="checkbox" />
            {item} <small> · New item — requires your confirmation</small>
          </label>
        ))}
      </fieldset>}
      <label className="surplus-weight-field">Approximate weight (kg)<input inputMode="decimal" min="0.1" step="0.1" type="number" value={surplusWeightKg} onChange={(event) => setSurplusWeightKg(event.target.value)} /></label>
      {!looksRight ? (
        <>
          <button className="simple-primary" disabled={!selected.length && !selectedNewFoods.length} onClick={() => setLooksRight(true)} type="button">Food details look right</button>
          {analysis && <button className="simple-secondary" onClick={() => { setAnalysis(null); setStep('photos') }} type="button">Retake photo</button>}
        </>
      ) : (
        <>
          <p className="safety-confirm-copy">The pickup-time estimate alone is not enough to offer food to people. Confirm both statements only if you know they are true: the food is untouched, and its handling history is known. If either is unknown, UAE Food Bank and charity offers are blocked and the plan uses the safe-disposal fallback, even when time remains.</p>
          <div className="voice-safety-checks" aria-label="Food safety confirmations">
            <label><input checked={voiceUntouched} onChange={(event) => setVoiceUntouched(event.target.checked)} type="checkbox" />Food is untouched and has not been served</label>
            <label><input checked={voiceHandlingKnown} onChange={(event) => setVoiceHandlingKnown(event.target.checked)} type="checkbox" />Food handling history is known</label>
          </div>
          <SafetyEstimateFields
            idPrefix="event-food"
            cookedAt={foodCookedAt}
            cookedAtLocked={Boolean(selectedEvent.cooked_at)}
            venueSetting={venueSetting}
            foodCategory={foodCategory}
            estimateError={estimateError}
            confirmed={pickupPlanConfirmed}
            onCookedAtChange={(value) => { setFoodCookedAt(value); setPickupPlanConfirmed(false) }}
            onVenueSettingChange={(value) => { setVenueSetting(value); setPickupPlanConfirmed(false) }}
            onFoodCategoryChange={(value) => { setFoodCategory(value); setPickupPlanConfirmed(false) }}
            onConfirmedChange={setPickupPlanConfirmed}
          />
          <button className="simple-primary confirm-home-button" disabled={pending || !foodSafetyEstimate || !pickupPlanConfirmed || (!selected.length && !selectedNewFoods.length)} onClick={() => void submit()} type="button">
            {pending ? 'Starting rescue…' : 'Confirm and find a home'}
          </button>
        </>
      )}
      {formError && <p className="simple-error" role="alert">{formError}</p>}
    </section>
  ) : null

  const quickRescueView = (
    <section className="quick-rescue-form">
      <div className="simple-intake-title"><p className="simple-eyebrow">NO MENU REQUIRED</p><h1>Quick food plan</h1></div>
      <div className="quick-rescue-fields">
        <label>Event and venue<input required value={quickDetails.eventName} onChange={(e) => setQuickDetails({ ...quickDetails, eventName: e.target.value })} /></label>
        <label>PIC contact<input required value={quickDetails.contact} onChange={(e) => setQuickDetails({ ...quickDetails, contact: e.target.value })} /></label>
        <label>Pickup address<input required value={quickDetails.pickupLocation} onChange={(e) => setQuickDetails({ ...quickDetails, pickupLocation: e.target.value })} /></label>
        <button aria-label="Capture required pickup coordinates" className="simple-secondary" onClick={captureLocation} type="button"><MapPin size={16} />{pickupCoordinates ? 'Refresh device location' : 'Use device location'}</button>
        {locationStatus && <p className="location-status" role={/denied|turned off|could not|unavailable|timed out|does not provide/i.test(locationStatus) ? 'alert' : 'status'}>{locationStatus}</p>}
        {pickupCoordinates && <p className="location-status" role="status">Coordinates captured · {pickupCoordinates.latitude.toFixed(5)}, {pickupCoordinates.longitude.toFixed(5)}</p>}
        <input ref={quickPhotoInput} accept="image/*" className="visually-hidden" multiple onChange={(e) => {
          void chooseQuickPhotos(e)
        }} type="file" />
        <button className="simple-secondary" disabled={busy} onClick={() => quickPhotoInput.current?.click()} type="button"><Camera size={16} />{busy ? 'Analyzing…' : 'Suggest food details from photo'}</button>
        {quickPhotoStatus && <p className="location-status" role="status">{quickPhotoStatus}</p>}
        <label className="quick-food-description">Food details<textarea rows={2} value={quickDetails.foodDescription} onChange={(e) => setQuickDetails({ ...quickDetails, foodDescription: e.target.value })} /></label>
        <button className="simple-secondary" disabled={busy} onClick={() => listening
          ? recognition.current?.stop()
          : startVoiceNote((value) => setQuickDetails((current) => ({
            ...current,
            foodDescription: `${current.foodDescription} ${value}`.trim(),
          })))} type="button"><Mic size={16} />{listening ? 'Stop listening' : 'Speak food details'}</button>
        <p className="location-status">Voice uses your browser speech service and needs HTTPS; typing remains available. Food photos go to the configured AI provider for editable drafts, not safety decisions.</p>
        <label>Approximate weight (kg)<input inputMode="decimal" min="0.1" step="0.1" type="number" value={surplusWeightKg} onChange={(e) => setSurplusWeightKg(e.target.value)} /></label>
      </div>
      <div className="quick-safety-checks">
        <label><input checked={quickDetails.untouched} onChange={(e) => setQuickDetails({ ...quickDetails, untouched: e.target.checked })} type="checkbox" />Untouched and never served</label>
        <label><input checked={quickDetails.handlingKnown} onChange={(e) => setQuickDetails({ ...quickDetails, handlingKnown: e.target.checked })} type="checkbox" />Handling and temperature history known</label>
      </div>
      <SafetyEstimateFields
        idPrefix="quick-food"
        cookedAt={quickDetails.cookedAt}
        venueSetting={quickDetails.venueSetting}
        foodCategory={quickDetails.foodCategory}
        estimateError={estimateError}
        confirmed={quickDetails.pickupPlanConfirmed}
        onCookedAtChange={(value) => setQuickDetails({ ...quickDetails, cookedAt: value, pickupPlanConfirmed: false })}
        onVenueSettingChange={(value) => setQuickDetails({ ...quickDetails, venueSetting: value, pickupPlanConfirmed: false })}
        onFoodCategoryChange={(value) => setQuickDetails({ ...quickDetails, foodCategory: value, pickupPlanConfirmed: false })}
        onConfirmedChange={(value) => setQuickDetails({ ...quickDetails, pickupPlanConfirmed: value })}
      />
      <button className="simple-primary" disabled={pending || busy || !foodSafetyEstimate || !quickDetails.pickupPlanConfirmed} onClick={() => void submitQuickRescue()} type="button"><Route size={17} />Start food plan</button>
      {formError && <p className="simple-error" role="alert">{formError}</p>}
    </section>
  )

  return (
    <main className="simple-main start-view">
      <div className="frontline-tools">
        {selectedEvent && !managerMode && <span className="event-context">Menu loaded · {selectedEvent.name}</span>}
        <a className="simple-text-button admin-mode-button" href="/">{quickMode ? '← Events' : <><Settings size={16} />Event setup</>}</a>
      </div>
      {quickMode ? quickRescueView : managerMode ? managerView : step === 'check' ? verifyView : quickView}
    </main>
  )
}

function getEarlierAttempts(job: DemoJob) {
  return Object.values(job.rungs).flatMap((rung) =>
    rung.attempts.filter((a) => a.state === 'declined').map((a) => `${a.recipient} said no${a.reason ? ` (${a.reason})` : ''}`),
  )
}

function getDonationBlockReason(job: DemoJob, sourceEvent?: JobEvent) {
  const reasonEvent = sourceEvent ?? [...job.events].reverse().find((event) =>
    ['COMPOST_REQUESTED', 'HUMAN_CONSUMPTION_BLOCKED'].includes(event.type)
    && typeof event.payload.reason === 'string',
  )
  const reason = String(reasonEvent?.payload.reason ?? 'Required food safety details were not confirmed.')
  if (
    reason === 'The estimated pickup would take longer than the remaining prototype food-time estimate.'
    && job.remaining_safe_seconds > 0
    && job.remaining_safe_seconds < 60 * 60
  ) {
    const remainingMinutes = Math.ceil(job.remaining_safe_seconds / 60)
    const windowEvent = [...job.events].reverse().find((event) => event.type === 'WINDOW_COMPUTED')
    const pickupEta = typeof windowEvent?.payload.pickup_eta_minutes === 'number'
      ? windowEvent.payload.pickup_eta_minutes
      : 20
    return `Only ${remainingMinutes} minutes remain. The demo pickup estimate is ${pickupEta} minutes, but this prototype requires at least 60 minutes remaining before an off-site donation offer can be sent.`
  }
  return reason
}

function WeatherCloudIcon({ size = 62 }: { size?: number }) {
  const gradientId = useId()
  return (
    <svg aria-hidden="true" className="weather-illustration" height={size} viewBox="0 0 64 64" width={size}>
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#d5e1e8" />
          <stop offset="100%" stopColor="#9fb3c2" />
        </linearGradient>
      </defs>
      <circle cx="38" cy="24" fill="#b4c6d2" r="10" />
      <path d="M19 40h26a9 9 0 0 0 1.4-17.9A12 12 0 0 0 23.3 20a9.5 9.5 0 0 0-4.3 20Z" fill={`url(#${gradientId})`} />
      <g fill="#5893e0">
        <path d="M23 45c-.8 1.8-1.5 3.1-1.5 4a1.5 1.5 0 0 0 3 0c0-.9-.7-2.2-1.5-4Z" />
        <path d="M32 45c-.8 1.8-1.5 3.1-1.5 4a1.5 1.5 0 0 0 3 0c0-.9-.7-2.2-1.5-4Z" />
        <path d="M41 45c-.8 1.8-1.5 3.1-1.5 4a1.5 1.5 0 0 0 3 0c0-.9-.7-2.2-1.5-4Z" />
        <path d="M27.5 51c-.8 1.8-1.5 3.1-1.5 4a1.5 1.5 0 0 0 3 0c0-.9-.7-2.2-1.5-4Z" />
        <path d="M36.5 51c-.8 1.8-1.5 3.1-1.5 4a1.5 1.5 0 0 0 3 0c0-.9-.7-2.2-1.5-4Z" />
      </g>
    </svg>
  )
}

function ProcessLadder({ job }: { job: DemoJob }) {
  const has = (types: string[]) => job.events.some((e) => types.includes(e.type))
  const foodBank = offerOutcome(job, /food bank/i)
  const charity = offerOutcome(job, /charity/i)
  const sealed = job.status === 'SEALED' || has(['AUDIT_SEALED'])
  const noSurplus = job.outcome === 'no_surplus'
  const chefDone = has(['CHEF_CONFIRMED', 'SURPLUS_CONFIRMED']) || noSurplus
  const pickupDone = has(['DELIVERY_CONFIRMED'])
  const compostStarted = job.status === 'COMPOST_REQUESTED' || has(['COMPOST_REQUESTED'])
  const compostDone = has(['COMPOST_CONFIRMED'])
  const humanStarted = has(['ESCALATED', 'HUMAN_TAKEOVER'])
  const humanDone = job.status === 'HUMAN_TAKEOVER' || has(['HUMAN_TAKEOVER'])
  const currentLabel = humanStarted && !humanDone ? 'Person review'
    : compostStarted && !compostDone ? 'Organic waste'
      : ['ACCEPTED', 'PICKED_UP'].includes(job.status) && !pickupDone ? 'Pickup'
        : job.status === 'OFFERING' && job.current_tier === 2 ? 'Charity'
          : job.status === 'OFFERING' ? 'Food Bank'
            : !chefDone ? 'Kitchen'
            : !sealed ? 'Hotel record' : ''

  const stages = [
    { label: 'Event', detail: job.event_name ? `${job.event_name} is the active event` : 'Event menu saved and selected', done: Boolean(job.event_id || job.event_name), declined: false, skipped: false, doneLabel: 'Menu' },
    { label: 'Early notice', detail: job.heads_up_sent ? 'Estimate sent to Food Bank' : 'No early notice was sent for this demo', done: Boolean(job.heads_up_sent), declined: false, skipped: !job.heads_up_sent && (chefDone || noSurplus), doneLabel: 'Done' },
    { label: 'Kitchen', detail: noSurplus ? 'No extra food remained' : chefDone ? `${job.estimated_weight_kg} kg confirmed` : 'End-of-service check pending', done: chefDone, declined: false, skipped: false, doneLabel: noSurplus ? 'None' : `${job.estimated_weight_kg}kg` },
    { label: 'Food Bank', detail: foodBank === 'accepted' ? 'Food Bank accepted' : foodBank === 'declined' ? 'Food Bank declined' : 'First recipient rung', done: foodBank === 'accepted', declined: foodBank === 'declined', skipped: noSurplus, doneLabel: 'Done' },
    { label: 'Charity', detail: charity === 'accepted' ? 'Charity accepted' : charity === 'declined' ? 'Charity declined' : 'Used when Food Bank cannot take it', done: charity === 'accepted', declined: charity === 'declined', skipped: noSurplus || (foodBank === 'accepted' && charity === 'none' && !compostStarted), doneLabel: 'Done' },
    { label: 'Pickup', detail: pickupDone ? 'Handover complete' : 'After a recipient accepts', done: pickupDone, declined: false, skipped: noSurplus || (compostStarted && !pickupDone), doneLabel: 'Done' },
    { label: 'Organic waste', detail: compostDone ? 'Collection confirmed' : compostStarted ? 'Collection booking scheduled' : 'Used when donation is not possible', done: compostDone, declined: false, skipped: (pickupDone || noSurplus) && !compostStarted, doneLabel: 'Done' },
    { label: 'Person review', detail: humanDone ? 'Person review recorded' : humanStarted ? 'A person was alerted to take over' : 'Only needed when the plan requires a person', done: humanDone, declined: false, skipped: (sealed || pickupDone || compostDone) && !humanStarted, doneLabel: 'Done' },
    { label: 'Hotel record', detail: sealed ? 'Record saved and sealed' : 'Saved when this plan completes', done: sealed, declined: false, skipped: false, doneLabel: 'Done' },
  ]

  return (
    <section aria-label="Process timeline" className="process-ladder-panel">
      <h2>Process Timeline</h2>
      <ol className="process-ladder">
        {stages.map((stage, index) => {
          const state = stage.done ? 'done' : stage.declined ? 'declined' : stage.label === currentLabel ? 'current' : stage.skipped ? 'skipped' : 'waiting'
          const status = state === 'done' ? stage.doneLabel : state === 'declined' ? 'No' : state === 'current' ? 'Now' : state === 'skipped' ? 'Skip' : 'Wait'
          return (
            <li className={`process-ladder-step process-${state}`} key={stage.label} title={stage.detail}>
              <span aria-hidden="true" className="process-marker">
                {state === 'done' ? <Check size={10} strokeWidth={2.75} /> : state === 'declined' ? <X size={9} strokeWidth={2.75} /> : state === 'skipped' ? '−' : state === 'current' && stage.label === 'Person review' ? '!' : index + 1}
              </span>
              <span className="process-step-name">
                {stage.label.startsWith('8 ') || stage.label.startsWith('9 ')
                  ? <><span className="step-num-prefix">{stage.label.slice(0, 2)}</span>{stage.label.slice(2)}</>
                  : stage.label}
              </span>
              <span className="process-state-label">{status}</span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function DetailsDrawer({ job, onClose }: { job: DemoJob; onClose: () => void }) {
  const [tab, setTab] = useState<'Timeline' | 'Checks' | 'Record' | 'Allocations'>('Timeline')
  const [record, setRecord] = useState<HotelRecordData | null>(null)
  const hasAllocs = (job.allocations?.length ?? 0) > 0

  useEffect(() => {
    if (tab !== 'Record') return
    let active = true
    void getHotelRecord(job.batch_id).then((d) => active && setRecord(d)).catch(() => {})
    return () => { active = false }
  }, [tab, job.batch_id])

  const timeline = job.events.filter((e, i) => !isDuplicateEvent(e, i, job.events))
  const judgementTimeline = [...timeline].reverse().filter((event) =>
    ['JUDGEMENT_OPTIONS', 'JUDGEMENT_PARTNER_REPLY', 'JUDGEMENT_SURPRISE_UPDATE', 'PLAN_STEP', 'TOOL_CALL', 'POLICY_BLOCK', 'FALLBACK'].includes(event.type),
  )
  return (
    <div className="simple-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside aria-label="Details" aria-modal="true" className="simple-drawer" role="dialog">
        <div className="simple-drawer-heading">
          <h2>Details</h2>
          <button aria-label="Close details" className="simple-close" onClick={onClose} type="button">×</button>
        </div>
        <div aria-label="Details sections" className="simple-tabs" role="tablist">
          {(['Timeline', 'Checks', 'Record', 'Allocations'] as const).map((value) => (
            <button aria-selected={tab === value} id={`details-tab-${value.toLowerCase()}`} key={value} onClick={() => setTab(value)} role="tab" type="button">
              {value}{value === 'Allocations' && hasAllocs ? ` (${job.allocations!.length})` : ''}
            </button>
          ))}
        </div>
        <div aria-labelledby={`details-tab-${tab.toLowerCase()}`} role="tabpanel">
          {tab === 'Timeline' && (
            <section className="details-content">
              {judgementTimeline.length > 0 && (
                <section aria-label="What the agent considered" className="agent-decision-trace">
                  <h3>What the agent considered</h3>
                  {judgementTimeline.map((event) => <AgentDecisionTrace event={event} key={`${event.id}-${event.seq}`} />)}
                </section>
              )}
              <h3>Timeline</h3>
              <ol className="details-timeline">
                {[...timeline].reverse().map((event) => (
                  <li key={`${event.id}-${event.seq}`}>
                    <time dateTime={event.ts}>{new Date(event.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
                    <span>{event.summary}</span>
                    {event.simulated && <small className="simple-simulated">DEMO</small>}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {tab === 'Checks' && (
            <section className="details-content">
              <h3>Checks</h3>
              <ul className="details-checks">
                {[
                  ['Kitchen confirmed untouched status', job.untouched_confirmed],
                  ['A recipient accepted', ['ACCEPTED', 'PICKED_UP', 'SEALED'].includes(job.status) && getOutcome(job) === 'delivered'],
                  ['Pickup recorded', job.events.some((e) => e.type === 'PICKUP_CONFIRMED')],
                  ['Handover confirmed', job.events.some((e) => e.type === 'DELIVERY_CONFIRMED')],
                  ['Record sealed', job.events.some((e) => e.type === 'AUDIT_SEALED')],
                ].map(([label, complete]) => (
                  <li key={String(label)}><span>{complete ? '✓' : '○'}</span><span>{label}</span><strong>{complete ? 'Done' : 'Not yet'}</strong></li>
                ))}
              </ul>
            </section>
          )}
          {tab === 'Allocations' && (
            <section className="details-content">
              <h3>Allocations</h3>
              {hasAllocs ? (
                <ul className="details-checks">
                  {job.allocations!.map((a) => (
                    <li key={a.id}><span>•</span><span>{a.recipient_name || a.recipient_id} · {a.total_qty_kg} kg</span><strong>{a.status}</strong></li>
                  ))}
                </ul>
              ) : <p className="simple-hint">No allocations yet.</p>}
            </section>
          )}
          {tab === 'Record' && (
            <section className="details-content">
              <h3>Record</h3>
              {record ? (
                <>
                  <p>{record.variant.replace('_', ' ')} · Record {record.record_id}</p>
                  <button className="simple-secondary simple-download" onClick={() => void downloadJobFile(
                    job.batch_id,
                    `/api/jobs/${encodeURIComponent(job.batch_id)}/record.pdf?variant=auto`,
                    `record-${job.batch_id}.pdf`,
                  ).catch((cause: unknown) => window.alert(cause instanceof Error ? cause.message : 'Could not download the record.'))} type="button">Download record</button>
                </>
              ) : <p>Loading hotel record…</p>}
            </section>
          )}
        </div>
      </aside>
    </div>
  )
}

function AgentDecisionTrace({ event }: { event: JobEvent }) {
  const options = Array.isArray(event.payload.options_considered)
    ? event.payload.options_considered.filter((option): option is Record<string, unknown> =>
      typeof option === 'object' && option !== null && !Array.isArray(option),
    )
    : []
  const display = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  const chosen = display(event.payload.chosen_option ?? event.payload.chosen_action)
  const history = display(event.payload.used_history)
  const name = display(event.payload.name)
  const fallback = event.payload.fallback === true

  return <article className="agent-decision-entry">
    <div className="agent-decision-heading">
      <strong>{event.type === 'TOOL_CALL' ? name || 'Tool call' : event.type.replaceAll('_', ' ').toLowerCase()}</strong>
      <time dateTime={event.ts}>{new Date(event.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
    </div>
    {chosen && <p><strong>Chosen:</strong> {chosen}</p>}
    {typeof event.payload.rationale === 'string' && <p>{event.payload.rationale}</p>}
    {options.length > 0 && (
      <ul className="agent-decision-options">
        {options.map((option, index) => {
          const optionName = display(option.recipient ?? option.action ?? option.id) || `Option ${index + 1}`
          const optionId = display(option.id ?? option.action)
          const quantity = display(option.quantity_kg)
          const eta = display(option.eta_minutes)
          const risks = Array.isArray(option.risk_notes) ? option.risk_notes.filter((risk): risk is string => typeof risk === 'string') : []
          const isChosen = Boolean(chosen && (chosen === optionId || chosen === optionName))
          return <li className={isChosen ? 'agent-option-chosen' : ''} key={`${optionId}-${optionName}-${index}`}>
            <strong>{optionName}</strong>
            {quantity && <span>{quantity} kg</span>}
            {eta && <span>ETA {eta} min</span>}
            {typeof option.fits_window === 'boolean' && <span>{option.fits_window ? 'Fits window' : 'Outside window'}</span>}
            {typeof option.legal === 'boolean' && <span>{option.legal ? 'Allowed' : 'Blocked'}</span>}
            {risks.map((risk) => <small key={risk}>{risk}</small>)}
          </li>
        })}
      </ul>
    )}
    {history && <p className="agent-decision-history"><strong>Used history:</strong> {history}</p>}
    {(event.payload.provider || event.payload.model || event.payload.latency_ms != null) && (
      <small className="agent-decision-meta">
        {display(event.payload.provider) || 'provider unavailable'} · {display(event.payload.model) || 'model unavailable'}
        {event.payload.latency_ms != null && ` · ${display(event.payload.latency_ms)} ms`}
        {event.payload.prompt_tokens != null && ` · ${display(event.payload.prompt_tokens)} prompt tokens`}
        {event.payload.output_tokens != null && ` · ${display(event.payload.output_tokens)} output tokens`}
        {event.payload.cached === true ? ' · cached' : ''}
        {fallback ? ' · fixed-rule backup' : ''}
      </small>
    )}
  </article>
}

function DemoControls({ job, onClose, adminMessage }: { job: DemoJob; onClose: () => void; adminMessage: string }) {
  const { command, pending } = useJobSync()
  const [showQr, setShowQr] = useState(true)
  const [recoveryError, setRecoveryError] = useState('')
  const hasChefConfirmation = job.events.some((event) => event.type === 'CHEF_CONFIRMED' && event.actor === 'chef')
  const [autoRecovering, setAutoRecovering] = useState(() =>
    hasChefConfirmation && portalCapabilitiesMissing(readPortalCapabilities(job.batch_id)),
  )
  const recoveryAttempted = useRef(false)
  const resetJob = async () => {
    setRecoveryError('')
    try {
      await command('JOB_RESET', 'organiser')
      onClose()
    } catch (cause) {
      setRecoveryError(cause instanceof Error ? cause.message : 'Could not reset the demo job.')
    }
  }
  const restorePortalLinks = useCallback(async () => {
    setRecoveryError('')
    try {
      await command('CHEF_CONFIRMED', 'chef', {
        dishes: job.dishes,
        untouched_confirmed: job.untouched_confirmed,
        handling_history_confirmed: job.handling_history_confirmed === true,
        estimated_weight_kg: job.estimated_weight_kg,
      })
    } catch (cause) {
      setRecoveryError(cause instanceof Error ? cause.message : 'Could not restore the portal links.')
    }
  }, [command, job.dishes, job.untouched_confirmed, job.handling_history_confirmed, job.estimated_weight_kg])
  useEffect(() => {
    if (!autoRecovering || recoveryAttempted.current) return
    recoveryAttempted.current = true
    void restorePortalLinks().finally(() => setAutoRecovering(false))
  }, [autoRecovering, restorePortalLinks])

  return (
    <div className="simple-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside aria-label="Demo controls" aria-modal="true" className="simple-drawer compact-drawer" role="dialog">
        <div className="simple-drawer-heading">
          <h2>Demo controls</h2>
          <button aria-label="Close demo controls" className="simple-close" onClick={onClose} type="button">×</button>
        </div>
        {adminMessage && <p className="simple-error" role="status">{adminMessage}</p>}
        <button
          className="simple-primary"
          disabled={pending}
          onClick={() => void resetJob()}
          title="Starts a new food plan for this browser session. Other food plans stay active."
          type="button"
        >
          Reset shared demo
        </button>
        <section className="simple-control-section simple-other-screens">
          <h3>Other screens · Share links &amp; QR</h3>
          <PortalLinks
            batchId={job.batch_id}
            canRecover={hasChefConfirmation}
            onRecover={() => void restorePortalLinks()}
            recoveryError={recoveryError}
            recovering={pending || autoRecovering}
            showQr={showQr}
          />
          <label className="simple-qr-toggle"><input checked={showQr} onChange={(e) => setShowQr(e.target.checked)} type="checkbox" />Show QR codes</label>
        </section>
        <section className="simple-control-section">
          <h3>Speed</h3>
          <div className="simple-speed-controls">
            {[1, 60].map((speed) => (
              <button aria-pressed={job.clock_speed === speed} className="simple-story" disabled={pending} key={speed} onClick={() => void command('DEMO_CLOCK_CHANGED', 'organiser', { speed })} type="button">{speed === 1 ? 'Real time' : '60x sped up'}</button>
            ))}
          </div>
        </section>
        {recoveryError && <p className="simple-error" role="alert">{recoveryError}</p>}
      </aside>
    </div>
  )
}

function WorkingView({ job, onAgentError }: { job: DemoJob; onAgentError: (message: string) => void }) {
  const { command, pending } = useJobSync()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [closedWindowAcknowledged, setClosedWindowAcknowledged] = useState(false)
  const [escalationDismissed, setEscalationDismissed] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [compostCredentials, setCompostCredentials] = useState<{ batchId: string; code?: string; error?: string } | null>(null)
  const [recipientCredentials, setRecipientCredentials] = useState<{ batchId: string; code?: string; error?: string } | null>(null)
  const [recipientCredentialRetry, setRecipientCredentialRetry] = useState(0)

  const compostRequested = job.status === 'COMPOST_REQUESTED'
  const handoverReady = ['ACCEPTED', 'PICKED_UP'].includes(job.status)
  const selectedRecipient = String(job.selected_recipient ?? '').toLocaleLowerCase()
  const TicketServiceIcon = compostRequested
    ? Recycle
    : handoverReady
      ? selectedRecipient.includes('charity') || job.current_tier === 2
        ? HeartHandshake
        : Landmark
      : Ticket
  const safetyWindowEvent = [...job.events].reverse().find((event) => event.type === 'WINDOW_COMPUTED')
  const safetyWindowReference = safetyWindowEvent?.payload.event_start_time ?? safetyWindowEvent?.payload.reference_time
  const safetyWindowReferenceDate = typeof safetyWindowReference === 'string'
    ? new Date(safetyWindowReference)
    : null
  const safetyWindowClosedAtIntake = compostRequested
    && Boolean(job.event_id)
    && Number(safetyWindowEvent?.payload.remaining_seconds) === 0
    && Boolean(safetyWindowReferenceDate && Number.isFinite(safetyWindowReferenceDate.getTime()))
  const safetyWindowReferenceLabel = safetyWindowClosedAtIntake
    ? safetyWindowReferenceDate?.toLocaleString()
    : ''
  const compostRequestCount = job.events.filter((event) => event.type === 'COMPOST_REQUESTED').length
  const pickupAcceptCount = job.events.filter((event) => event.type === 'OFFER_ACCEPTED' || event.type === 'OFFER_PARTIALLY_ACCEPTED').length

  useEffect(() => {
    if (!compostRequested) return
    let active = true
    getCompostVerificationCode(job.batch_id)
      .then((r) => active && setCompostCredentials({ batchId: job.batch_id, code: r.verification_code }))
      .catch((c: unknown) => active && setCompostCredentials({ batchId: job.batch_id, error: c instanceof Error ? c.message : 'Unavailable' }))
    return () => { active = false }
  }, [compostRequested, job.batch_id, compostRequestCount, job.compost_scheduled_at])

  useEffect(() => {
    if (!handoverReady) return
    let active = true
    getRecipientHandoverDetails(job.batch_id)
      .then((r) => active && setRecipientCredentials({ batchId: job.batch_id, code: r.pickup_code }))
      .catch((c: unknown) => active && setRecipientCredentials({ batchId: job.batch_id, error: c instanceof Error ? c.message : 'Unavailable' }))
    return () => { active = false }
  }, [handoverReady, job.batch_id, pickupAcceptCount, recipientCredentialRetry])

  const compostCredential = compostRequested && compostCredentials?.batchId === job.batch_id ? compostCredentials : null
  const recipientCredential = handoverReady && recipientCredentials?.batchId === job.batch_id ? recipientCredentials : null
  const remaining = useLiveRemainingSeconds(job)
  const hero = rescueHero(job)
  const latest = [...job.events].reverse().find((e) => e.type !== 'SCENARIO_SELECTED')
  const earlier = getEarlierAttempts(job)
  const escalation = job.events.some((e) => e.type === 'ESCALATED')
  const isTakingOver = job.status === 'HUMAN_TAKEOVER'

  const agentEvents = job.events.filter((e) =>
    ['TOOL_CALL', 'PLAN_STEP', 'POLICY_BLOCK', 'FALLBACK', 'JUDGEMENT_OPTIONS', 'JUDGEMENT_PARTNER_REPLY', 'JUDGEMENT_SURPRISE_UPDATE'].includes(e.type),
  )
  const weatherEvent = [...agentEvents].reverse().find((e) => e.type === 'TOOL_CALL' && e.payload.name === 'get_weather')
  const weatherOutput = weatherEvent?.payload.outputs as Record<string, unknown> | undefined
  const externalTracking = job.external_tracking ?? []
  const history = job.events.filter((e) =>
    ['OFFER_SENT', 'OFFER_ACCEPTED', 'OFFER_PARTIALLY_ACCEPTED', 'OFFER_DECLINED', 'REPLAN', 'COLLECTION_DISPATCHED', 'PICKUP_CONFIRMED', 'DELIVERY_CONFIRMED', 'RESCUE_PLAN_CANCELLED', 'COMPOST_REQUESTED', 'COMPOST_CONFIRMED', 'ESCALATED', 'HUMAN_TAKEOVER', 'HUMAN_CONSUMPTION_BLOCKED', 'WINDOW_EXPIRED', 'WINDOW_EXPIRED_DECISION', 'RESCUE_CLOSED', 'JUDGEMENT_SURPRISE_UPDATE', 'SAFETY_DETAILS_NOT_PROVIDED'].includes(e.type),
  ).slice(-8).reverse()

  const timer = timerPaint(remaining)
  const pickupLocation = externalTracking[0]?.pickup_location || job.pickup_location || job.venue_name
  const destinationLocation = externalTracking[0]?.destination_location || externalTracking[0]?.name || 'Collection partner'
  const pickupLocationLabel = pickupLocation.replace(/\s*\(simulated\)/gi, '')
  const destinationLocationLabel = destinationLocation.replace(/\s*\(simulated\)/gi, '')

  const weatherReading = typeof weatherOutput?.temperature_c === 'number'
    ? `${String(weatherOutput.conditions ?? 'Checked')}, ${weatherOutput.temperature_c}°C${typeof weatherOutput.wind_speed_kmh === 'number' ? ` · wind ${weatherOutput.wind_speed_kmh} km/h` : ''}`
    : ''
  const weatherDetail = weatherOutput?.available === false
    ? String(weatherOutput.message ?? 'Live conditions unavailable.')
    : weatherReading || 'No coordinates provided'
  const weatherCaption = !job.pickup_location_coordinates
    ? 'No coordinates provided'
    : weatherOutput?.available === false
      ? String(weatherOutput.message ?? 'Live conditions unavailable.')
      : weatherReading || 'Checking live weather…'

  const hasEvent = (...types: string[]) => job.events.some((event) => types.includes(event.type))
  const intakeComplete = hasEvent('CHEF_CONFIRMED')
  const safetyChecked = hasEvent('WINDOW_COMPUTED')
  const partnerAccepted = hasEvent('OFFER_ACCEPTED', 'OFFER_PARTIALLY_ACCEPTED')
  const offerSent = hasEvent('OFFER_SENT')
  const pickupStarted = hasEvent('COLLECTION_DISPATCHED', 'PICKUP_CONFIRMED')
  const delivered = hasEvent('DELIVERY_CONFIRMED')
  const compostPath = hasEvent('COMPOST_REQUESTED', 'COMPOST_CONFIRMED')
  const donationWasNotOffered = !offerSent && (compostRequested || isTakingOver)
  const donationBlockReason = donationWasNotOffered ? getDonationBlockReason(job) : ''
  const compostConfirmed = hasEvent('COMPOST_CONFIRMED')
  const humanEscalated = job.status === 'HUMAN_TAKEOVER' || hasEvent('HUMAN_TAKEOVER')
  const rescueFinished = job.status === 'SEALED'
  const expiredDecisionPending = job.status === 'WINDOW_EXPIRED'
    && !job.events.some((event) => event.type === 'WINDOW_EXPIRED_DECISION')
  const finalStepLabel = job.status === 'WINDOW_EXPIRED' ? 'Decision'
    : job.status === 'HUMAN_TAKEOVER' ? 'Human review'
      : compostPath ? 'Organic waste'
        : delivered ? 'Record'
          : job.status === 'PICKED_UP' ? 'Delivery' : 'Handover'
  const agentStatusSteps = [
    { label: 'Food details', icon: ClipboardCheck, done: intakeComplete, current: job.status === 'DRAFT', detail: intakeComplete ? 'Food details were confirmed.' : 'Confirm the extra-food details.' },
    { label: 'Safe time', icon: ShieldAlert, done: safetyChecked, current: intakeComplete && !safetyChecked, detail: safetyChecked ? 'The safe collection time was calculated.' : 'Calculate the safe pickup time.' },
    {
      label: 'Recipient',
      icon: Users,
      done: partnerAccepted,
      current: intakeComplete && safetyChecked && !partnerAccepted && !compostPath && !['WINDOW_EXPIRED', 'HUMAN_TAKEOVER', 'SEALED'].includes(job.status),
      skipped: compostPath || ['WINDOW_EXPIRED', 'HUMAN_TAKEOVER', 'SEALED'].includes(job.status),
      detail: partnerAccepted ? 'A recipient accepted the offer.' : compostPath ? 'Donation for people stopped; organic-waste collection is the active option.' : offerSent ? 'Waiting for the current food bank or charity to respond.' : 'Find an eligible food bank or charity.',
    },
    {
      label: 'Pickup',
      icon: Truck,
      done: pickupStarted,
      current: job.status === 'ACCEPTED' && partnerAccepted,
      skipped: compostPath || ['WINDOW_EXPIRED', 'HUMAN_TAKEOVER', 'SEALED'].includes(job.status),
      detail: pickupStarted ? 'Pickup or collection is underway.' : job.status === 'ACCEPTED' ? 'Arrange collection with the recipient.' : 'Pickup follows an accepted offer.',
    },
    {
      label: finalStepLabel,
      icon: compostPath ? Recycle : delivered ? ClipboardCheck : humanEscalated ? ShieldAlert : Route,
      done: rescueFinished || delivered || compostConfirmed,
      current: ['PICKED_UP', 'COMPOST_REQUESTED', 'WINDOW_EXPIRED', 'HUMAN_TAKEOVER'].includes(job.status),
      skipped: rescueFinished && !delivered && !compostConfirmed,
      detail: delivered ? 'Delivery is confirmed.' : compostRequested ? 'Organic-waste collection is requested.' : expiredDecisionPending ? 'Choose collection or close this food plan.' : humanEscalated ? 'A person is handling this food plan.' : 'Complete the handover and save the outcome.',
    },
  ]

  const activityLabel = (event: JobEvent) => {
    const msg = String(event.payload.message ?? event.payload.reason ?? event.summary).toLowerCase()
    if (msg.includes('expir')) return 'Expired'
    if (event.type === 'HUMAN_CONSUMPTION_BLOCKED') return 'Pickup blocked'
    if (event.type === 'COMPOST_REQUESTED') return 'Organic waste'
    if (event.type === 'OFFER_SENT') return 'Offer sent'
    if (event.type === 'OFFER_ACCEPTED' || event.type === 'OFFER_PARTIALLY_ACCEPTED') return 'Accepted'
    if (event.type === 'OFFER_DECLINED') return 'Declined'
    if (event.type === 'COLLECTION_DISPATCHED' || event.type === 'PICKUP_CONFIRMED') return 'Pickup'
    if (event.type === 'DELIVERY_CONFIRMED') return 'Delivered'
    if (event.type === 'RESCUE_PLAN_CANCELLED') return 'Cancelled'
    if (event.type === 'WINDOW_EXPIRED' || event.type === 'WINDOW_EXPIRED_DECISION') return 'Expired'
    if (event.type === 'RESCUE_CLOSED') return 'Closed'
    if (event.type === 'COMPOST_REQUESTED' || event.type === 'COMPOST_CONFIRMED') return 'Organic waste'
    if (event.type === 'ESCALATED' || event.type === 'HUMAN_TAKEOVER') return 'Human'
    if (event.type === 'SAFETY_DETAILS_NOT_PROVIDED') return 'Safety details'
    if (event.type === 'JUDGEMENT_SURPRISE_UPDATE') {
      if (event.payload.update_type === 'rescue_question') return 'Agent answer'
      if (event.payload.update_type === 'out_of_scope') return 'Agent reply'
      if (event.payload.update_type === 'offer_withdrawal') return 'Offer withdrawn'
      const action = String(event.payload.chosen_action ?? 'update').replaceAll('_', ' ')
      return event.payload.action_applied ? `Agent ${action}` : 'Agent update'
    }
    return 'Replanned'
  }

  const partnerLabel = (service: string, name: string) =>
    service === 'compost' ? 'Compost Partner'
      : service === 'charity' ? 'Charity'
        : service === 'logistics' ? 'Logistics Partner'
          : service === 'food-bank' ? 'UAE Food Bank'
            : name.replace(/\s*\(simulated\)/gi, '')

  const decideExpiredWindow = async (acceptCompost: boolean) => {
    setDialogError('')
    try {
      await command('WINDOW_EXPIRED_DECISION', 'organiser', { accept_compost: acceptCompost })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not save the expired-window decision.'
      setDialogError(message)
      onAgentError(message)
    }
  }

  const takeOverRescue = async () => {
    setDialogError('')
    try {
      await command('HUMAN_TAKEOVER', 'organiser', { reason: 'Escalation threshold' })
      setEscalationDismissed(true)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not take over this rescue.'
      setDialogError(message)
      onAgentError(message)
    }
  }

  const showExpiredWindowDialog = expiredDecisionPending
    || (safetyWindowClosedAtIntake && !closedWindowAcknowledged)
  const showEscalationDialog = !showExpiredWindowDialog
    && escalation
    && !escalationDismissed
    && !['SEALED', 'COMPOST_REQUESTED', 'HUMAN_TAKEOVER'].includes(job.status)

  return (
    <main className="simple-main working-view">
      {/* Row 1: Hero Banner */}
      <section className="working-hero">
        <div
          className={`countdown-ring timer-${timer.level}${remaining <= 900 ? ' urgent' : ''}`}
          data-timer={timer.level}
          style={{ ['--timer-color' as string]: timer.color, background: `conic-gradient(${timer.color} 0 ${timer.arc}%, #efe8dc ${timer.arc}% 100%)` }}
        >
          <strong className="simple-countdown" aria-label={`${formatClock(remaining)} time left`}>{formatClock(remaining)}</strong>
        </div>
        <div className="working-hero-copy">
          <span className="hero-weight"><ShoppingBag size={14} aria-hidden="true" />{job.estimated_weight_kg} kg</span>
          <h1 aria-label={hero.title}>
            <span className="desktop-hero-title">{hero.title}</span>
            <span className="mobile-hero-title">{hero.mobile}</span>
          </h1>
          <p className="countdown-caption">
            <span className="desktop-hero-title">{hero.caption}</span>
            <span className="mobile-hero-title">{hero.mobileCaption}</span>
          </p>
          {donationBlockReason && (
            <p className="safety-fallback-reason" role="status">
              UAE Food Bank and charity were not contacted: {donationBlockReason}
            </p>
          )}
        </div>
      </section>

      {/* Row 2 Left: Process Timeline */}
      <ProcessLadder job={job} />

      {/* Row 2 Center: Logistics & Route */}
      <section className="external-tracking-panel" aria-label="Accepted service locations">
        <div className="external-tracking-heading"><strong>Logistics &amp; Route</strong></div>
        <div className="route-preview" aria-label="Pickup and destination map links">
          <svg aria-hidden="true" viewBox="0 0 360 92" preserveAspectRatio="xMidYMid slice">
            <rect width="360" height="92" fill="#e6eff2" />
            <path className="map-water" d="M-10 45 C40 30 80 65 135 55 C195 45 245 15 370 25 L370 0 L-10 0 Z" />
            <path d="M-10 18 42 39 82 20 128 42 173 17 216 39 263 18 375 49M-8 76 46 58 86 83 134 58 174 78 220 54 266 79 370 58M100-8 118 26 109 52 132 102M244-8 226 27 241 51 228 100" />
            <path className="route-path" d="M76 58 C132 20 206 72 280 28" />
          </svg>
          <a aria-label={`Open pickup map for ${pickupLocationLabel}`} href={`https://maps.google.com/?q=${encodeURIComponent(pickupLocation)}`} rel="noreferrer" target="_blank" title={pickupLocationLabel}><MapPin size={14} /></a>
          <a aria-label={`Open destination map for ${destinationLocationLabel}`} className="route-destination" href={`https://maps.google.com/?q=${encodeURIComponent(destinationLocation)}`} rel="noreferrer" target="_blank" title={destinationLocationLabel}><MapPin size={14} /></a>
        </div>

        <ol className="partner-status-list" aria-label="Food bank and service status">
          {externalTracking.length ? [...externalTracking].reverse().map((item) => {
            const Icon = item.service === 'compost' ? Recycle : item.service === 'logistics' ? Truck : item.service === 'charity' ? HeartHandshake : Landmark
            const scheduled = item.scheduled_at ? new Date(item.scheduled_at) : null
            const partnerStatus = item.status === 'scheduled' && scheduled
              ? scheduled.toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
              : item.status
            const rejected = ['cancelled', 'declined', 'failed'].includes(item.status)
            const label = partnerLabel(item.service, item.name)
            const pickupUrl = `https://maps.google.com/?q=${encodeURIComponent(item.pickup_location)}`
            const destinationUrl = `https://maps.google.com/?q=${encodeURIComponent(item.destination_location)}`
            return (
              <li className={`partner-status partner-${item.status}`} key={item.service}>
                <div className="partner-request">
                  <div className={`partner-request-heading${rejected ? ' partner-request-heading-rejected' : ''}`}>
                    {!rejected && <span className="partner-active-icon"><Icon size={14} aria-hidden="true" /></span>}
                    <span className="partner-name">{label}</span>
                    <span className={`partner-state${rejected ? ' partner-state-cancelled' : ''}`}>
                      {!rejected && <CalendarClock size={10} aria-hidden="true" />}
                      {rejected ? item.status : partnerStatus}
                    </span>
                  </div>
                  <div className="partner-detail">
                    <a href={pickupUrl} rel="noreferrer" target="_blank"><MapPin size={11} aria-hidden="true" />Pickup: {item.pickup_location}</a>
                    <a href={destinationUrl} rel="noreferrer" target="_blank"><MapPin size={11} aria-hidden="true" />Destination: {item.destination_location}</a>
                    {item.eta_min != null && <span>Estimated travel time: {item.eta_min} min</span>}
                    {item.estimated_pickup_at && <span>Requested pickup: {new Date(item.estimated_pickup_at).toLocaleString()}</span>}
                    {item.scheduled_at && <span>Scheduled: {new Date(item.scheduled_at).toLocaleString()}</span>}
                  </div>
                </div>
              </li>
            )
          }) : <li className="tracking-empty">No partner request yet.</li>}
        </ol>
        <section className="activity-log-wrapper" aria-label="Recent rescue activity">
          <strong>Recent activity</strong>
          <ol aria-label="Food plan history" className="rescue-plan-history">
            {history.map((event) => {
              const hasDonationBlockReason = ['COMPOST_REQUESTED', 'HUMAN_CONSUMPTION_BLOCKED'].includes(event.type)
              const eventReason = hasDonationBlockReason
                ? getDonationBlockReason(job, event)
                : String(event.payload.message ?? event.payload.reason ?? event.summary)
              return <li key={`${event.id}-${event.seq}`} title={eventReason}>
                <span aria-hidden="true" className={`activity-marker marker-${activityLabel(event).toLowerCase()}`}>
                  {activityLabel(event) === 'Expired' ? '!' : activityLabel(event) === 'Cancelled' || activityLabel(event) === 'Declined' ? <X size={8} /> : '•'}
                </span>
                  <div className="activity-entry-content">
                    <div className="activity-entry-heading">
                      <time dateTime={event.ts}>{new Date(event.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
                      <span>{activityLabel(event)}</span>
                    </div>
                    {event.type === 'JUDGEMENT_SURPRISE_UPDATE' && (
                      <p>{String(event.payload.reply ?? event.summary)}</p>
                    )}
                    {['WINDOW_EXPIRED', 'WINDOW_EXPIRED_DECISION', 'RESCUE_CLOSED'].includes(event.type) && (
                      <p>{String(event.payload.reason ?? event.summary)}</p>
                    )}
                    {hasDonationBlockReason && (
                      <p>{eventReason}</p>
                    )}
                    {event.type === 'SAFETY_DETAILS_NOT_PROVIDED' && (
                      <p>{String(event.payload.message ?? event.summary)}</p>
                    )}
                  </div>
                </li>
            })}
          </ol>
        </section>
        <ol className="mobile-activity-grid" aria-hidden="true">
          {[0, 1, 2].map((row) => (
            <li className="mobile-activity-row" key={row}>
              <span className={`mobile-activity-node${row === 0 ? ' is-clock' : ''}`}>
                {row === 0 ? '◷' : '•'}
              </span>
              <span className="mobile-activity-dots">
                {[0, 1, 2, 3].slice(0, row === 1 ? 2 : 4).map((col) => {
                  const event = history[row * 3 + col]
                  const tone = !event ? 'f' : activityLabel(event) === 'Expired' || activityLabel(event) === 'Cancelled' || activityLabel(event) === 'Declined' ? 'd' : activityLabel(event) === 'Accepted' || activityLabel(event) === 'Delivered' ? 'm' : 'f'
                  return <i className={`dot-${tone}`} key={col} />
                })}
              </span>
            </li>
          ))}
        </ol>
      </section>

      {/* Row 2 Right: Collection Ticket + Weather */}
      <div className="ticket-weather-stack">
        <section className="collection-ticket-card" aria-label="Collection ticket">
          <h2>Collection Ticket</h2>
          <div className={`simple-current-status collection-ticket${compostRequested ? ' compost-ticket' : ''}`} aria-live="polite">
            <div className="ticket-content">
              <span className="ticket-eyebrow">
                {compostRequested
                  ? <><span className="desktop-ticket-label">Compost scheduled</span><span className="mobile-ticket-label">Compost Code:</span></>
                  : handoverReady
                    ? <><span className="desktop-ticket-label">Pickup code</span><span className="mobile-ticket-label">Pickup code</span></>
                    : 'Food plan status'}
              </span>
              {compostRequested && compostCredential?.code
                ? <strong className="ticket-code">{compostCredential.code}</strong>
                : compostRequested ? <p className="ticket-code-loading" role="status">{compostCredential?.error || 'Loading…'}</p> : null}
              {!compostRequested && (
                <p className="ticket-summary">
                  <strong>Now:</strong> {isTakingOver ? 'A person has taken over this food plan.' : latest?.summary ?? 'Finding a safe home for this food.'}
                </p>
              )}
              {compostRequested && job.compost_scheduled_at && (
                <small className="ticket-date"><CalendarClock size={11} />{new Date(job.compost_scheduled_at).toLocaleString()}</small>
              )}
              {earlier.length > 0 && <small className="ticket-earlier" title={earlier.join(' · ')}>Earlier: {earlier.join(' · ')}</small>}
              {handoverReady && (
                <div className="console-verification-code recipient-verification-code" aria-label="Driver pickup code">
                  <strong>Driver pickup code</strong>
                  {recipientCredential?.code ? (
                    <><span>{recipientCredential.code}</span><small>When the driver arrives to collect the food, give them this 8-digit code. They will enter it to confirm pickup.</small></>
                  ) : recipientCredential?.error ? (
                    <><p role="alert">{recipientCredential.error}</p><button className="simple-secondary" onClick={() => setRecipientCredentialRetry((a) => a + 1)} type="button">Retry pickup code</button></>
                  ) : <p role="status">Loading code…</p>}
                </div>
              )}
            </div>
            <div className={`ticket-stub${compostRequested ? ' compost-ticket-stub' : ''}`} aria-hidden="true">
              <TicketServiceIcon className="ticket-service-icon" size={26} strokeWidth={1.8} />
            </div>
          </div>
        </section>

        <WeatherStatus
          caption={weatherCaption}
          detail={weatherDetail}
          label="Weather check"
          size={64}
          className={`weather-status${weatherEvent ? ' weather-status-checked' : ''}`}
        />
      </div>

      {/* Row 3: Bottom Action Row */}
      <div className="dashboard-action-row">
        <ConsoleSurpriseUpdatePanel batchId={job.batch_id} onErrorChange={onAgentError} />
        <section className="agent-action-list" aria-label="What the agent is doing">
          <div className="agent-status-heading">
            <button aria-label="Open full food plan details" className="agent-status-title" onClick={() => setDrawerOpen(true)} type="button">
              <h2><Users size={15} aria-hidden="true" />What the agent is doing</h2>
            </button>
          </div>
          <ol aria-label="Food plan steps" className="agent-status-steps">
            {agentStatusSteps.map(({ label, icon: Icon, done, current, skipped, detail }) => {
              const state = done ? 'done' : skipped ? 'skipped' : current ? 'current' : 'waiting'
              return (
                <li aria-current={current ? 'step' : undefined} className={`agent-node-${state}`} key={label} title={detail}>
                  <span className="agent-node-icon">{done ? <Check size={11} strokeWidth={2.75} /> : skipped ? '−' : <Icon size={14} />}</span>
                  <span>{label}</span>
                </li>
              )
            })}
          </ol>
        </section>
        <WeatherStatus
          caption={weatherCaption}
          detail={weatherDetail}
          label={`Weather: ${weatherDetail}`}
          size={40}
          className={`mobile-weather-status${weatherEvent ? ' weather-status-checked' : ''}`}
        />
      </div>

      {drawerOpen && <DetailsDrawer job={job} onClose={() => setDrawerOpen(false)} />}
      {(showExpiredWindowDialog || showEscalationDialog) && (
        <div className="dashboard-dialog-backdrop">
          <section
            aria-labelledby="dashboard-dialog-title"
            aria-modal="true"
            className="dashboard-dialog"
            role="dialog"
          >
            {showExpiredWindowDialog ? (
              <>
                <span className="dashboard-dialog-kicker">SAFETY WINDOW</span>
                <h2 id="dashboard-dialog-title">Safety time is over</h2>
                {safetyWindowClosedAtIntake ? (
                  <>
                    <p>The event start time recorded by SafiOps was {safetyWindowReferenceLabel}. Its safe food window had already closed when this plan began, so donation is unavailable and only organic-waste collection can proceed.</p>
                    <button className="simple-primary" onClick={() => setClosedWindowAcknowledged(true)} type="button">I understand — view dashboard</button>
                  </>
                ) : (
                  <>
                    <p>This food can no longer be donated for people to eat. Should I request organic-waste collection, or close this food plan?</p>
                    <div className="dashboard-dialog-actions">
                      <button className="simple-primary" disabled={pending} onClick={() => void decideExpiredWindow(true)} type="button">Request collection</button>
                      <button className="simple-secondary" disabled={pending} onClick={() => void decideExpiredWindow(false)} type="button">Close food plan</button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <span className="dashboard-dialog-kicker">HUMAN REVIEW</span>
                <h2 id="dashboard-dialog-title">Person alerted</h2>
                <p>This rescue needs a person to review and take over. You can take responsibility now or dismiss this reminder and continue monitoring the dashboard.</p>
                <div className="dashboard-dialog-actions">
                  <button className="simple-primary" disabled={pending} onClick={() => void takeOverRescue()} type="button">Take over rescue</button>
                  <button className="simple-secondary" onClick={() => setEscalationDismissed(true)} type="button">Not now</button>
                </div>
              </>
            )}
            {dialogError && <p className="dashboard-dialog-error" role="alert">{dialogError}</p>}
          </section>
        </div>
      )}
    </main>
  )
}

function WeatherStatus({
  caption,
  detail,
  label,
  size,
  className,
}: {
  caption: string
  detail: string
  label: string
  size: number
  className: string
}) {
  return (
    <section aria-label={label} className={className} title={`${detail} Context only.`}>
      <div className="weather-card-heading">
        <strong>Weather</strong>
        <span><CloudRain size={14} aria-hidden="true" /></span>
      </div>
      <WeatherCloudIcon size={size} />
      <span className="weather-caption">{caption}</span>
      {detail !== caption && <small className="sr-only">{detail}</small>}
    </section>
  )
}

function isRescueQuestion(text: string): boolean {
  const normalized = text.trim()
  return normalized.endsWith('?')
    || /^(what|where|when|who|why|how|can i|can we|do we|does|is|are|tell me|explain|describe|could you|would you)\b/i.test(normalized)
}

function ConsoleSurpriseUpdatePanel({
  batchId,
  onErrorChange,
}: {
  batchId: string
  onErrorChange: (message: string) => void
}) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [replyPopup, setReplyPopup] = useState('')
  const [cancellationReason, setCancellationReason] = useState('')

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const submittedText = text
    onErrorChange('')
    setPending(true)
    try {
      const result = await sendSurpriseUpdate(batchId, text)
      if (result.cancellation_confirmation_required) setCancellationReason(submittedText)
      else if (isRescueQuestion(submittedText)) setReplyPopup(result.reply)
      setText('')
    } catch (cause) {
      onErrorChange(cause instanceof Error ? cause.message : 'The update could not be submitted.')
    } finally {
      setPending(false)
    }
  }

  const confirmCancellation = async () => {
    setPending(true)
    onErrorChange('')
    try {
      const result = await sendSurpriseUpdate(batchId, cancellationReason, true)
      setCancellationReason('')
      setReplyPopup(result.reply)
    } catch (cause) {
      onErrorChange(cause instanceof Error ? cause.message : 'The food plan could not be cancelled.')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
    <section className="console-surprise-details" aria-label="SafiOps conversation">
      <h2><ClipboardCheck size={15} aria-hidden="true" />Ask SafiOps</h2>
      <form className="console-surprise-form" onSubmit={(e) => void submit(e)}>
        <label className="sr-only" htmlFor="surprise-update">Ask about this food plan or SafiOps, or report an update</label>
        <input id="surprise-update" maxLength={1200} required value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask about this food plan or SafiOps, or report an update…" />
        <button className="simple-secondary" disabled={pending || !text.trim()} type="submit">{pending ? 'Checking your message…' : 'Ask SafiOps'}</button>
      </form>
    </section>
    {replyPopup && (
      <div className="agent-reply-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setReplyPopup('')
      }}>
        <section aria-label="SafiOps answer" aria-modal="true" className="agent-reply-dialog" role="dialog" tabIndex={-1}>
          <h2>SafiOps</h2>
          <AgentMessage text={replyPopup} />
          <button autoFocus className="simple-primary" onClick={() => setReplyPopup('')} type="button">Close</button>
        </section>
      </div>
    )}
    {cancellationReason && (
      <div className="agent-reply-backdrop">
        <section aria-label="Confirm food plan cancellation" aria-modal="true" className="agent-reply-dialog" role="dialog">
          <h2>Cancel this food plan?</h2>
          <p><strong>Reason provided:</strong> {cancellationReason}</p>
          <p>Confirming closes the food plan and notifies the demo recipient and any active collection service. This cannot be undone.</p>
          <div className="agent-confirm-actions">
            <button className="simple-secondary" disabled={pending} onClick={() => setCancellationReason('')} type="button">Keep food plan active</button>
            <button className="simple-primary" disabled={pending} onClick={() => void confirmCancellation()} type="button">{pending ? 'Cancelling…' : 'Confirm cancellation'}</button>
          </div>
        </section>
      </div>
    )}
    </>
  )
}

function DoneView({ job, onStartAnother }: { job: DemoJob; onStartAnother: () => void }) {
  const outcome = getOutcome(job)
  const delivered = outcome === 'delivered'
  const noSurplusAcknowledged = job.events.some((event) => event.type === 'FOOD_BANK_NO_SURPLUS_ACKNOWLEDGED')
  return (
    <main className="simple-main done-view">
      <section className="done-card">
        <span aria-hidden="true" className="done-check">{delivered ? '✓' : outcome === 'compost' ? '♻' : outcome === 'cancelled' ? '×' : '✓'}</span>
        <p className="simple-eyebrow">DONE</p>
        <h1>
          {delivered ? `${job.estimated_weight_kg} kg reached people tonight`
            : outcome === 'compost' ? 'Organic-waste collection is complete. No safe recipient was found in time. Activity record saved.'
              : outcome === 'closed' ? 'Food plan closed. No organic-waste collection was requested.'
              : outcome === 'cancelled' ? 'Food plan cancelled. The reason and service updates are recorded.'
              : outcome === 'no_surplus' ? 'No extra food remained.'
                : 'A person took over this food plan.'}
        </h1>
        {outcome === 'no_surplus' && (
          <p role="status">
            {noSurplusAcknowledged
              ? `The Food Bank was notified that ${job.event_name || 'this event'} had no extra food. The demo standby slot was released.`
              : 'No extra food was recorded. Food Bank notice status is unavailable.'}
          </p>
        )}
        {delivered && <p className="done-meals">estimate: about {Math.round(job.estimated_weight_kg / 0.4)} meals</p>}
        <div className="done-actions">
          {outcome !== 'no_surplus' && <button className="simple-secondary" onClick={() => void downloadJobFile(
            job.batch_id,
            `/api/jobs/${encodeURIComponent(job.batch_id)}/record.pdf?variant=auto`,
            `record-${job.batch_id}.pdf`,
          ).catch((cause: unknown) => window.alert(cause instanceof Error ? cause.message : 'Could not download the record.'))} type="button">Download record</button>}
          <button className="simple-primary" onClick={onStartAnother} type="button">Start another</button>
        </div>
      </section>
    </main>
  )
}

export function ConsolePage() {
  const { job, loading, error, reconnecting, refresh } = useJobSync()
  if (loading) return <main className="state-screen" aria-live="polite">Loading the food plan…</main>
  if (!job) {
    return (
      <main className="state-screen" aria-live="polite">
        <span role="alert">{error || (reconnecting ? 'Reconnecting to the food plan…' : 'No active food plan.')}</span>
        <button className="simple-primary" onClick={() => void refresh()} type="button">Retry</button>
      </main>
    )
  }
  return <ConsoleReady job={job} reconnecting={reconnecting} error={error} />
}

function ConsoleReady({ job, reconnecting, error }: { job: DemoJob; reconnecting: boolean; error: string }) {
  const [demoOpen, setDemoOpen] = useState(false)
  const [adminMessage, setAdminMessage] = useState('')
  const [dashboardError, setDashboardError] = useState('')
  const state = getConsoleState(job)
  const startAnother = async () => {
    if (!window.confirm('Start a new food plan?')) return
    try {
      const nextJob = await createDemoJob()
      setSessionDemoJobId(nextJob.batch_id)
      window.location.assign(`/?job=${encodeURIComponent(nextJob.batch_id)}`)
    } catch (cause) {
      setAdminMessage(cause instanceof Error ? cause.message : 'Could not reset the demo job.')
      setDemoOpen(true)
    }
  }
  return (
    <div className={`simple-console${state === 'working' ? ' simple-console-working' : ''}${error || dashboardError ? ' has-console-error' : ''}`}>
      <ConsoleHeader job={job} reconnecting={reconnecting} onDemo={() => setDemoOpen(true)} />
      {(error || dashboardError) && <p className="simple-global-error" role="alert">{error || dashboardError}</p>}
      {state === 'start' ? <StartView job={job} />
        : state === 'done' ? <DoneView job={job} onStartAnother={() => void startAnother()} />
          : <WorkingView job={job} onAgentError={setDashboardError} />}
      {demoOpen && <DemoControls adminMessage={adminMessage} job={job} onClose={() => { setDemoOpen(false); setAdminMessage('') }} />}
    </div>
  )
}