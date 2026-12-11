import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Camera, Mic, Route, Settings, Plus, Trash2, MapPin, Truck, Recycle, Landmark, HeartHandshake } from 'lucide-react'
import {
  analyzeEventLeftovers,
  createFoodEvent,
  deleteFoodEvent,
  getCompostVerificationCode,
  getRecipientHandoverDetails,
  extractEventMenu,
  getApiBase,
  getFoodEvents,
  getJob,
  getAIHealth,
  selectFoodEvent,
} from '../lib/api'
import { useJobSync } from '../lib/useJobSync'
import type { DemoJob, EventAnalysis, EventMenuItem, FoodEvent, JobEvent } from '../types'
import './JobConsole.css'

const scenarioLabels = {
  bigger_expected: 'Bigger than expected',
  nothing_left: 'Nothing left',
  nobody_accepts: 'Nobody can take it',
} as const

type ConsoleState = 'start' | 'working' | 'done'
type SpeechResult = { transcript: string }
type SpeechRecognitionLike = {
  lang: string
  interimResults: boolean
  onresult: ((event: { results: { [index: number]: { [index: number]: SpeechResult }; length: number } }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike
  webkitSpeechRecognition?: new () => SpeechRecognitionLike
}

function getConsoleState(job: DemoJob): ConsoleState {
  if (job.status === 'DRAFT') return 'start'
  if (job.status === 'SEALED') return 'done'
  return 'working'
}

function getOutcome(job: DemoJob) {
  if (job.outcome === 'no_surplus') return 'no_surplus'
  if (job.events.some((event) => event.type === 'COMPOST_CONFIRMED')) return 'compost'
  if (job.events.some((event) => event.type === 'DELIVERY_CONFIRMED')) return 'delivered'
  return 'human'
}

function useRemaining(job: DemoJob) {
  const [remaining, setRemaining] = useState(job.remaining_safe_seconds)
  const remainingSeconds = job.remaining_safe_seconds
  const clockSpeed = job.clock_speed
  const serverTime = job.server_time
  useEffect(() => {
    const timer = window.setInterval(() => {
      const elapsed = Math.max(0, (Date.now() - new Date(serverTime).getTime()) / 1000)
      setRemaining(Math.max(0, remainingSeconds - Math.floor(elapsed * clockSpeed)))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [remainingSeconds, clockSpeed, serverTime])
  return remaining
}

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function isDuplicateEvent(event: JobEvent, index: number, events: JobEvent[]) {
  if (event.type === 'SCENARIO_SELECTED') return true
  return events.findIndex((candidate) => candidate.type === event.type && candidate.summary === event.summary) !== index
}

function PortalLinks({ showQr }: { showQr: boolean }) {
  const links = [
    ['Food Bank', '/portal/food-bank'],
    ['Charity', '/portal/charity'],
    ['Compost', '/portal/compost'],
  ] as const
  return <div className="simple-portal-links">{links.map(([label, path]) => <div className="simple-portal-link" key={path}>
    {showQr && <QRCodeSVG aria-label={`${label} portal QR code`} value={`${window.location.origin}${path}`} size={64} />}
    <span>{label}</span><a href={path} target="_blank" rel="noreferrer">Open</a>
  </div>)}</div>
}

function HallContextLink({ event }: { event: FoodEvent }) {
  const url = `${window.location.origin}/?hall=${encodeURIComponent(event.id)}`
  return <div className="hall-context-link">
    <QRCodeSVG aria-label={`${event.name} hall QR code`} value={url} size={72} />
    <span>Hall QR · {event.venue}</span>
    <a href={url} target="_blank" rel="noreferrer">Open chef link</a>
  </div>
}

function ConsoleHeader({ job, reconnecting, onDemo }: { job: DemoJob; reconnecting: boolean; onDemo: () => void }) {
  const [aiLabel, setAiLabel] = useState('AI: fallback')
  useEffect(() => {
    let active = true
    void getAIHealth().then((health) => {
      if (!active) return
      if (health.status === 'live') {
        setAiLabel(`AI: live (${health.provider === 'nvidia' ? 'NVIDIA' : 'Gemini'})`)
      } else {
        setAiLabel('AI: fallback')
      }
    }).catch(() => { if (active) setAiLabel('AI: fallback') })
    return () => { active = false }
  }, [])
  return <header className="simple-header">
    <a className="simple-brand" href="/" aria-label="SurplusOps home">SurplusOps</a>
    <div className="simple-header-actions">
      {reconnecting && <span className="simple-reconnect" role="status">Reconnecting</span>}
      {job.clock_speed === 60 && <span className="simple-speed" role="status">Sped up</span>}
      <span className="ai-health-badge" role="status">{aiLabel}</span>
      <button className="simple-secondary" onClick={onDemo} type="button">Demo controls</button>
    </div>
  </header>
}

function IntakeStepper({ active }: { active: 'Event' | 'Photos' | 'Check' | 'Place' }) {
  const steps = ['Event', 'Photos', 'Check', 'Place'] as const
  const activeIndex = steps.indexOf(active)
  return <ol className="intake-stepper" aria-label="Rescue progress">{steps.map((label, index) => <li className={index === activeIndex ? 'current' : index < activeIndex ? 'complete' : ''} key={label}>
    <span aria-hidden="true">{index < activeIndex ? '✓' : index + 1}</span>{label}
  </li>)}</ol>
}

function StartView({ job }: { job: DemoJob }) {
  const { command, pending, refresh } = useJobSync()
  const [quickMode] = useState(() => new URLSearchParams(window.location.search).get('quick') === '1')
  const photoInput = useRef<HTMLInputElement>(null)
  const quickPhotoInput = useRef<HTMLInputElement>(null)
  const menuInput = useRef<HTMLInputElement>(null)
  const [events, setEvents] = useState<FoodEvent[]>([])
  const [eventsLoaded, setEventsLoaded] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<FoodEvent | null>(null)
  const [managerSelectedEvent, setManagerSelectedEvent] = useState<FoodEvent | null>(null)
  const [step, setStep] = useState<'event' | 'photos' | 'check'>('photos')
  const [photos, setPhotos] = useState<File[]>([])
  const [analysis, setAnalysis] = useState<EventAnalysis | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [looksRight, setLooksRight] = useState(false)
  const [analysisProgress, setAnalysisProgress] = useState('')
  const [voiceNote, setVoiceNote] = useState('')
  const [listening, setListening] = useState(false)
  const recognition = useRef<SpeechRecognitionLike | null>(null)
  const [managerMode, setManagerMode] = useState(false)
  const [showNewEvent, setShowNewEvent] = useState(false)
  const [eventName, setEventName] = useState('')
  const [eventVenue, setEventVenue] = useState('')
  const [pickupPoint, setPickupPoint] = useState('')
  const [pickupCoordinates, setPickupCoordinates] = useState<{ latitude: number; longitude: number } | null>(null)
  const [locationStatus, setLocationStatus] = useState('')
  const [menuItems, setMenuItems] = useState<EventMenuItem[]>([])
  const [menuFiles, setMenuFiles] = useState<File[]>([])
  const [menuExtractionProvider, setMenuExtractionProvider] = useState('')
  const [menuExtractionFallback, setMenuExtractionFallback] = useState(false)
  const [menuConfirmed, setMenuConfirmed] = useState(false)
  const [menuNote, setMenuNote] = useState('')
  const [menuError, setMenuError] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [headsUpSizeClass, setHeadsUpSizeClass] = useState<'none_likely' | 'small' | 'medium' | 'large'>('small')
  const [pendingEndOutcome, setPendingEndOutcome] = useState<'some_left' | 'not_sure' | null>(null)
  const [surplusWeightKg, setSurplusWeightKg] = useState(String(job.estimated_weight_kg || 24))
  const [quickDetails, setQuickDetails] = useState({
    eventName: '',
    contact: '',
    pickupLocation: '',
    foodDescription: '',
    untouched: false,
    handlingKnown: false,
  })
  const [quickPhotos, setQuickPhotos] = useState<File[]>([])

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
          if (!quickMode && job.event_id !== matchingEvent.id) await selectFoodEvent(matchingEvent.id)
          if (active) {
            setSelectedEvent(matchingEvent)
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
    return () => {
      active = false
      recognition.current?.stop()
    }
  }, [job.event_id, quickMode])

  const analyzePhotos = async (files: File[]) => {
    if (!selectedEvent) return
    if (!files.length || files.length > 3) {
      setFormError('Choose between one and three leftover photos.')
      return
    }
    setPhotos(files)
    setAnalysis(null)
    setLooksRight(false)
    setBusy(true)
    setAnalysisProgress(`Analyzing ${files.length} photo${files.length === 1 ? '' : 's'}…`)
    setFormError('')
    try {
      let completed = 0
      const results = await Promise.all(files.map(async (file, index) => {
        setAnalysisProgress(`Analyzing photo ${index + 1} of ${files.length}…`)
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result ?? ''))
          reader.onerror = () => reject(new Error(`Could not read ${file.name}.`))
          reader.readAsDataURL(file)
        })
        const result = await analyzeEventLeftovers(selectedEvent.id, {
          photo_name: file.name,
          photo_base64: dataUrl.split(',')[1] ?? '',
          voice_note: voiceNote.trim(),
          served_status: 'untouched',
        })
        completed += 1
        setAnalysisProgress(completed === files.length
          ? 'Combining results and preparing chef review…'
          : `Processed ${completed} of ${files.length} photos…`)
        return result
      }))
      if (!results.length) throw new Error('Choose at least one leftover photo.')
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
      setSelected(result.approved_items)
      setStep('check')
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Photo analysis failed.')
    } finally {
      setBusy(false)
    }
  }

  const choosePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    input.value = ''
    if (files.length) {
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
  }

  const startVoiceNote = (update: (value: string) => void = (value) => setVoiceNote((current) => `${current} ${value}`.trim())) => {
    if (!window.isSecureContext) {
      setFormError('Voice input needs a secure HTTPS page on this device. You can type a short note instead.')
      return
    }
    const SpeechRecognition = (window as SpeechWindow).SpeechRecognition
      ?? (window as SpeechWindow).webkitSpeechRecognition
    if (!SpeechRecognition) {
      setFormError('Voice dictation is not available in this browser. You can type a short note instead.')
      return
    }
    const instance = new SpeechRecognition()
    instance.lang = navigator.language || 'en'
    instance.interimResults = false
    instance.onresult = (event) => {
      const transcript = Array.from({ length: event.results.length }, (_, index) => event.results[index]?.[0]?.transcript ?? '').join(' ')
      update(transcript)
    }
    instance.onerror = () => {
      setListening(false)
      setFormError('Voice note was not captured. You can type a short note instead.')
    }
    instance.onend = () => setListening(false)
    recognition.current = instance
    setListening(true)
    try {
      instance.start()
    } catch {
      setListening(false)
      setFormError('Could not access voice input. Allow microphone access or type a short note instead.')
    }
  }

  const extractMenuFiles = async (files: File[], notes: string) => {
    if (!files.length) return
    setBusy(true)
    setMenuError('')
    try {
      const extracted = await Promise.all(files.map(async (file) => {
        const extension = file.name.split('.').pop()?.toLowerCase()
        const contentType = file.type || (
          extension === 'pdf' ? 'application/pdf'
            : extension === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : extension === 'csv' ? 'text/csv' : 'application/octet-stream'
        )
        const isText = contentType.startsWith('text/')
        let text = notes
        let fileBase64 = ''
        if (isText) text = `${await file.text()}\n${notes}`
        else {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result ?? ''))
            reader.onerror = () => reject(new Error(`Could not read ${file.name}.`))
            reader.readAsDataURL(file)
          })
          fileBase64 = dataUrl.split(',')[1] ?? ''
        }
        return extractEventMenu({
          text,
          filename: file.name,
          content_type: contentType,
          file_base64: fileBase64,
        })
      }))
      const uniqueItems = new Map<string, EventMenuItem>()
      extracted.flatMap((result) => result.items).forEach((item) => {
        const key = item.name.trim().toLocaleLowerCase()
        if (!uniqueItems.has(key)) uniqueItems.set(key, { ...item, confirmed: false })
      })
      const items = [...uniqueItems.values()]
      setMenuItems(items)
      setMenuConfirmed(false)
      setMenuExtractionProvider([...new Set(extracted.map((result) => result.model.provider))].join(', '))
      setMenuExtractionFallback(extracted.some((result) => result.model.fallback))
      if (!items.length) {
        const imageOnly = files.every((file) => file.type.startsWith('image/'))
        const providerReason = [...new Set(extracted.map((result) => result.model.reason).filter(Boolean))].join('; ')
        setMenuError(imageOnly
          ? `No dishes were extracted from these images.${providerReason ? ` Provider status: ${providerReason}.` : ''} Try again shortly or type the menu details.`
          : 'No dishes were found. Try a clearer menu file or add a short voice note.')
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
    if (files.length > 3) {
      setMenuError('Upload one menu document or up to three menu images.')
      return
    }
    setMenuFiles(files)
    setEventName((files[0]?.name ?? 'Event menu').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '))
    setMenuConfirmed(false)
    await extractMenuFiles(files, menuNote)
  }

  const saveEvent = async () => {
    if (!menuFiles.length || !menuItems.length || !menuConfirmed) {
      setMenuError('Upload a menu, review the dietary details and confirm them to save.')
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
        location_latitude: pickupCoordinates?.latitude ?? null,
        location_longitude: pickupCoordinates?.longitude ?? null,
        start: now.toISOString(),
        end: new Date(now.getTime() + 4 * 60 * 60_000).toISOString(),
        guest_count: 1,
        contact: 'Venue manager',
        status: 'planned',
        menu_items: menuItems.map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category,
          allergens: item.allergens,
          halal: item.halal,
          diet_tags: item.diet_tags,
          planned_qty: item.planned_qty,
          holding: item.holding,
          serving: item.serving,
          source: item.source,
          confirmed: true,
        })),
      })
      setEvents((current) => [event, ...current])
      setManagerSelectedEvent(event)
      setShowNewEvent(false)
      setMenuError('')
    } catch (cause) {
      setMenuError(cause instanceof Error ? cause.message : 'Could not save this event.')
    } finally {
      setBusy(false)
    }
  }

  const capturePickupCoordinates = () => {
    if (!navigator.geolocation) {
      setLocationStatus('Device location is unavailable. Enter the pickup point manually.')
      return
    }
    setLocationStatus('Requesting device location permission…')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPickupCoordinates({ latitude: coords.latitude, longitude: coords.longitude })
        setLocationStatus('Coordinates captured. Confirm the pickup point address below.')
      },
      () => setLocationStatus('Could not access device location. Enter the pickup point manually.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  const chooseEvent = async (event: FoodEvent) => {
    setBusy(true)
    try {
      await selectFoodEvent(event.id)
      setSelectedEvent(event)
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
    setBusy(true)
    setMenuError('')
    try {
      await deleteFoodEvent(event.id)
      setEvents((current) => current.filter((saved) => saved.id !== event.id))
      if (managerSelectedEvent?.id === event.id) setManagerSelectedEvent(null)
    } catch (cause) {
      setMenuError(cause instanceof Error ? cause.message : 'Could not delete this menu.')
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    if (!selected.length || !looksRight || !analysis || !selectedEvent) {
      setFormError(!looksRight ? 'Confirm the proposed dishes before continuing.' : 'No menu dishes were identified. Retake the photo or route to compost.')
      return
    }
    const confirmedWeight = Number(surplusWeightKg)
    if (!Number.isFinite(confirmedWeight) || confirmedWeight <= 0) {
      setFormError('Enter an estimated surplus weight greater than zero.')
      return
    }
    try {
      if (job.event_id && job.end_of_service_outcome !== 'some_left') {
        await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'some_left' })
      }
      await command('CHEF_CONFIRMED', 'chef', {
        dishes: selected,
        photo_name: photos.map((photo) => photo.name).join(', ') || 'leftover-photo',
        untouched_confirmed: true,
        handling_history_confirmed: true,
        estimated_weight_kg: confirmedWeight,
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'The rescue could not be started.')
    }
  }

  const submitVoiceIntake = async () => {
    if (!selectedEvent) return
    const description = voiceNote.trim()
    if (!description) {
      setFormError('Add a description or use voice input before starting the rescue.')
      return
    }
    const confirmedWeight = Number(surplusWeightKg)
    if (!Number.isFinite(confirmedWeight) || confirmedWeight <= 0) {
      setFormError('Enter the approximate leftover weight greater than zero.')
      return
    }
    const normalizedDescription = description.toLocaleLowerCase()
    const voiceDishes = selectedEvent.menu_items
      .map((item) => item.name)
      .filter((name) => normalizedDescription.includes(name.toLocaleLowerCase()))
    if (!voiceDishes.length) {
      setFormError('Name at least one dish from the saved event menu in the description.')
      return
    }
    try {
      if (job.event_id && job.end_of_service_outcome !== 'some_left') {
        await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'some_left' })
      }
      await command('CHEF_CONFIRMED', 'chef', {
        dishes: voiceDishes,
        photo_name: 'voice-description',
        untouched_confirmed: true,
        handling_history_confirmed: true,
        estimated_weight_kg: confirmedWeight,
        voice_note: description,
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not start the rescue from the voice description.')
    }
  }

  const submitQuickRescue = async () => {
    const foodDescription = quickDetails.foodDescription.trim()
    const dishes = [foodDescription.slice(0, 160)]
    const weight = Number(surplusWeightKg)
    if (!quickDetails.eventName.trim() || !quickDetails.contact.trim()
      || !quickDetails.pickupLocation.trim() || !foodDescription) {
      setFormError('Enter the event and venue, PIC contact, pickup address, and food details before continuing.')
      return
    }
    if (!Number.isFinite(weight) || weight <= 0) {
      setFormError('Enter an approximate surplus weight greater than zero.')
      return
    }
    try {
      await command('CHEF_CONFIRMED', 'chef', {
        quick_rescue: true,
        dishes,
        photo_name: quickPhotos.map((photo) => photo.name).join(', ') || 'quick-rescue-no-menu',
        photo_names: quickPhotos.map((photo) => photo.name),
        untouched_confirmed: quickDetails.untouched,
        handling_history_confirmed: quickDetails.handlingKnown,
        estimated_weight_kg: weight,
        event_name: quickDetails.eventName.trim(),
        venue_name: quickDetails.eventName.trim(),
        contact: quickDetails.contact.trim(),
        pickup_location: quickDetails.pickupLocation.trim(),
        pickup_location_coordinates: pickupCoordinates,
        food_description: foodDescription,
      })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not start this quick rescue.')
    }
  }

  const captureQuickLocation = () => {
    if (!navigator.geolocation) {
      setLocationStatus('Device location is unavailable. Enter the pickup address manually.')
      return
    }
    setLocationStatus('Requesting device location permission…')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPickupCoordinates({ latitude: coords.latitude, longitude: coords.longitude })
        setLocationStatus('Coordinates captured; confirm the pickup address.')
      },
      () => setLocationStatus('Could not access device location. Enter the pickup address manually.'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    )
  }

  const confirmNothingLeft = async () => {
    if (pending) return
    try {
      await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'nothing_left' })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not record the end-of-service outcome.')
    }
  }

  const sendHeadsUp = async (event: FoodEvent) => {
    setBusy(true)
    setFormError('')
    try {
      if (job.event_id !== event.id) {
        await selectFoodEvent(event.id)
        await refresh()
      }
      await command('HEADS_UP_SENT', 'organiser', { size_class: headsUpSizeClass })
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : 'Could not send the simulated heads-up.')
    } finally {
      setBusy(false)
    }
  }

  const managerView = <section className="simple-intake">
    <div className="simple-intake-title">
      <p className="simple-eyebrow">DAYTIME SETUP</p>
      <h1>Dish library</h1>
      <p>Prepare menus and hall QR codes before service. Chefs won’t see setup fields during a rescue.</p>
    </div>
    {managerSelectedEvent ? <section className="manager-event-detail">
      <button className="simple-text-button" onClick={() => setManagerSelectedEvent(null)} type="button">← All menus</button>
      <h2>{managerSelectedEvent.name}</h2>
      <p>{managerSelectedEvent.venue} · {managerSelectedEvent.menu_items.length} dishes</p>
      <p>Pickup point: {managerSelectedEvent.pickup_location || managerSelectedEvent.venue}
        {managerSelectedEvent.location_latitude != null && managerSelectedEvent.location_longitude != null
          ? ` · ${managerSelectedEvent.location_latitude.toFixed(5)}, ${managerSelectedEvent.location_longitude.toFixed(5)}`
          : ''}</p>
      <HallContextLink event={managerSelectedEvent} />
      <h3>Menu for this hall</h3>
      <ul className="manager-menu-list">{managerSelectedEvent.menu_items.map((item) => <li key={item.id}>
        <strong>{item.name}</strong><span>{item.allergens.length ? `Allergens: ${item.allergens.join(', ')}` : 'No allergens listed'} · Halal: {item.halal}</span>
      </li>)}</ul>
      <label className="heads-up-size">Heads-up size class <span className="assumed-badge">Assumed</span>
        <select value={headsUpSizeClass} onChange={(event) => setHeadsUpSizeClass(event.target.value as typeof headsUpSizeClass)}>
          <option value="none_likely">None likely</option>
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
        </select>
      </label>
      <p className="simple-hint">This is an estimate, not a promise or a confirmed donation.</p>
      <button className="simple-secondary" disabled={busy || job.heads_up_sent || job.status !== 'DRAFT'} onClick={() => void sendHeadsUp(managerSelectedEvent)} type="button">
        {job.heads_up_sent && job.event_id === managerSelectedEvent.id ? 'Heads-up sent' : 'Send Food Bank heads-up'}
      </button>
      <button className="simple-secondary" disabled={busy} onClick={() => void removeEvent(managerSelectedEvent)} type="button"><Trash2 size={16} />Delete saved menu</button>
      <button className="simple-secondary" disabled={pending || job.event_id !== managerSelectedEvent.id || job.status !== 'DRAFT'} onClick={() => void command('REMINDER_SENT', 'organiser')} type="button">
        Send end-of-service reminder · Simulated
      </button>
      <button className="simple-primary" disabled={busy} onClick={() => void chooseEvent(managerSelectedEvent)} type="button">
        {busy ? 'Opening chef intake…' : 'Open chef intake'}
      </button>
    </section> : !showNewEvent ? <>
      {events.length ? <div className="event-list">{events.map((event) => <div className="event-setup-card" key={event.id}>
        <button className="event-card" onClick={() => setManagerSelectedEvent(event)} type="button">
          <strong>{event.name}</strong><span>{event.venue}</span><small>{event.menu_items.length} dishes · View menu & hall QR</small>
        </button>
        <HallContextLink event={event} />
        <button aria-label={`Delete ${event.name}`} className="simple-text-button event-delete-button" disabled={busy} onClick={() => void removeEvent(event)} type="button"><Trash2 size={15} />Delete</button>
      </div>)}</div> : <p className="simple-hint">No saved menus yet. Add a menu here before the next service.</p>}
      <button className="simple-primary" onClick={() => {
        setMenuFiles([])
        setMenuItems([])
        setEventVenue('')
        setPickupPoint('')
        setPickupCoordinates(null)
        setLocationStatus('')
        setMenuNote('')
        setMenuExtractionProvider('')
        setMenuExtractionFallback(false)
        setMenuConfirmed(false)
        setMenuError('')
        setShowNewEvent(true)
      }} type="button"><Plus size={18} />Add event menu</button>
    </> : <div className="new-event-form menu-upload-panel">
      <h2>{eventName || 'Add a menu'}</h2>
      <p>Upload a PDF, Word document, CSV, or up to three menu photos. We’ll draft the dishes and dietary details for a quick review.</p>
      <label className="menu-location-field">Venue name<input value={eventVenue} onChange={(event) => setEventVenue(event.target.value)} placeholder="Hotel or venue name" /></label>
      <label className="menu-location-field">Pickup point / loading bay<input value={pickupPoint} onChange={(event) => setPickupPoint(event.target.value)} placeholder="Building, entrance, loading bay" /></label>
      <button className="simple-secondary" onClick={capturePickupCoordinates} type="button">Capture device coordinates</button>
      {locationStatus && <p className="location-status" role="status">{locationStatus}</p>}
      {pickupCoordinates && <p className="location-coordinates">Coordinates: {pickupCoordinates.latitude.toFixed(5)}, {pickupCoordinates.longitude.toFixed(5)}</p>}
      <input ref={menuInput} accept=".csv,.pdf,.docx,image/*" className="visually-hidden" multiple onChange={(event) => void chooseMenuFiles(event)} type="file" />
      <button className="simple-primary" disabled={busy} onClick={() => menuInput.current?.click()} type="button">{busy ? menuFiles.length > 1 ? `Reading ${menuFiles.length} menu files in parallel…` : 'Reading menu…' : menuFiles.length ? 'Replace menu files' : 'Upload menu files'}</button>
      {menuFiles.length > 0 && <ul aria-label="Uploaded menu files" className="menu-file-list">{menuFiles.map((file) => <li key={`${file.name}-${file.size}`}>{file.name}</li>)}</ul>}
      {menuExtractionProvider && <p className="ai-source-label" role="status">
        Menu reader: {menuExtractionProvider} · {menuExtractionFallback ? 'fallback draft' : 'AI-assisted draft'}
      </p>}
      {menuItems.length > 0 && <div className="menu-dietary-summary">
        <h3>Review menu and venue-declared details</h3>
        {menuItems.map((item, index) => <fieldset key={item.id}>
          <strong>{item.name}</strong>
          <label>Allergens<input aria-label={`${item.name} allergens`} value={item.allergens.join(', ')} onChange={(event) => setMenuItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, allergens: event.target.value.split(',').map((value) => value.trim()).filter(Boolean) } : entry))} /></label>
          <label>Halal status<select aria-label={`${item.name} halal`} value={item.halal} onChange={(event) => setMenuItems((current) => current.map((entry, itemIndex) => itemIndex === index ? { ...entry, halal: event.target.value as EventMenuItem['halal'] } : entry))}><option value="unknown">Not confirmed</option><option value="yes">Venue declared halal</option><option value="no">Venue declared not halal</option></select></label>
        </fieldset>)}
        <label className="leftover-note">Optional voice or text update<textarea className="menu-note" onChange={(event) => setMenuNote(event.target.value)} placeholder="For example: all dishes are halal; the biryani contains nuts." rows={2} value={menuNote} /></label>
        <div className="intake-actions">
          <button className="simple-secondary" disabled={busy} onClick={() => listening ? recognition.current?.stop() : startVoiceNote((transcript) => setMenuNote((current) => `${current} ${transcript}`.trim()))} type="button">{listening ? 'Stop listening' : 'Speak update'}</button>
          <button className="simple-secondary" disabled={busy} onClick={() => void extractMenuFiles(menuFiles, menuNote)} type="button">Apply update</button>
        </div>
        <label className="menu-confirm-row"><input checked={menuConfirmed} onChange={(event) => setMenuConfirmed(event.target.checked)} type="checkbox" /> I confirm these dishes and venue-declared allergens/halal details.</label>
      </div>}
      {menuError && <p className="simple-error" role="alert">{menuError}</p>}
      <div className="intake-actions"><button className="simple-secondary" onClick={() => setShowNewEvent(false)} type="button">Cancel</button><button className="simple-primary" disabled={busy || !menuItems.length} onClick={() => void saveEvent()} type="button">{busy ? 'Saving…' : 'Create event card'}</button></div>
    </div>}
    {formError && <p className="simple-error" role="alert">{formError}</p>}
  </section>

  const quickView = <section className="simple-intake chef-intake">
      {!selectedEvent && <div className="simple-intake-title"><p className="simple-eyebrow">HALL MENU</p><h1>{eventsLoaded ? 'Choose this hall’s menu' : 'Loading hall menu…'}</h1><p>Scan the hall QR code next time to skip this step.</p></div>}
      {selectedEvent && <div className="simple-intake-title"><p className="simple-eyebrow">CHEF INTAKE · {selectedEvent.venue}</p><h1>Food left over?</h1><p>Add one to three photos. A short description or voice note is optional.</p></div>}
      {!selectedEvent && events.length > 0 && <div className="event-list">{events.map((event) => <button className="event-card" disabled={busy} key={event.id} onClick={() => void chooseEvent(event)} type="button">
        <strong>{event.name}</strong><span>{event.venue}</span>
      </button>)}</div>}
      <input ref={photoInput} accept="image/*" capture="environment" className="visually-hidden" multiple onChange={(event) => void choosePhoto(event)} type="file" />
      {selectedEvent && <div className="end-of-service-choices" aria-label="End of service outcome">
        <p>End of service: what is left?</p>
        <button className="simple-secondary" disabled={pending || job.end_of_service_outcome === 'nothing_left'} onClick={() => void confirmNothingLeft()} type="button">Nothing left</button>
        <button className="simple-primary photo-button" disabled={busy} onClick={() => {
          setPendingEndOutcome('some_left')
          photoInput.current?.click()
        }} type="button"><Camera size={18} />{busy ? photos.length > 1 ? ` Checking ${photos.length} photos…` : ' Checking photo…' : ' Photo intake'}</button>
        <button className="simple-secondary" disabled={busy} onClick={() => {
          setPendingEndOutcome('not_sure')
          photoInput.current?.click()
        }} type="button">Not sure — review photos</button>
      </div>}
      {selectedEvent && <>
        {photos.length > 0 && <p className="simple-hint">{photos.length} leftover photo{photos.length === 1 ? '' : 's'} selected</p>}
      {analysisProgress && <p className="simple-processing-status" role="status"><span className="simple-processing-spinner" aria-hidden="true" />{analysisProgress}</p>}
        <label className="leftover-note" htmlFor="voice-note">Short description (optional)<textarea id="voice-note" placeholder="For example: three full biryani trays, kept hot in the kitchen." rows={2} value={voiceNote} onChange={(event) => setVoiceNote(event.target.value)} /></label>
        <label className="surplus-weight-field voice-weight-field">Approximate leftover weight (kg)
          <input aria-label="Voice intake approximate weight in kilograms" inputMode="decimal" min="0.1" max="5000" step="0.1" type="number" value={surplusWeightKg} onChange={(event) => setSurplusWeightKg(event.target.value)} />
        </label>
        <button className="simple-secondary voice-action-button" onClick={() => listening ? recognition.current?.stop() : startVoiceNote()} type="button"><Mic size={18} />{listening ? ' Stop listening' : ' Voice description'}</button>
        <button className="simple-primary" disabled={pending || !voiceNote.trim()} onClick={() => void submitVoiceIntake()} type="button"><Route size={18} />{pending ? ' Starting rescue…' : ' Start rescue'}</button>
      </>}
      {formError && <p className="simple-error" role="alert">{formError}</p>}
      {!eventsLoaded && <p role="status">Connecting to the venue menu…</p>}
    </section>;

  const verifyView = analysis ? <section className="simple-intake" aria-label="Verify detected food">
      <div className="simple-intake-title"><p className="simple-eyebrow">PHOTO CHECK</p><h1>{looksRight ? 'One safety check' : 'Does this look right?'}</h1></div>
      <p className="ai-source-label">Photo reader: {analysis.model.provider} · {analysis.model.fallback ? 'fallback draft' : 'AI-assisted draft'}</p>
      <div className="detected-food-list">
        {analysis.observations.filter((item) => item.detected).map((item) => <div className="detected-food-item" key={item.menu_item}>
          <span aria-hidden="true">✓</span><strong>{item.menu_item}</strong><small>{item.tray_count_min}–{item.tray_count_max} trays · AI estimate</small>
        </div>)}
      </div>
      {analysis.unmatched.length > 0 && <p className="simple-safety-note">Couldn’t match: {analysis.unmatched.join(', ')}. These won’t be offered.</p>}
      {analysis.model.fallback && <p className="simple-hint">Photo check is a draft. Please verify what you see.</p>}
      <label className="surplus-weight-field">Approximate leftover weight (kg)
        <input aria-label="Approximate leftover weight in kilograms" inputMode="decimal" min="0.1" max="5000" step="0.1" type="number" value={surplusWeightKg} onChange={(event) => setSurplusWeightKg(event.target.value)} />
      </label>
      {!looksRight ? <>
        <button className="simple-primary" disabled={selected.length === 0} onClick={() => setLooksRight(true)} type="button">Looks right</button>
        <button className="simple-secondary" onClick={() => { setAnalysis(null); setStep('photos'); setFormError('') }} type="button">Retake photo</button>
      </> : <>
        <p className="safety-confirm-copy">Only food kept in the back-of-house and never served can go to people.</p>
        <p className="safety-confirm-copy">Confirm 100% untouched, back-of-house food with known handling history. Anything uncertain goes to compost.</p>
        <button className="simple-primary" disabled={pending || selected.length === 0} onClick={() => void submit()} type="button">{pending ? 'Checking weather and safe options…' : 'Confirm and find a home'}</button>
        <button className="simple-secondary" disabled={pending} onClick={() => void (async () => {
          try {
            if (job.event_id && job.end_of_service_outcome !== 'not_sure') {
              await command('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'not_sure' })
            }
            await command('CHEF_CONFIRMED', 'chef', {
              dishes: selected,
              photo_name: photos.map((photo) => photo.name).join(', ') || 'leftover-photo',
              untouched_confirmed: false,
              handling_history_confirmed: false,
              estimated_weight_kg: Number(surplusWeightKg),
            })
          } catch (cause) {
            setFormError(cause instanceof Error ? cause.message : 'Could not route uncertain food safely.')
          }
        })()} type="button">Not sure — compost only</button>
      </>}
      {formError && <p className="simple-error" role="alert">{formError}</p>}
    </section> : null;

  const quickRescueView = <section className="quick-rescue-form">
    <div className="simple-intake-title"><p className="simple-eyebrow">NO MENU REQUIRED</p><h1>Quick rescue</h1><p>Enter the event and food details. A person confirms safety; the agent only routes eligible food.</p></div>
    <div className="quick-rescue-fields">
      <label>Event and venue<input value={quickDetails.eventName} onChange={(event) => setQuickDetails({ ...quickDetails, eventName: event.target.value })} placeholder="Small gathering · Community hall" /></label>
      <label>PIC contact / mobile<input value={quickDetails.contact} onChange={(event) => setQuickDetails({ ...quickDetails, contact: event.target.value })} placeholder="Name · mobile number" /></label>
      <label>Pickup address<input value={quickDetails.pickupLocation} onChange={(event) => setQuickDetails({ ...quickDetails, pickupLocation: event.target.value })} /></label>
      <button className="simple-secondary" onClick={captureQuickLocation} type="button"><MapPin size={16} />Use device location</button>
      {pickupCoordinates && <small className="location-status">Coordinates captured: {pickupCoordinates.latitude.toFixed(5)}, {pickupCoordinates.longitude.toFixed(5)}</small>}
      {locationStatus && <small className="location-status" role="status">{locationStatus}</small>}
      <input ref={quickPhotoInput} accept="image/*" capture="environment" className="visually-hidden" multiple onChange={(event) => {
        const selectedPhotos = Array.from(event.currentTarget.files ?? [])
        setQuickPhotos((current) => [...current, ...selectedPhotos].slice(0, 3))
        event.currentTarget.value = ''
      }} type="file" />
      <button className="simple-secondary" disabled={quickPhotos.length >= 3} onClick={() => quickPhotoInput.current?.click()} type="button"><Camera size={16} />{quickPhotos.length ? `Add food photo (${quickPhotos.length}/3)` : 'Add food photo'}</button>
      {quickPhotos.length > 0 && <small className="location-status">{quickPhotos.map((photo) => photo.name).join(' · ')}</small>}
      <label className="quick-food-description">Food details · type or voice<textarea rows={2} placeholder="For example: three untouched trays of biryani, kept hot in the kitchen" value={quickDetails.foodDescription} onChange={(event) => setQuickDetails({ ...quickDetails, foodDescription: event.target.value })} /></label>
      <button className="simple-secondary" onClick={() => listening ? recognition.current?.stop() : startVoiceNote((transcript) => setQuickDetails((current) => ({ ...current, foodDescription: `${current.foodDescription} ${transcript}`.trim() })))} type="button"><Mic size={16} />{listening ? 'Stop voice note' : 'Add voice note'}</button>
      <label>Approximate total weight (kg)<input inputMode="decimal" min="0.1" step="0.1" type="number" value={surplusWeightKg} onChange={(event) => setSurplusWeightKg(event.target.value)} /></label>
    </div>
    <div className="quick-safety-checks">
      <label><input checked={quickDetails.untouched} onChange={(event) => setQuickDetails({ ...quickDetails, untouched: event.target.checked })} type="checkbox" />I confirm this food is untouched and never served</label>
      <label><input checked={quickDetails.handlingKnown} onChange={(event) => setQuickDetails({ ...quickDetails, handlingKnown: event.target.checked })} type="checkbox" />I know the food’s handling and temperature history</label>
    </div>
    <p className="simple-hint">If either safety confirmation is not true, the system routes the food away from people.</p>
    <button className="simple-primary" disabled={pending} onClick={() => void submitQuickRescue()} type="button"><Route size={17} />{pending ? 'Starting…' : 'Start rescue ladder'}</button>
    {formError && <p className="simple-error" role="alert">{formError}</p>}
  </section>

  return <main className="simple-main start-view">
    <div className="frontline-tools">
      {selectedEvent && !managerMode && <span className="event-context">Menu loaded · {selectedEvent.name}</span>}
      <a className="simple-text-button admin-mode-button" href="/">{quickMode ? '← Events' : <><Settings size={16} />Event setup</>}</a>
    </div>
    {quickMode ? quickRescueView : managerMode ? managerView : step === 'check' ? verifyView : quickView}
  </main>
}

function getEarlierAttempts(job: DemoJob) {
  return Object.values(job.rungs).flatMap((rung) => rung.attempts
    .filter((attempt) => attempt.state === 'declined')
    .map((attempt) => `${attempt.recipient} said no${attempt.reason ? ` (${attempt.reason})` : ''}`))
}

function Journey({ job }: { job: DemoJob }) {
  const labels = ['Asking', 'Pickup', 'Delivered']
  const current = job.status === 'PICKED_UP' ? 2 : job.status === 'ACCEPTED' ? 1 : job.status === 'SEALED' ? 3 : 0
  return <ol className="simple-journey" aria-label="Rescue progress">{labels.map((label, index) => <li className={index < current ? 'complete' : index === current ? 'current' : ''} key={label}>
    <span aria-hidden="true">{index < current ? '✓' : index + 1}</span><strong>{label}</strong>
  </li>)}</ol>
}

function ChecksPanel({ job }: { job: DemoJob }) {
  const has = (eventType: string) => job.events.some((event) => event.type === eventType)
  const checks = [
    ['Kitchen confirmed untouched status', job.untouched_confirmed],
    ['A recipient accepted', ['ACCEPTED', 'PICKED_UP', 'SEALED'].includes(job.status) && getOutcome(job) === 'delivered'],
    ['Pickup recorded', has('PICKUP_CONFIRMED')],
    ['Handover confirmed', has('DELIVERY_CONFIRMED')],
    ['Record sealed', has('AUDIT_SEALED')],
  ] as const
  return <section className="details-content"><h3>Checks</h3><ul className="details-checks">{checks.map(([label, complete]) => <li key={label}><span aria-hidden="true">{complete ? '✓' : '○'}</span><span>{label}</span><strong>{complete ? 'Done' : 'Not yet'}</strong></li>)}</ul></section>
}

function TimelinePanel({ events }: { events: JobEvent[] }) {
  const timeline = events.filter((event, index) => !isDuplicateEvent(event, index, events))
  return <section className="details-content"><h3>Timeline</h3><ol className="details-timeline">{[...timeline].reverse().map((event) => <li key={`${event.id}-${event.seq}`}>
    <time dateTime={event.ts}>{new Date(event.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
    <span>{event.summary}</span>{event.simulated && <small className="simple-simulated">SIMULATED</small>}
  </li>)}</ol></section>
}

function RecordPanel({ job }: { job: DemoJob }) {
  const audit = job.audit
  const partnerRequests = job.events.filter((event) => {
    const name = event.payload.name
    return event.type === 'TOOL_CALL' && (name === 'request_compost_booking' || name === 'submit_food_bank_request')
  })
  return <section className="details-content"><h3>Record</h3>
    <div className="simple-impact-grid">
      <div><strong>{audit.total_weight_kg} kg</strong><span>Estimated weight</span></div>
      <div><strong>{Math.round(audit.total_weight_kg / 0.4)}</strong><span>Estimated meals · 0.4 kg per meal</span></div>
      <div><strong>{audit.estimated_co2e_kg} kg</strong><span>Estimated CO₂e</span></div>
    </div>
    <p>CO₂e factor: {audit.co2e_estimate_factor_kg_per_kg} kg per kg of surplus. Estimate, not a measured result.</p>
    <p>Agent model usage: {job.token_usage?.calls ?? 0} calls · {job.token_usage?.prompt_tokens ?? 0} input tokens · {job.token_usage?.output_tokens ?? 0} output tokens.</p>
    <div className={`simple-integrity ${audit.hash_chain_verified ? 'verified' : 'invalid'}`}><strong>{audit.hash_chain_verified ? 'Tamper-evident record' : 'Record verification failed'}</strong><span>{audit.hash_chain_verified ? 'Event links verified' : 'The event links could not be verified'}</span></div>
    {partnerRequests.map((event) => {
      const inputs = event.payload.inputs as Record<string, unknown> | undefined
      const label = event.payload.name === 'request_compost_booking' ? 'Compost collection' : 'Food Bank request'
      const summary = event.payload.name === 'request_compost_booking'
        ? `Collection request for ${String(inputs?.weight_kg ?? 'the estimated')} kg of food. ${String(inputs?.reason ?? '')}`.trim()
        : `Request prepared for ${Array.isArray(inputs?.items) ? inputs.items.join(', ') : 'confirmed menu items'}.`
      return <div className="tool-call-detail partner-request-summary" key={event.id}>
        <strong>{label}</strong><p>{summary}</p><small className="simple-simulated">SIMULATED PARTNER</small>
      </div>
    })}
    <a className="simple-secondary simple-download" href={`${getApiBase()}/api/demo/audit/${encodeURIComponent(job.batch_id)}/pdf`}>Download record</a>
  </section>
}

const toolTitles: Record<string, string> = {
  parse_menu: 'Read the saved menu',
  build_event_card: 'Load event details',
  analyze_leftover_photo: 'Check leftover photos',
  compare_to_menu: 'Match dishes to the menu',
  get_weather: 'Check local conditions',
  compute_safe_window: 'Set the safe time window',
  rank_recipients: 'Choose eligible recipients',
  estimate_eta: 'Estimate pickup time',
  send_offer: 'Send a food offer',
  replan: 'Choose the next safe option',
  generate_handover_codes: 'Prepare secure handover codes',
  record_handover: 'Record custody handover',
  escalate_to_human: 'Alert a human',
  request_compost_booking: 'Request compost collection (booking)',
  submit_food_bank_request: 'Prepare Food Bank request',
  seal_audit_record: 'Seal the event record',
  calculate_impact: 'Estimate meals and impact',
  // v2.1 new tools
  check_transport_requirements: 'Check transport eligibility',
  confirm_transport: 'Record transport confirmation',
  split_allocation: 'Split allocation for capacity',
  compute_residual: 'Compute residual quantity',
}

function agentStepTitle(event: JobEvent) {
  if (event.type === 'POLICY_BLOCK') return 'Safety check stopped an action'
  if (event.type === 'FALLBACK') return 'Use the safe fallback plan'
  const toolName = String(event.payload.name ?? '')
  return toolTitles[toolName] ?? event.summary
}

function agentStepSummary(event: JobEvent) {
  if (event.type === 'POLICY_BLOCK' || event.type === 'FALLBACK') {
    return String(event.payload.reason ?? event.payload.rationale ?? event.summary)
  }
  const name = String(event.payload.name ?? '')
  const output = event.payload.outputs as Record<string, unknown> | undefined
  if (name === 'get_weather' && output?.available === false) return String(output.message ?? 'Live weather unavailable; no reading was assumed.')
  if (name === 'get_weather' && typeof output?.temperature_c === 'number') {
    return `Live weather: ${output.conditions ?? 'Conditions checked'}, ${output.temperature_c}°C (feels like ${output.apparent_temperature_c ?? output.temperature_c}°C), humidity ${output.relative_humidity_percent ?? '—'}%. Safety timing remains deterministic.`
  }
  if (name === 'compute_safe_window' && typeof output?.remaining_minutes === 'number') return `Safe window calculated: ${output.remaining_minutes} minutes, using deterministic rules.`
  if (name === 'estimate_eta' && typeof output?.minutes === 'number') return `Pickup estimate: about ${Math.round(output.minutes)} minutes (${String(output.method ?? 'route estimate')}).`
  if (name === 'send_offer') return `Offer sent to ${String(output?.recipient ?? 'the next eligible partner')}. Waiting for their response.`
  if (name === 'generate_handover_codes') return 'Pickup QR prepared. The delivery PIN is available only on the signed-in recipient screen.'
  if (name === 'record_handover') return `Recorded ${String((event.payload.inputs as Record<string, unknown> | undefined)?.stage ?? 'handover')} custody details.`
  if (name === 'rank_recipients') return 'Ranked eligible recipients using the deterministic rescue policy.'
  if (name === 'replan') return 'Re-checked the next safe destination after the previous response.'
  if (name === 'request_compost_booking') return 'Fallback compost collection request created (simulated).'
  if (name === 'submit_food_bank_request') return 'Prepared the simulated Food Bank request.'
  if (name === 'seal_audit_record') return 'The tamper-evident audit record is sealed.'
  if (name === 'calculate_impact' && typeof output?.meals_estimate === 'number') return `Impact estimate recorded: about ${output.meals_estimate} meals.`
  return String(event.payload.rationale ?? event.summary)
}

function AllocationPanel({ job }: { job: DemoJob }) {
  const allocs = job.allocations ?? []
  if (!allocs.length) return <section className="details-content"><h3>Allocations</h3><p className="simple-hint">No allocations yet — created after partial or full acceptance.</p></section>
  return <section className="details-content"><h3>Allocations</h3>
    <ul className="details-checks" style={{ gap: '0.75rem' }}>
      {allocs.map((alloc) => <li key={alloc.id} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.2rem' }}>
        <strong>{alloc.recipient_name || alloc.recipient_id}</strong>
        <span>{(alloc.items.map((i) => i.dish_id).join(', ')) || '(all items)'} · {alloc.total_qty_kg} kg</span>
        <span style={{ fontSize: '0.78rem', color: 'var(--color-muted, #888)' }}>
          {alloc.transport_mode.replace('_', ' ')}
          {alloc.logistics_provider ? ` · ${alloc.logistics_provider}` : ''}
          {alloc.eta_min != null ? ` · ETA ${alloc.eta_min} min` : ''}
          {alloc.temp_controlled_confirmed != null ? ` · Temp-ctrl: ${alloc.temp_controlled_confirmed ? 'Yes ✓' : 'No ✗'}` : ''}
        </span>
        <span className={`status-pill status-${alloc.status.toLowerCase()}`}>{alloc.status}</span>
        {alloc.recipient_id === 'recipient-compost' && <small style={{ fontSize: '0.74rem', color: 'var(--color-muted, #888)' }}>Booking — next available slot (not time-raced)</small>}
      </li>)}
    </ul>
  </section>
}

function ProcessLadder({ job }: { job: DemoJob }) {
    const has = (types: string[]) => job.events.some((event) => types.includes(event.type))
    const responseFrom = (matcher: RegExp) => job.events.some((event) =>
      ['OFFER_ACCEPTED', 'OFFER_PARTIALLY_ACCEPTED', 'OFFER_DECLINED'].includes(event.type)
      && matcher.test(String(event.payload.recipient ?? '')),
    )
    const sealed = job.status === 'SEALED' || has(['AUDIT_SEALED'])
    const noSurplus = job.outcome === 'no_surplus'
    const chefDone = has(['CHEF_CONFIRMED', 'SURPLUS_CONFIRMED']) || noSurplus
    const charityChosen = job.selected_recipient.toLowerCase().includes('charity')
    const compostStarted = job.status === 'COMPOST_REQUESTED' || has(['COMPOST_REQUESTED'])
    const compostDone = has(['COMPOST_CONFIRMED'])
    const humanStarted = has(['ESCALATED', 'HUMAN_TAKEOVER'])
    const humanDone = job.status === 'HUMAN_TAKEOVER' || has(['HUMAN_TAKEOVER'])
    const activeStage = humanStarted && !humanDone ? 7
      : job.status === 'DRAFT'
      ? job.event_id ? 2 : 0
      : job.status === 'OFFERING' ? (job.current_tier === 2 ? 4 : 3)
        : ['ACCEPTED', 'PICKED_UP'].includes(job.status) ? 5
          : job.status === 'COMPOST_REQUESTED' ? 6
            : job.status === 'HUMAN_TAKEOVER' ? 7
              : job.status === 'SEALED' ? 8 : 2
    const stages = [
      { label: 'Event menu', detail: 'Menu saved and selected', done: Boolean(job.event_id), needed: true },
      { label: 'Heads-up', detail: job.heads_up_sent ? 'Estimate sent to Food Bank' : 'Optional before service', done: Boolean(job.heads_up_sent) || noSurplus, needed: Boolean(job.heads_up_sent) },
      { label: 'Chef confirmation', detail: noSurplus ? 'No surplus; slot released' : chefDone ? `${job.estimated_weight_kg} kg confirmed` : job.end_of_service_outcome ? 'Awaiting photo review and confirmation' : 'End-of-service check pending', done: chefDone, needed: true },
      { label: 'Food Bank', detail: responseFrom(/food bank/i) ? 'Response recorded' : job.current_tier === 1 ? 'Offer sent; waiting for response' : 'First recipient rung', done: responseFrom(/food bank/i), needed: !noSurplus },
      { label: 'Charity', detail: responseFrom(/charity/i) ? 'Response recorded' : job.current_tier === 2 ? 'Offer sent; waiting for response' : 'Used if Food Bank declines', done: responseFrom(/charity/i), needed: charityChosen || job.current_tier === 2 || responseFrom(/charity/i) },
      { label: 'Pickup and delivery', detail: has(['DELIVERY_CONFIRMED']) ? 'Handover complete' : has(['PICKUP_CONFIRMED']) ? 'Picked up; awaiting delivery' : 'After a recipient accepts', done: has(['DELIVERY_CONFIRMED']), needed: has(['COLLECTION_DISPATCHED', 'PICKUP_CONFIRMED', 'DELIVERY_CONFIRMED']) || ['ACCEPTED', 'PICKED_UP'].includes(job.status) },
      { label: 'Compost', detail: compostDone ? 'Collection confirmed' : compostStarted ? job.compost_scheduled_at ? `Scheduled ${new Date(job.compost_scheduled_at).toLocaleString()}` : job.compost_booking_status === 'accepted' ? 'Accepted; awaiting scheduled time' : 'Booking requested; awaiting acceptance' : 'Last-resort booking', done: compostDone, needed: compostStarted },
      { label: 'Person', detail: humanDone ? 'Human takeover recorded' : humanStarted ? 'Alert raised; takeover available' : 'Escalation rung', done: humanDone, needed: humanStarted },
      { label: 'Hotel record', detail: sealed ? 'Record sealed' : 'Sealed when the route completes', done: sealed, needed: true },
    ]
    return <section aria-label="Full process ladder" className="process-ladder-panel">
      <h2>Full process</h2>
      <ol className="process-ladder">{stages.map((stage, index) => {
        const state = stage.done ? 'done'
          : index === activeStage ? 'current'
            : !stage.needed && sealed ? 'not-needed'
              : index < activeStage ? 'not-needed' : 'waiting'
        return <li className={`process-ladder-step process-${state}`} key={stage.label}>
          <span aria-hidden="true" className="process-marker">{state === 'done' ? '✓' : state === 'not-needed' ? '–' : index + 1}</span>
          <div><strong>{stage.label}</strong><small>{stage.detail}</small></div>
          <span className="process-state-label">{state === 'done' ? 'Done' : state === 'current' ? 'Now' : state === 'not-needed' ? 'Not needed' : 'Waiting'}</span>
        </li>
      })}</ol>
    </section>
  }

function DetailsDrawer({ job, onClose }: { job: DemoJob; onClose: () => void }) {
  const [tab, setTab] = useState<'Timeline' | 'Checks' | 'Record' | 'Allocations'>('Timeline')
  const hasAllocs = (job.allocations?.length ?? 0) > 0
  return <div className="simple-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <aside aria-label="Details" aria-modal="true" className="simple-drawer" role="dialog">
      <div className="simple-drawer-heading"><h2>Details</h2><button aria-label="Close details" className="simple-close" onClick={onClose} type="button">×</button></div>
      <div aria-label="Details sections" className="simple-tabs" role="tablist">
        {(['Timeline', 'Checks', 'Record', 'Allocations'] as const).map((value) => <button aria-selected={tab === value} id={`details-tab-${value.toLowerCase()}`} key={value} onClick={() => setTab(value)} role="tab" type="button">{value}{value === 'Allocations' && hasAllocs ? ` (${job.allocations!.length})` : ''}</button>)}
      </div>
      <div aria-labelledby={`details-tab-${tab.toLowerCase()}`} role="tabpanel">
        {tab === 'Timeline' ? <TimelinePanel events={job.events} /> : tab === 'Checks' ? <ChecksPanel job={job} /> : tab === 'Allocations' ? <AllocationPanel job={job} /> : <RecordPanel job={job} />}
      </div>
    </aside>
  </div>
}

function DemoControls({ job, onClose }: { job: DemoJob; onClose: () => void }) {
  const { command, pending } = useJobSync()
  const [showQr, setShowQr] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const reset = () => {
    if (window.confirm('Start a new rescue job? The current demo job will be reset.')) {
      void command('JOB_RESET', 'organiser')
      onClose()
    }
  }
  return <div className="simple-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <aside aria-label="Demo controls" aria-modal="true" className="simple-drawer compact-drawer" role="dialog">
      <div className="simple-drawer-heading"><h2>Demo controls</h2><button aria-label="Close demo controls" className="simple-close" onClick={onClose} type="button">×</button></div>
      <section className="simple-control-section"><h3>Pick a story</h3><div className="simple-story-list">
        {Object.entries(scenarioLabels).map(([value, label]) => <button aria-pressed={job.scenario === value} className="simple-story" disabled={pending || job.status !== 'DRAFT'} key={value} onClick={() => void command('SCENARIO_SELECTED', 'organiser', { scenario: value })} type="button">{label}</button>)}
      </div></section>
      <section className="simple-control-section"><h3>Speed</h3><div className="simple-speed-controls">
        {[1, 60].map((speed) => <button aria-pressed={job.clock_speed === speed} className="simple-story" disabled={pending} key={speed} onClick={() => void command('DEMO_CLOCK_CHANGED', 'organiser', { speed })} type="button">{speed === 1 ? 'Real time' : '60x sped up'}</button>)}
      </div></section>
      <section className="simple-control-section"><h3>Other screens</h3><PortalLinks showQr={showQr} />
        <label className="simple-qr-toggle"><input checked={showQr} onChange={(event) => setShowQr(event.target.checked)} type="checkbox" />Show QR codes</label>
      </section>
      <div className="simple-reset-menu">
        <button aria-expanded={menuOpen} className="simple-secondary" onClick={() => setMenuOpen((open) => !open)} type="button">…</button>
        {menuOpen && <button className="simple-story" disabled={pending} onClick={reset} type="button">Reset job</button>}
      </div>
    </aside>
  </div>
}

function WorkingView({ job }: { job: DemoJob }) {
  const { command, pending } = useJobSync()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [compostCredentials, setCompostCredentials] = useState<{ batchId: string; code?: string; error?: string } | null>(null)
  const [recipientCredentials, setRecipientCredentials] = useState<{ batchId: string; code?: string; error?: string } | null>(null)
  const compostRequested = job.status === 'COMPOST_REQUESTED'
  const handoverReady = ['ACCEPTED', 'PICKED_UP'].includes(job.status)
  useEffect(() => {
    if (!compostRequested) return
    let active = true
    getCompostVerificationCode(job.batch_id).then((result) => {
      if (active) setCompostCredentials({ batchId: job.batch_id, code: result.verification_code })
    }).catch((cause: unknown) => {
      if (active) setCompostCredentials({
        batchId: job.batch_id,
        error: cause instanceof Error ? cause.message : 'Could not load the compost collection code.',
      })
    })
    return () => { active = false }
  }, [compostRequested, job.batch_id])
  useEffect(() => {
    if (!handoverReady) return
    let active = true
    getRecipientHandoverDetails(job.batch_id).then((result) => {
      if (active) setRecipientCredentials({ batchId: job.batch_id, code: result.pickup_code })
    }).catch((cause: unknown) => {
      if (active) setRecipientCredentials({
        batchId: job.batch_id,
        error: cause instanceof Error ? cause.message : 'Could not load the driver pickup code.',
      })
    })
    return () => { active = false }
  }, [handoverReady, job.batch_id])
  const compostCredential = compostCredentials?.batchId === job.batch_id ? compostCredentials : null
  const recipientCredential = recipientCredentials?.batchId === job.batch_id ? recipientCredentials : null
  const remaining = useRemaining(job)
  const latest = [...job.events].reverse().find((event) => event.type !== 'SCENARIO_SELECTED')
  const earlier = getEarlierAttempts(job)
  const escalation = job.events.some((event) => event.type === 'ESCALATED')
  const isTakingOver = job.status === 'HUMAN_TAKEOVER'
  const journeyJob = isTakingOver ? { ...job, status: 'OFFERING' } : job
  const agentEvents = job.events.filter((event) => ['TOOL_CALL', 'PLAN_STEP', 'POLICY_BLOCK', 'FALLBACK'].includes(event.type))
  const weatherEvent = [...agentEvents].reverse().find((event) => event.type === 'TOOL_CALL' && event.payload.name === 'get_weather')
  const weatherOutput = weatherEvent?.payload.outputs as Record<string, unknown> | undefined
  // v2.1: allocations and residual
  const allocations = job.allocations ?? []
  const humanAllocs = allocations.filter((a) => a.recipient_id !== 'recipient-compost')
  const compostAlloc = allocations.find((a) => a.recipient_id === 'recipient-compost')
  const residualItems = job.residual_items ?? []
  const externalTracking = job.external_tracking ?? []
  return <main className="simple-main working-view">
    <IntakeStepper active="Place" />
    <section className="working-hero">
      <p className="simple-eyebrow">RESCUE IN PROGRESS</p>
      <h1>Finding a home for {job.estimated_weight_kg} kg of food</h1>
      <strong className={`simple-countdown${remaining <= 900 ? ' urgent' : ''}`} aria-label={`${formatClock(remaining)} time left`}>{formatClock(remaining)}</strong>
      <p className="countdown-caption">Time left to place it safely</p>
    </section>
    <Journey job={journeyJob} />
    <section aria-label="Pickup location" className="pickup-location-status">
      <div><strong>Pickup location</strong><span>Shown to simulated collection partners</span></div>
      <p>{job.pickup_location || job.venue_name}{job.pickup_location_coordinates
        ? ` · ${job.pickup_location_coordinates.latitude.toFixed(5)}, ${job.pickup_location_coordinates.longitude.toFixed(5)} · coordinates unverified`
        : ' · address only'}</p>
    </section>
    <section aria-label="Weather check" className={`weather-status${weatherEvent ? ' weather-status-checked' : ''}`}>
      <div><strong>Weather</strong><span>Context only; it never changes the safe window.</span></div>
      {!weatherEvent ? <p role="status">
        {['CONFIRMED', 'OFFERING', 'ACCEPTED', 'PICKED_UP'].includes(job.status)
          ? 'Checking live weather for this pickup location…'
          : 'Not checked yet. It runs after chef confirmation.'}
      </p>
        : weatherOutput?.available === false ? <p role="status">{String(weatherOutput.message ?? 'Live conditions unavailable. No weather value was assumed.')}</p>
          : typeof weatherOutput?.temperature_c === 'number' ? <p role="status">
            Checked: {String(weatherOutput.conditions ?? 'Conditions available')}, {weatherOutput.temperature_c}°C
            {weatherOutput.apparent_temperature_c != null ? ` (feels like ${weatherOutput.apparent_temperature_c}°C)` : ''}
            {weatherOutput.relative_humidity_percent != null ? ` · humidity ${weatherOutput.relative_humidity_percent}%` : ''}
            {weatherOutput.precipitation_mm != null ? ` · precipitation ${weatherOutput.precipitation_mm} mm` : ''}
            {weatherOutput.wind_speed_kmh != null ? ` · wind ${weatherOutput.wind_speed_kmh} km/h` : ''}
            {weatherOutput.source ? ` · ${String(weatherOutput.source)}` : ''}
            {weatherOutput.checked_at ? ` · checked ${new Date(String(weatherOutput.checked_at)).toLocaleString()}` : ''}
          </p> : <p role="status">Weather check completed; no live reading was returned.</p>}
    </section>
    <ProcessLadder job={job} />
    <section className="external-tracking-panel" aria-label="Accepted service locations">
      <div className="external-tracking-heading"><strong>Accepted & tracking</strong><span>SIMULATED</span></div>
      {externalTracking.length ? [...externalTracking].reverse().map((item) => {
        const Icon = item.service === 'compost' ? Recycle : item.service === 'logistics' ? Truck : item.service === 'charity' ? HeartHandshake : Landmark
        const pickupMap = `https://maps.google.com/?q=${encodeURIComponent(item.pickup_location)}`
        const destinationMap = `https://maps.google.com/?q=${encodeURIComponent(item.destination_location)}`
        return <article className="external-tracking-item" key={item.service}>
          <Icon size={18} aria-hidden="true" />
          <div><strong>{item.name}</strong><small>{item.status === 'scheduled' ? `Scheduled ${item.scheduled_at ? new Date(item.scheduled_at).toLocaleString() : ''}` : item.status}</small></div>
          <div className="tracking-route"><a href={pickupMap} rel="noreferrer" target="_blank"><MapPin size={13} />{item.pickup_location} · pickup map</a><a href={destinationMap} rel="noreferrer" target="_blank">→ {item.destination_location} · destination map</a></div>
          {item.eta_min != null && <small className="tracking-eta">ETA {item.eta_min} min</small>}
          {item.estimated_pickup_at && <small className="tracking-eta">Estimated pickup {new Date(item.estimated_pickup_at).toLocaleString()}</small>}
        </article>
      }) : <p className="tracking-empty">No partner request yet. A location and response will appear here when the ladder sends an offer.</p>}
      {(() => {
        const history = job.events.filter((event) => [
          'OFFER_SENT', 'OFFER_ACCEPTED', 'OFFER_DECLINED', 'REPLAN',
          'COLLECTION_DISPATCHED', 'RESCUE_PLAN_CANCELLED', 'COMPOST_REQUESTED',
        ].includes(event.type)).slice(-8).reverse()
        return history.length > 0 && <ol aria-label="Rescue plan history" className="rescue-plan-history">
          {history.map((event) => <li key={`${event.id}-${event.seq}`}>
            <time dateTime={event.ts}>{new Date(event.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
            <span>{String(event.payload.message ?? event.payload.reason ?? event.summary)}</span>
          </li>)}
        </ol>
      })()}
    </section>
    {/* v2.1: Allocation chips */}
    {humanAllocs.length > 0 && <section className="allocation-chips" aria-label="Allocations">
      {humanAllocs.map((alloc) => <div className={`allocation-chip allocation-chip-${alloc.status.toLowerCase()}`} key={alloc.id}>
        <strong>{alloc.recipient_name}</strong>
        <span>{alloc.items.map((i) => i.dish_id).join(', ') || '(all items)'} · {alloc.total_qty_kg} kg</span>
        {alloc.eta_min != null && <small>ETA {alloc.eta_min} min{alloc.temp_controlled_confirmed ? ' · 🌡 Temp-ctrl ✓' : ''}</small>}
        <span className={`status-pill status-${alloc.status.toLowerCase()}`}>{alloc.status}</span>
      </div>)}
      {compostAlloc && <div className="allocation-chip allocation-chip-compost" key={compostAlloc.id}>
        <strong>Compost partner (simulated)</strong>
        <span>{compostAlloc.items.map((i) => i.dish_id).join(', ')} · {compostAlloc.total_qty_kg} kg</span>
        <small>Booking — next available slot</small>
        <span className="status-pill status-offered">BOOKING</span>
      </div>}
      {residualItems.length > 0 && <p className="residual-line">Remaining: {residualItems.join(', ')} → Compost (booking)</p>}
    </section>}
    <section className="simple-current-status" aria-live="polite">
      <p><strong>Now:</strong> {isTakingOver ? 'A person has taken over this rescue.' : latest?.summary ?? 'Finding a safe home for this food.'}</p>
      {earlier.length > 0 && <p><strong>Earlier:</strong> {earlier.join(' · ')}</p>}
      {compostRequested && <div className="console-verification-code" aria-label="Compost collection verification">
        <strong>Compost collection code</strong>
        {job.compost_booking_status === 'accepted' && <small>Compost booking accepted by simulated partner.</small>}
        {job.compost_scheduled_at && <small>Collection scheduled: {new Date(job.compost_scheduled_at).toLocaleString()}</small>}
        {compostCredential?.code ? <><span>{compostCredential.code}</span><small>Share this one-time code with the compost service to confirm collection.</small></> : <p role="status">{compostCredential?.error || 'Loading the one-time collection code…'}</p>}
      </div>}
      {handoverReady && <div className="console-verification-code recipient-verification-code" aria-label="Driver pickup code">
        <strong>Driver pickup code</strong>
        {recipientCredential?.code ? <><span>{recipientCredential.code}</span><small>Share with the assigned simulated driver.</small></> : <p role="status">{recipientCredential?.error || 'Loading the one-time pickup code…'}</p>}
      </div>}
    </section>
    <section className="agent-action-list" aria-label="Agent progress">
      <h2>What the agent is doing</h2>
      {agentEvents.length > 0 ? <ol className="agent-progress-list">{agentEvents.slice(-5).map((event, index, recentEvents) => {
        const latestStep = index === recentEvents.length - 1
        const waitingForPartner = latestStep && job.status === 'OFFERING' && event.payload.name === 'send_offer'
        const toolName = String(event.payload.name ?? event.type.toLowerCase())
        const duration = event.payload.duration_ms
        return <li className={latestStep ? 'agent-progress-current' : 'agent-progress-done'} key={`${event.id}-${event.seq}`}>
          <span aria-hidden="true" className="agent-progress-icon">{event.type === 'POLICY_BLOCK' ? '!' : latestStep && !waitingForPartner ? '›' : '✓'}</span>
          <div><strong>{agentStepTitle(event)}</strong><p>{agentStepSummary(event)}</p>
            {waitingForPartner && <small>Waiting for partner response</small>}
            <small className="agent-step-meta"><code>{toolName}</code> · {typeof duration === 'number' ? `${duration} ms` : 'deterministic step'}</small>
            {event.simulated && <small className="simple-simulated">SIMULATED</small>}
          </div>
        </li>
      })}</ol> : <p>Preparing the event and checking safe options.</p>}
      <p className="agent-panel-footnote">Latest actions, not a technical log.</p>
    </section>
    <p className="simple-fallback">If nobody can take it: Food Bank, then compost (booking — not time-raced), then a person steps in.</p>
    {escalation && !['SEALED', 'COMPOST_REQUESTED', 'HUMAN_TAKEOVER'].includes(job.status) && <section className="simple-alert"><span>A person has been alerted</span><button className="simple-primary" disabled={pending} onClick={() => void command('HUMAN_TAKEOVER', 'organiser', { reason: 'Escalation threshold reached' })} type="button">Take over</button></section>}
    <button className="simple-secondary details-button" onClick={() => setDrawerOpen(true)} type="button">Details</button>
    {drawerOpen && <DetailsDrawer job={job} onClose={() => setDrawerOpen(false)} />}
  </main>
}

function DoneView({ job, onStartAnother }: { job: DemoJob; onStartAnother: () => void }) {
  const outcome = getOutcome(job)
  const delivered = outcome === 'delivered'
  const allocations = job.allocations ?? []
  const humanAllocs = allocations.filter((a) => a.recipient_id !== 'recipient-compost')
  const compostAlloc = allocations.find((a) => a.recipient_id === 'recipient-compost')
  return <main className="simple-main done-view">
    <section className="done-card">
      <span aria-hidden="true" className="done-check">{delivered ? '✓' : outcome === 'compost' ? '♻' : '✓'}</span>
      {delivered ? <>
        <p className="simple-eyebrow">DONE</p>
        <h1>{job.estimated_weight_kg} kg reached people tonight</h1>
        <p className="done-meals">estimate: about {Math.round(job.estimated_weight_kg / 0.4)} meals</p>
        {humanAllocs.length > 1 && <p className="done-meals" style={{ fontSize: '0.9rem' }}>{humanAllocs.length} allocations delivered</p>}
        {compostAlloc && <p className="done-meals" style={{ fontSize: '0.85rem' }}>Residual ({compostAlloc.total_qty_kg} kg) → Compost partner (simulated) booking</p>}
      </> : outcome === 'compost' ? <>
        <p className="simple-eyebrow">DONE</p>
        <h1>Composted. No safe home was found in time. Record saved.</h1>
        <p className="done-meals" style={{ fontSize: '0.85rem' }}>Compost partner (simulated) booking — record sealed.</p>
      </> : outcome === 'no_surplus' ? <>
        <p className="simple-eyebrow">DONE</p>
        <h1>No surplus remained. The standby slot was released and the hotel record was saved.</h1>
      </> : <>
        <p className="simple-eyebrow">DONE</p>
        <h1>A person stepped in to handle this rescue.</h1>
      </>}
      <div className="done-actions">
        <a className="simple-secondary" href={`${getApiBase()}/api/demo/audit/${encodeURIComponent(job.batch_id)}/pdf`}>Download record</a>
        <button className="simple-primary" onClick={onStartAnother} type="button">Start another</button>
      </div>
    </section>
  </main>
}

function LoadingError({ loading, error, reconnecting, refresh }: { loading: boolean; error: string; reconnecting: boolean; refresh: () => Promise<void> }) {
  if (loading) return <main className="state-screen" aria-live="polite">Loading the rescue…</main>
  if (error && !reconnecting) return <main className="state-screen"><p role="alert">{error}</p><button className="simple-primary" onClick={() => void refresh()}>Retry</button></main>
  return null
}

export function ConsolePage() {
  const { job, loading, error, reconnecting, refresh } = useJobSync()
  if (loading) return <LoadingError loading={loading} error={error} reconnecting={reconnecting} refresh={refresh} />
  if (!job) return <main className="state-screen" aria-live="polite"><span role="alert">{error || (reconnecting ? 'Reconnecting to the rescue…' : 'No active rescue job.')}</span><button className="simple-primary" onClick={() => void refresh()}>Retry</button></main>
  return <ConsoleReady job={job} reconnecting={reconnecting} error={error} />
}

function ConsoleReady({ job, reconnecting, error }: { job: DemoJob; reconnecting: boolean; error: string }) {
  const { command } = useJobSync()
  const [demoOpen, setDemoOpen] = useState(false)
  const state = getConsoleState(job)
  return <div className="simple-console">
    <ConsoleHeader job={job} reconnecting={reconnecting} onDemo={() => setDemoOpen(true)} />
    {error && <p className="simple-global-error" role="status">{error}</p>}
    {state === 'start' ? <StartView job={job} />
      : state === 'done' ? <DoneView job={job} onStartAnother={() => {
        if (window.confirm('Start a new rescue job?')) void command('JOB_RESET', 'organiser')
      }} />
        : <WorkingView job={job} />}
    {demoOpen && <DemoControls job={job} onClose={() => setDemoOpen(false)} />}
  </div>
}
