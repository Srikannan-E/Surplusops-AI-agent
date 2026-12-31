import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJobSync } from '../lib/useJobSync'
import type { DemoJob, JobEvent } from '../types'
import { ConsolePage } from './ConsolePage'
import { CharityPortalPage, ComposterPortalPage, DriverPortalPage, FoodBankPortalPage, RecipientPortalPage } from './Portals'
import { EventHubPage } from './EventHubPage'
import { ChefIntakePage } from './ChefIntakePage'
import { MemoryRouter } from 'react-router-dom'
import { portalCapabilitiesUpdatedEvent, portalCapabilityStorageKey } from '../lib/api'

vi.mock('../lib/useJobSync', () => ({ useJobSync: vi.fn() }))
vi.mock('../lib/image', () => ({ compressImageFile: vi.fn(async (file: File) => file) }))
const apiMocks = vi.hoisted(() => ({
  getFoodEvents: vi.fn(),
  getJob: vi.fn(),
  selectFoodEvent: vi.fn(),
  analyzeEventLeftovers: vi.fn(),
  extractEventMenu: vi.fn(),
  describeQuickRescueFood: vi.fn(),
  createFoodEvent: vi.fn(),
  deleteFoodEvent: vi.fn(),
  getRecipientHandoverDetails: vi.fn(),
  getRecipientDeliveryPin: vi.fn(),
  getCompostVerificationCode: vi.fn(),
  updateFoodEvent: vi.fn(),
  getRecords: vi.fn(),
  getHotelRecord: vi.fn(),
  downloadJobFile: vi.fn(),
  sendPartnerReply: vi.fn(),
  sendSurpriseUpdate: vi.fn(),
}))
vi.mock('../lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/api')>(),
  ...apiMocks,
}))

const demoEvent = {
  id: 'event-demo',
  name: 'Evening banquet',
  type: 'Banquet',
  venue: 'Demo Hotel',
  location_latitude: 25.2048,
  location_longitude: 55.2708,
  start: '2026-11-16T18:00:00+04:00',
  end: '2026-11-16T22:00:00+04:00',
  guest_count: 120,
  contact: 'Demo kitchen',
  status: 'planned' as const,
  menu_items: [{
    id: 'menu-1',
    name: 'Vegetable biryani',
    category: 'Main course',
    allergens: ['Dairy'],
    halal: 'unknown' as const,
    diet_tags: ['Vegetarian'],
    planned_qty: { value: 4, unit: 'trays' },
    holding: 'hot' as const,
    serving: 'buffet' as const,
    source: 'user' as const,
    confirmed: true,
  }],
}

const makeEvent = (type: string, summary: string): JobEvent => ({
  id: 1,
  seq: 1,
  ts: new Date().toISOString(),
  actor: 'agent',
  simulated: false,
  type,
  payload: {},
  prev_hash: '',
  hash: '',
  summary,
})

function makeJob(overrides: Partial<DemoJob> = {}): DemoJob {
  const events = [makeEvent('JOB_CREATED', 'A new demo rescue job was created.')]
  return {
    batch_id: 'DEMO-TEST-1',
    status: 'DRAFT',
    venue_name: 'Demo Hotel',
    event_name: 'Banquet',
    dishes: ['Vegetable biryani', 'Grilled chicken'],
    food_summary: 'Vegetable biryani, Grilled chicken',
    photo_name: 'food.jpg',
    estimated_weight_kg: 24,
    untouched_confirmed: false,
    allergens: ['Dairy'],
    halal_status: 'verified by venue',
    pickup_location: 'Business Bay',
    remaining_safe_seconds: 3600,
    clock_speed: 1,
    clock_anchor: new Date().toISOString(),
    current_tier: 0,
    rungs: {
      '1': { label: 'Kitchens and charities', state: 'idle', attempts: [] },
      '2': { label: 'Food Bank', state: 'idle', attempts: [] },
      '3': { label: 'Compost (last resort)', state: 'idle', attempts: [] },
      '4': { label: 'A person steps in', state: 'idle', attempts: [] },
    },
    scenario: 'happy_path',
    food_bank_response: 'accept',
    charity_response: 'accept',
    selected_recipient: '',
    pickup_temperature_c: null,
    cancelled: false,
    human_takeover: false,
    events,
    audit: {
      batch_id: 'DEMO-TEST-1',
      mode: 'SIMULATED',
      events: [],
      records: [],
      total_weight_kg: 24,
      estimated_meals: 60,
      meal_estimate_assumption_kg: 0.4,
      estimated_co2e_kg: 38.4,
      co2e_estimate_factor_kg_per_kg: 2.5,
      estimate_notice: 'Estimate only',
      intake: {},
      hash_chain_verified: true,
      head_hash: 'test-hash',
    },
    server_time: new Date().toISOString(),
    ...overrides,
  }
}

function setJob(job: DemoJob, command = vi.fn().mockResolvedValue(job)) {
  vi.mocked(useJobSync).mockReturnValue({
    job,
    loading: false,
    error: '',
    reconnecting: false,
    pending: false,
    command,
    refresh: vi.fn().mockResolvedValue(undefined),
  })
  return command
}

function mockGeolocation() {
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: vi.fn((success: PositionCallback) => success({
        coords: { latitude: 25.2048, longitude: 55.2708 } as GeolocationCoordinates,
      } as GeolocationPosition)),
    },
  })
}

describe('ConsolePage three-state presentation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.getFoodEvents.mockResolvedValue([demoEvent])
    apiMocks.getRecords.mockResolvedValue([])
    apiMocks.getHotelRecord.mockResolvedValue({
      record_id: 'HR-TEST',
      job_id: 'DEMO-TEST-1',
      generated_at: '2026-11-16T22:00:00+04:00',
      template_version: '1.0',
      status: 'SEALED',
      variant: 'donation',
      simulation_mode: true,
      venue: {},
      food_summary: [{ dish: 'Vegetable biryani', confirmed_quantity_kg: 4, outcome: 'donated' }],
      confirmations: {},
      time_and_safety: {},
      donations: [],
      offers: [],
      compost: {},
      totals: {
        confirmed_kg: 4,
        donated_kg: 4,
        composted_kg: 0,
        manual_kg: 0,
        meals_estimate: 10,
        meals_per_kg: 0.4,
        co2e_kg: null,
        co2e_source: 'not calculated',
        reconciles: true,
      },
      decision_trail: [],
      timeline: [],
      integrity: { verified: true, event_count: 2 },
      disclaimer: 'Simulation record disclaimer.',
    })
    apiMocks.getJob.mockResolvedValue(makeJob({
      observations: [{ menu_item: 'Vegetable biryani', detected: true, tray_count_min: 1, tray_count_max: 2, confidence: 0.9, notes: '' }],
      approved_items: ['Vegetable biryani'],
      unmatched: [],
      compost_only: [],
    }))
    apiMocks.selectFoodEvent.mockResolvedValue(makeJob({ event_id: demoEvent.id }))
    apiMocks.describeQuickRescueFood.mockResolvedValue({
      description: 'Three trays of vegetable biryani',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    })
    apiMocks.extractEventMenu.mockResolvedValue({
      items: [{
        id: 'draft-menu-1',
        name: 'Vegetable biryani',
        category: 'Main course',
        allergens: ['Dairy'],
        halal: 'unknown',
        diet_tags: ['Vegetarian'],
        planned_qty: { value: 4, unit: 'trays' },
        holding: 'hot',
        serving: 'buffet',
        source: 'ai',
        confirmed: false,
      }],
      model: { provider: 'deterministic-fallback', fallback: true },
    })
    apiMocks.deleteFoodEvent.mockResolvedValue({ deleted: true, event_id: demoEvent.id })
    apiMocks.updateFoodEvent.mockImplementation(async (_id: string, event: typeof demoEvent) => event)
    apiMocks.createFoodEvent.mockResolvedValue(demoEvent)
    apiMocks.getRecipientHandoverDetails.mockResolvedValue({ pickup_code: '12345678', delivery_pin: '654321' })
    apiMocks.getRecipientDeliveryPin.mockResolvedValue({ delivery_pin: '654321' })
    apiMocks.getCompostVerificationCode.mockResolvedValue({ verification_code: '321654' })
    apiMocks.analyzeEventLeftovers.mockResolvedValue({
      observations: [{
        menu_item: 'Vegetable biryani',
        detected: true,
        tray_count_min: 1,
        tray_count_max: 2,
        confidence: 0.9,
        notes: '',
      }],
      unmatched: [],
      menu_items_not_seen: ['Grilled chicken'],
      approved_items: ['Vegetable biryani'],
      compost_only: [],
      model: { provider: 'deterministic-fallback', fallback: true },
    })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (window as Window & { SpeechRecognition?: unknown }).SpeechRecognition
    Reflect.deleteProperty(window, 'isSecureContext')
    window.localStorage.removeItem(portalCapabilityStorageKey('DEMO-TEST-1'))
    window.history.replaceState({}, '', '/')
  })

  it('shows the one-photo chef intake and does not display a countdown', async () => {
    setJob(makeJob())
    render(<ConsolePage />)

    expect(await screen.findByRole('heading', { name: 'Food left over?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Check food photo' })).toBeTruthy()
    expect(screen.getByText('Menu loaded · Evening banquet')).toBeTruthy()
    expect(screen.queryByText('60:00')).toBeNull()
  })

  it('starts on an event hub and offers quick rescue without a menu', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: 'Events' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Quick food plan/ })).toBeTruthy()
    expect(screen.getByText('No saved events yet')).toBeTruthy()
  })

  it('keeps an active rescue resumable without exposing its event details on Events', async () => {
    setJob(makeJob({
      status: 'OFFERING',
      event_name: 'Private parallel judge event',
      events: [makeEvent('JOB_CREATED', 'A new demo rescue job was created.')],
    }))
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByText('A food plan is in progress in this browser session')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Resume food plan' })).toBeTruthy()
    expect(screen.queryByText(/Private parallel judge event/)).toBeNull()
    expect(screen.queryByText(/offering/)).toBeNull()
  })

  it('creates a menu-free event with contact and pickup details', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([])
    apiMocks.createFoodEvent.mockImplementation(async (event) => ({
      ...event,
      food_bank_notice: {
        id: 'notice-new',
        status: 'SIMULATED_EVENT_NOTICE_SENT',
        created_at: new Date().toISOString(),
        simulated: true,
      },
    }))
    mockGeolocation()
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Create event' }))
    fireEvent.change(screen.getByLabelText('Event name'), { target: { value: 'Small gathering' } })
    fireEvent.change(screen.getByLabelText('Venue'), { target: { value: 'Community hall' } })
    fireEvent.change(screen.getByLabelText('Person in charge · phone'), { target: { value: 'PIC · +971 50 000 0000' } })
    fireEvent.change(screen.getByLabelText('Pickup address'), { target: { value: 'Service entrance' } })
    const cookedAtInput = screen.getByLabelText('Food cooked at (optional)') as HTMLInputElement
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const cookedAt = new Date(now.getTime() - 3 * 60_000)
    const localValue = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    expect(cookedAtInput.min).toBe(localValue(todayStart))
    expect(cookedAtInput.max).toBe(localValue(now))
    fireEvent.change(cookedAtInput, { target: { value: localValue(cookedAt) } })
    const enteredCookedAt = new Date(localValue(cookedAt))
    fireEvent.click(screen.getByRole('button', { name: 'Capture required pickup coordinates' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save event' }))

    await waitFor(() => expect(apiMocks.createFoodEvent).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Small gathering',
      venue: 'Community hall',
      contact: 'PIC · +971 50 000 0000',
      pickup_location: 'Service entrance',
      cooked_at: enteredCookedAt.toISOString(),
      menu_items: [],
    })))
    expect(await screen.findByText(/simulated Food Bank notice/)).toBeTruthy()
    expect(await screen.findByText('Food Bank notified · simulated')).toBeTruthy()
  })

  it('shows cooked time as read-only when editing an existing event', async () => {
    setJob(makeJob())
    apiMocks.getFoodEvents.mockResolvedValue([{ ...demoEvent, cooked_at: '2026-11-16T17:30:00Z' }])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Evening banquet' }))
    const cookedAtInput = await screen.findByLabelText('Food cooked at') as HTMLInputElement
    expect(cookedAtInput.type).toBe('datetime-local')
    const cookedAt = new Date('2026-11-16T17:30:00Z')
    const expectedLocalValue = new Date(cookedAt.getTime() - cookedAt.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    expect(cookedAtInput.value).toBe(expectedLocalValue)
    expect(cookedAtInput.disabled).toBe(true)
    expect(screen.queryByLabelText('Food cooked at (optional)')).toBeNull()
  })

  it('does not treat a legacy event start as its cooked time', async () => {
    setJob(makeJob())
    apiMocks.getFoodEvents.mockResolvedValue([{ ...demoEvent, cooked_at: undefined }])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Evening banquet' }))
    const cookedAtInput = await screen.findByLabelText('Food cooked at') as HTMLInputElement
    expect(cookedAtInput.value).toBe('')
    expect(cookedAtInput.disabled).toBe(true)
  })

  it('shows event-card notices and their food and contact details in the Food Bank inbox', async () => {
    setJob(makeJob())
    apiMocks.getRecords.mockResolvedValue([{
      id: 'notice-1',
      service: 'uae-food-bank',
      status: 'SIMULATED_EVENT_NOTICE_SENT',
      created_at: '2026-11-16T10:00:00Z',
      payload: {
        request_type: 'event_notice',
        action: 'created',
        event_id: demoEvent.id,
        event_name: demoEvent.name,
        venue: demoEvent.venue,
        pickup_location: 'North loading bay',
        contact: 'Demo kitchen · +971 50 000 0000',
        start: demoEvent.start,
        end: demoEvent.end,
        cooked_at: '2026-11-16T17:30:00Z',
        food_items: demoEvent.menu_items,
        simulated: true,
      },
    }])
    render(<FoodBankPortalPage />)

    expect(await screen.findByText('Event notices')).toBeTruthy()
    expect(await screen.findByRole('heading', { name: demoEvent.name })).toBeTruthy()
    expect(screen.getByText('Vegetable biryani')).toBeTruthy()
    expect(screen.getByText('Demo kitchen · +971 50 000 0000')).toBeTruthy()
    expect(screen.getByText('North loading bay')).toBeTruthy()
    expect(screen.getByText('Food cooked at')).toBeTruthy()
    expect(screen.getByText(new Date('2026-11-16T17:30:00Z').toLocaleString())).toBeTruthy()
  })

  it('shows unknown safety details in the Food Bank acknowledgement inbox', async () => {
    setJob(makeJob({ status: 'COMPOST_REQUESTED' }))
    apiMocks.getRecords.mockResolvedValue([{
      id: 'safety-ack-1',
      service: 'uae-food-bank',
      status: 'SIMULATED_SAFETY_DETAILS_UNKNOWN',
      created_at: '2026-12-28T12:00:00Z',
      payload: {
        request_type: 'safety_details_acknowledgement',
        event_name: 'Evening banquet',
        message: 'Kitchen did not provide safety details; compost fallback will be used.',
        missing_details: ['Food handling history is known'],
      },
    }])
    render(<FoodBankPortalPage />)

    expect(await screen.findByText('DETAILS NOT PROVIDED')).toBeTruthy()
    expect(screen.getByText('Food handling history is known')).toBeTruthy()
    expect(screen.getByText('Kitchen did not provide safety details; compost fallback will be used.')).toBeTruthy()
  })

  it('replaces event notices with the active rescue ask in the Food Bank portal', async () => {
    setJob(makeJob({ status: 'OFFERING', current_tier: 1 }))
    render(<FoodBankPortalPage />)

    expect(await screen.findByRole('heading', { name: /Can you take 24 kg/ })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Food safe-time countdown' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Food Bank event notices' })).toBeTruthy()
  })

  it('shows the safe-window countdown on the logistics driver page', () => {
    const job = makeJob({ status: 'ACCEPTED', remaining_safe_seconds: 1800 })
    setJob(job)
    render(<DriverPortalPage />)

    expect(screen.getByRole('region', { name: 'Food safe-time countdown' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Food safe-time countdown' }))
      .getByText(/^\d{2}:\d{2}$/)).toBeTruthy()
  })

  it('shows the driver pickup code in the accepted charity portal', async () => {
    apiMocks.getRecipientHandoverDetails.mockResolvedValue({ pickup_code: '87654321', delivery_pin: '123456' })
    setJob(makeJob({
      status: 'ACCEPTED',
      current_tier: 2,
      selected_recipient: 'registered-charity',
    }))
    render(<CharityPortalPage />)

    expect(await screen.findByLabelText('Pickup code for driver')).toBeTruthy()
    expect(await screen.findByText('87654321')).toBeTruthy()
  })

  it('uses one agent conversation for partner questions and offer decisions', async () => {
    const job = makeJob({ status: 'OFFERING', current_tier: 1 })
    setJob(job)
    apiMocks.sendPartnerReply.mockResolvedValue({ reply: 'Could you confirm the pickup time?' })
    apiMocks.sendSurpriseUpdate.mockResolvedValue({
      reply: 'The current estimated pickup time is 1:00 am.',
      decision: { update_type: 'rescue_question', chosen_action: 'answer' },
    })
    render(<FoodBankPortalPage />)

    expect(screen.queryByText('Report an operational update')).toBeNull()
    expect(screen.getByRole('region', { name: 'SafiOps conversation' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Talk to SafiOps' })).toBeTruthy()
    expect(screen.getByLabelText('Ask a question or send an update')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Reply with a message' })).toBeNull()
    expect(screen.getAllByRole('textbox')).toHaveLength(1)

    const message = screen.getByLabelText('Ask a question or send an update')
    fireEvent.change(message, { target: { value: 'What is the pickup ETA?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to SafiOps' }))
    await waitFor(() => expect(apiMocks.sendSurpriseUpdate).toHaveBeenCalledWith(
      job.batch_id, 'What is the pickup ETA?',
    ))

    fireEvent.change(message, { target: { value: 'We can take all 20 kg.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to SafiOps' }))
    await waitFor(() => expect(apiMocks.sendPartnerReply).toHaveBeenCalledWith(
      job.batch_id, 'food_bank', 'We can take all 20 kg.',
    ))
  })

  it('submits unexpected portal updates to the planner', async () => {
    const job = makeJob()
    setJob(job)
    apiMocks.sendSurpriseUpdate.mockResolvedValue({
      reply: 'I recorded the vehicle delay and selected wait.',
      decision: {
        update_type: 'vehicle_delay',
        chosen_action: 'wait',
        rationale: 'The delayed pickup still fits the safe window.',
      },
    })
    render(<FoodBankPortalPage />)

    fireEvent.change(await screen.findByLabelText('Ask a question or send an update'), {
      target: { value: 'Vehicle delayed 40 minutes.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send to SafiOps' }))
    await waitFor(() => expect(apiMocks.sendSurpriseUpdate).toHaveBeenCalledWith(
      job.batch_id, 'Vehicle delayed 40 minutes.',
    ))
    expect(await screen.findByText('I recorded the vehicle delay and selected wait.')).toBeTruthy()
  })

  it('asks for confirmation before cancelling a rescue from a simulation chat', async () => {
    const job = makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' })
    setJob(job)
    apiMocks.sendSurpriseUpdate
      .mockResolvedValueOnce({
        reply: 'Confirm cancellation?',
        cancellation_confirmation_required: true,
        decision: { update_type: 'cancellation_confirmation_requested' },
      })
      .mockResolvedValueOnce({
        reply: 'The rescue is cancelled and the simulated services were notified.',
        cancellation_confirmation_required: false,
        decision: { update_type: 'rescue_cancelled' },
      })
    render(<FoodBankPortalPage />)

    const message = await screen.findByLabelText('Ask a question or send an update')
    fireEvent.change(message, { target: { value: 'Cancel this rescue because the event team changed the plan.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to SafiOps' }))
    expect(await screen.findByRole('dialog', { name: 'Confirm rescue cancellation' })).toBeTruthy()
    expect(apiMocks.sendSurpriseUpdate).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }))
    await waitFor(() => expect(apiMocks.sendSurpriseUpdate).toHaveBeenNthCalledWith(
      2,
      job.batch_id,
      'Cancel this rescue because the event team changed the plan.',
      true,
    ))
    expect(await screen.findByText('The rescue is cancelled and the simulated services were notified.')).toBeTruthy()
  })

  it('shows the surprise-update inbox without the removed operational-update panel', () => {
    const pages = [FoodBankPortalPage, CharityPortalPage, ComposterPortalPage, DriverPortalPage]
    for (const Page of pages) {
      setJob(makeJob())
      const { unmount } = render(<Page />)
      expect(screen.queryByText('Report an operational update')).toBeNull()
      expect(screen.getByRole('region', { name: 'SafiOps conversation' })).toBeTruthy()
      expect(screen.getByLabelText('Ask a question or send an update')).toBeTruthy()
      expect(screen.getAllByRole('textbox')).toHaveLength(1)
      unmount()
    }
  })

  it('sends Event setup to the event hub', async () => {
    setJob(makeJob())
    render(<ConsolePage />)

    const setupLink = await screen.findByRole('link', { name: 'Event setup' })
    expect(setupLink.getAttribute('href')).toBe('/')
    expect(screen.queryByRole('button', { name: 'Event setup' })).toBeNull()
  })

  it('keeps per-session reset visible without exposing admin controls', async () => {
    ;(window as Window & { __SURPLUSOPS_CONFIG__?: { demoAdminTokenRequired: boolean } }).__SURPLUSOPS_CONFIG__ = {
      demoAdminTokenRequired: true,
    }
    const command = setJob(makeJob())
    render(<ConsolePage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open demo controls' }))

    expect(screen.getByRole('button', { name: 'Reset shared demo' })).toBeTruthy()
    expect(screen.queryByLabelText('Demo admin token')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Speed' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Real time' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '60x sped up' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '60x sped up' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('DEMO_CLOCK_CHANGED', 'organiser', { speed: 60 }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset shared demo' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('JOB_RESET', 'organiser'))
  })

  it('automatically restores missing portal links and QR codes when Demo controls open', async () => {
    const job = makeJob({
      status: 'OFFERING',
      events: [{ ...makeEvent('CHEF_CONFIRMED', 'Chef confirmed the food.'), actor: 'chef' }],
    })
    const capabilities = {
      food_bank: 'food-token',
      driver: 'driver-token',
      charity: 'charity-token',
      compost: 'compost-token',
    }
    const command = vi.fn(async () => {
      window.localStorage.setItem(portalCapabilityStorageKey(job.batch_id), JSON.stringify(capabilities))
      window.dispatchEvent(new Event(portalCapabilitiesUpdatedEvent))
      return job
    })
    setJob(job, command)
    render(<ConsolePage />)
    const demoButton = screen.getByRole('button', { name: 'Open demo controls' })
    expect(demoButton.querySelector('svg')).toBeTruthy()
    fireEvent.click(demoButton)

    expect(screen.getByRole('dialog', { name: 'Demo controls' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reset job' })).toBeNull()
    expect(await screen.findByLabelText('Food Bank portal QR code')).toBeTruthy()
    expect(Number(screen.getByLabelText('Food Bank portal QR code').getAttribute('width'))).toBeGreaterThanOrEqual(200)
    expect(screen.getByLabelText('Driver portal QR code')).toBeTruthy()
    expect(screen.getByLabelText('Charity portal QR code')).toBeTruthy()
    expect(screen.getByLabelText('Organic waste portal QR code')).toBeTruthy()
    const links = within(screen.getByLabelText('Shareable service links'))
      .getAllByRole('link', { name: 'Open ↗' })
    expect(links).toHaveLength(4)
    expect(links[0]?.getAttribute('href')).toContain('job=DEMO-TEST-1#cap=food-token')
    expect(screen.queryByText('QR after confirmation')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Pick a story' })).toBeNull()
    expect(screen.queryByText(/Secure links are missing for this confirmed rescue/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Restore links for this food plan' })).toBeNull()
    expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', {
      dishes: job.dishes,
      untouched_confirmed: job.untouched_confirmed,
      handling_history_confirmed: false,
      estimated_weight_kg: job.estimated_weight_kg,
    })
  })

  it('shows Menu intake only for events with a saved menu', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([demoEvent])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByRole('button', { name: 'Use event menu' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Quick food plan/ })).toHaveLength(1)
  })

  it('shows Quick rescue for a saved event without a menu', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([{ ...demoEvent, menu_items: [] }])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByRole('button', { name: 'Quick food plan' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use event menu' })).toBeNull()
  })

  it('shows the WORKING state with weather status and a full process ladder', () => {
    const toolEvent = {
      ...makeEvent('TOOL_CALL', 'Current weather checked.'),
      payload: {
        name: 'get_weather',
        duration_ms: 140,
        outputs: {
          available: true,
          temperature_c: 34,
          apparent_temperature_c: 38,
          relative_humidity_percent: 55,
          precipitation_mm: 0,
          wind_speed_kmh: 12,
          source: 'Open-Meteo live conditions',
          checked_at: '2026-12-10T16:00',
          conditions: 'Clear',
        },
        rationale: 'Check current ambient conditions.',
      },
    }
    const intakeEvent = makeEvent('CHEF_CONFIRMED', 'Chef confirmed the surplus food.')
    const safetyEvent = makeEvent('WINDOW_COMPUTED', 'The safe window was calculated.')
    setJob(makeJob({
      status: 'OFFERING',
      untouched_confirmed: true,
      current_tier: 1,
      pickup_location: 'North loading bay',
      pickup_location_coordinates: { latitude: 25.2048, longitude: 55.2708 },
      external_tracking: [{
        service: 'food-bank',
        name: 'UAE Food Bank',
        status: 'accepted',
        pickup_location: 'North loading bay',
        destination_location: 'UAE Food Bank hub (simulated)',
        eta_min: 20,
      }],
      events: [
        makeEvent('JOB_CREATED', 'Job created.'),
        intakeEvent,
        safetyEvent,
        toolEvent,
        makeEvent('OFFER_SENT', 'An offer was sent to Food Bank / charity.'),
      ],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: 'Food plan: Finding a recipient' })).toBeTruthy()
    expect(document.querySelector('.countdown-ring')?.getAttribute('data-timer')).toBe('high')
    expect(screen.getByText('24 kg')).toBeTruthy()
    expect(screen.getByText('Time left to place it safely')).toBeTruthy()
    expect(screen.queryByText('Rescue ladder')).toBeNull()
    expect(screen.getByRole('button', { name: 'Open full food plan details' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Open pickup map for North loading bay/ })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Accepted service locations' })).toBeTruthy()
    expect(screen.getByText(/UAE Food Bank hub \(simulated\)/)).toBeTruthy()
    expect(screen.getByText(/Estimated travel time: 20 min/)).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Process timeline' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'What the agent is doing' })).toBeTruthy()
    expect(screen.getByText('Recipient').closest('li')?.className).toContain('agent-node-current')
    expect(document.querySelectorAll('.agent-status-steps li')).toHaveLength(5)
    expect(screen.queryByRole('status', { name: 'AI' })).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Weather check' })).getAllByText(/Clear, 34°C/).length).toBeGreaterThan(0)
  })

  it('keeps the countdown advancing using a monotonic local clock', () => {
    vi.useFakeTimers()
    const now = new Date('2026-12-29T00:00:00.000Z')
    vi.setSystemTime(now)
    const job = makeJob({
      status: 'OFFERING',
      remaining_safe_seconds: 3600,
      server_time: now.toISOString(),
      events: [
        makeEvent('CHEF_CONFIRMED', 'Chef confirmed the surplus food.'),
        makeEvent('WINDOW_COMPUTED', 'The safe window was calculated.'),
        makeEvent('OFFER_SENT', 'An offer was sent to the Food Bank.'),
      ],
    })
    setJob(job)
    render(<ConsolePage />)

    expect(screen.getByLabelText('60:00 time left')).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByLabelText('59:57 time left')).toBeTruthy()
  })

  it('shows tracking and rescue-plan history newest first', () => {
    const sent = { ...makeEvent('OFFER_SENT', 'Offer sent.'), seq: 2, id: 2 }
    const accepted = { ...makeEvent('OFFER_ACCEPTED', 'Food Bank accepted.'), seq: 3, id: 3 }
    const cancelled = {
      ...makeEvent('RESCUE_PLAN_CANCELLED', 'Rescue plan cancelled.'),
      seq: 4,
      id: 4,
      payload: { reason: 'Safe window expired.' },
    }
    setJob(makeJob({
      status: 'COMPOST_REQUESTED',
      events: [sent, accepted, cancelled],
      external_tracking: [
        { service: 'food-bank', name: 'Food Bank', status: 'cancelled', pickup_location: 'Kitchen', destination_location: 'Hub' },
        { service: 'logistics', name: 'Courier', status: 'cancelled', pickup_location: 'Kitchen', destination_location: 'Hub' },
        { service: 'compost', name: 'Compost service', status: 'scheduled', pickup_location: 'Kitchen', destination_location: 'Compost hub', scheduled_at: '2026-11-16T22:30:00+04:00' },
      ],
    }))
    render(<ConsolePage />)

    const tracking = screen.getByRole('region', { name: 'Accepted service locations' })
    expect(within(tracking).getByText('Logistics & Route')).toBeTruthy()
    const partners = within(tracking).getByRole('list', { name: 'Food bank and service status' })
    const cards = within(partners).getAllByRole('listitem')
    expect(cards).toHaveLength(3)
    expect(cards[0].textContent).toContain('Compost Partner')
    expect(cards[1].textContent).toContain('Logistics Partner')
    expect(cards[2].textContent).toContain('UAE Food Bank')
    expect(within(cards[0]!).getByRole('link', { name: /Pickup: Kitchen/ }).getAttribute('href'))
      .toBe('https://maps.google.com/?q=Kitchen')
    expect(within(cards[0]!).getByRole('link', { name: /Destination: Compost hub/ }).getAttribute('href'))
      .toBe('https://maps.google.com/?q=Compost%20hub')
    expect(within(cards[0]!).getByText(/Scheduled:/)).toBeTruthy()
    expect(within(cards[0]!).queryByRole('group')).toBeNull()
    const history = within(tracking).getByRole('list', { name: 'Food plan history' })
    expect(within(history).getAllByRole('listitem')[0].textContent).toContain('Expired')
    expect(within(history).getAllByRole('listitem')[1].textContent).toContain('Accepted')
    expect(within(history).getAllByRole('listitem')[0].getAttribute('title')).toBe('Safe window expired.')
    expect(within(tracking).getByRole('region', { name: 'Recent rescue activity' })).toBeTruthy()
  })

  it('records agent update responses in recent activity', () => {
    const agentUpdate = {
      ...makeEvent('JUDGEMENT_SURPRISE_UPDATE', 'The agent recorded a vehicle delay.'),
      seq: 5,
      id: 5,
      payload: {
        update_type: 'vehicle_delay',
        chosen_action: 'wait',
        action_applied: false,
        reply: 'I recorded the vehicle delay and kept the existing pickup plan.',
      },
    }
    setJob(makeJob({ status: 'OFFERING', events: [makeEvent('JOB_CREATED', 'Job created.'), agentUpdate] }))
    render(<ConsolePage />)

    const tracking = screen.getByRole('region', { name: 'Accepted service locations' })
    expect(within(tracking).getByText('Agent update')).toBeTruthy()
    expect(within(tracking).getByText('I recorded the vehicle delay and kept the existing pickup plan.')).toBeTruthy()
  })

  it('shows rescue-agent answers to questions in a dialog', async () => {
    const job = makeJob({ status: 'OFFERING' })
    setJob(job)
    apiMocks.sendSurpriseUpdate.mockResolvedValue({
      reply: 'Pickup for this rescue: Business Bay.',
      decision: { update_type: 'rescue_question', chosen_action: 'answer' },
    })
    render(<ConsolePage />)

    fireEvent.change(screen.getByLabelText('Ask about this food plan or SafiOps, or report an update'), {
      target: { value: 'Where is the pickup location for this rescue?' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ask SafiOps' }))

    expect(await screen.findByRole('dialog', { name: 'SafiOps answer' })).toBeTruthy()
    expect(screen.getByText('Pickup for this rescue: Business Bay.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'SafiOps answer' })).toBeNull()
  })

  it('requires pickup coordinates before starting a saved-event rescue', async () => {
    setJob(makeJob())
    apiMocks.getFoodEvents.mockResolvedValue([{ ...demoEvent, location_latitude: null, location_longitude: null }])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: 'Use event menu' }))
    expect(await screen.findByText(/Add pickup coordinates to Evening banquet/)).toBeTruthy()
  })

  it('shows weather as processing until the live reading arrives', () => {
    setJob(makeJob({ status: 'OFFERING', untouched_confirmed: true }))
    render(<ConsolePage />)

    expect(within(screen.getByRole('region', { name: 'Weather check' })).getByText(/No coordinates provided/)).toBeTruthy()
  })

  it('states clearly when the live weather service is unavailable', () => {
    const toolEvent = {
      ...makeEvent('TOOL_CALL', 'Live weather could not be reached.'),
      payload: {
        name: 'get_weather',
        outputs: {
          available: false,
          source: 'Open-Meteo',
          message: 'Live weather could not be reached. No weather value was assumed; deterministic safety rules remain in force.',
        },
      },
    }
    setJob(makeJob({
      status: 'OFFERING',
      events: [makeEvent('JOB_CREATED', 'Job created.'), toolEvent],
    }))
    render(<ConsolePage />)

    expect(within(screen.getByRole('region', { name: 'Weather check' })).getByText(/No weather value was assumed/)).toBeTruthy()
    expect(screen.queryByText(/Local temperature checked: 24°C/)).toBeNull()
  })

  it('updates the hero, timeline, agent code, and weather together for the active scenario', async () => {
    const declined = {
      ...makeEvent('OFFER_DECLINED', 'Food Bank declined the extra surplus.'),
      seq: 4,
      id: 4,
      payload: { recipient: 'Food Bank', reason: 'More than expected' },
    }
    const weather = {
      ...makeEvent('TOOL_CALL', 'Current weather checked.'),
      seq: 5,
      id: 5,
      payload: {
        name: 'get_weather',
        outputs: { available: true, temperature_c: 29, conditions: 'Rain', wind_speed_kmh: 18 },
      },
    }
    setJob(makeJob({
      status: 'COMPOST_REQUESTED',
      scenario: 'nobody_accepts',
      estimated_weight_kg: 15,
      remaining_safe_seconds: 0,
      current_tier: 3,
      pickup_location_coordinates: { latitude: 25.2, longitude: 55.27 },
      compost_scheduled_at: '2026-12-15T15:03:00+04:00',
      events: [
        makeEvent('CHEF_CONFIRMED', 'Chef confirmed 15 kg.'),
        makeEvent('OFFER_SENT', 'Offer sent to Food Bank.'),
        declined,
        makeEvent('COMPOST_REQUESTED', 'Compost collection requested.'),
        weather,
      ],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: 'Food plan: No one could accept it' })).toBeTruthy()
    expect(screen.getByText('15 kg')).toBeTruthy()
    expect(screen.getByText('Collection code is ready to share')).toBeTruthy()
    expect(screen.getByLabelText('00:00 time left')).toBeTruthy()
    expect(document.querySelector('.countdown-ring')?.getAttribute('data-timer')).toBe('ended')
    const timeline = screen.getByRole('region', { name: 'Process timeline' })
    expect(within(timeline).getByText('Food Bank').closest('li')?.textContent).toContain('No')
    expect(within(timeline).getByText('Organic waste').closest('li')?.textContent).toContain('Now')
    expect(within(timeline).getByText('Kitchen').closest('li')?.textContent).toContain('15kg')
    expect(await screen.findByText('321654')).toBeTruthy()
    expect(document.querySelector('.ticket-stub .lucide-recycle')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Food plan steps' })).getByText('Organic waste').closest('li')?.className).toContain('agent-node-current')
    expect(within(screen.getByRole('region', { name: 'Weather check' })).getAllByText(/Rain, 29°C/).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Weather: Rain, 29°C · wind 18 km/h').textContent).toContain('Rain, 29°C')
  })

  it('changes the finding-a-home copy when the surplus is bigger than expected', () => {
    setJob(makeJob({
      status: 'OFFERING',
      scenario: 'bigger_expected',
      current_tier: 2,
      events: [makeEvent('OFFER_DECLINED', 'Food Bank declined.'), makeEvent('OFFER_SENT', 'Offer sent to charity.')],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: 'Food plan: More food than expected' })).toBeTruthy()
    expect(screen.getByText('Time left to find a home for the extra food')).toBeTruthy()
    const timeline = screen.getByRole('region', { name: 'Process timeline' })
    expect(within(timeline).getByText('Charity').closest('li')?.textContent).toContain('Now')
  })

  it('shows the DONE state, meal estimate, record link, and new-job action', () => {
    setJob(makeJob({
      status: 'SEALED',
      events: [makeEvent('DELIVERY_CONFIRMED', 'The delivery PIN was verified and handover was recorded.')],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: '24 kg reached people tonight' })).toBeTruthy()
    expect(screen.getByText('estimate: about 60 meals')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download record' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start another' })).toBeTruthy()
  })

  it('records a closed expired rescue without implying compost was requested', () => {
    setJob(makeJob({
      status: 'SEALED',
      outcome: 'window_expired_closed_without_compost',
      events: [
        makeEvent('WINDOW_EXPIRED', 'Food safety window expired.'),
        makeEvent('WINDOW_EXPIRED_DECISION', 'Organiser declined compost.'),
        makeEvent('RESCUE_CLOSED', 'Rescue closed without compost.'),
        makeEvent('AUDIT_SEALED', 'Audit sealed.'),
      ],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: 'Food plan closed. No organic-waste collection was requested.' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download record' })).toBeTruthy()
  })

  it('shows the server-built record identifier and links to its PDF', async () => {
    setJob(makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' }))
    render(<ConsolePage />)

    fireEvent.click(screen.getByRole('button', { name: 'Open full food plan details' }))
    const dialog = screen.getByRole('dialog', { name: 'Details' })
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Record' }))

    expect(await within(dialog).findByText('donation · Record HR-TEST')).toBeTruthy()
    expect(apiMocks.getHotelRecord).toHaveBeenCalledWith('DEMO-TEST-1')
    expect(within(dialog).getByRole('button', { name: 'Download record' })).toBeTruthy()
  })

  it('shows the one-time driver pickup code on the accepted-job dashboard', async () => {
    setJob(makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' }))
    render(<ConsolePage />)

    expect(await screen.findByLabelText('Driver pickup code')).toBeTruthy()
    expect(screen.getByText('12345678')).toBeTruthy()
    expect(document.querySelector('.ticket-stub .lucide-landmark')).toBeTruthy()
    expect(document.querySelector('.ticket-stub .lucide-recycle')).toBeNull()
    expect(apiMocks.getRecipientHandoverDetails).toHaveBeenCalledWith('DEMO-TEST-1')
  })

  it('shows the charity icon for an accepted charity pickup code', async () => {
    setJob(makeJob({ status: 'ACCEPTED', current_tier: 2, selected_recipient: 'registered-charity' }))
    render(<ConsolePage />)

    expect(await screen.findByLabelText('Driver pickup code')).toBeTruthy()
    expect(document.querySelector('.ticket-stub .lucide-heart-handshake')).toBeTruthy()
    expect(document.querySelector('.ticket-stub .lucide-recycle')).toBeNull()
  })

  it('allows retrying the driver pickup code when credentials are temporarily unavailable', async () => {
    apiMocks.getRecipientHandoverDetails
      .mockRejectedValueOnce(new Error('Recipient handover details are not available yet.'))
      .mockResolvedValueOnce({ pickup_code: '87654321', delivery_pin: '123456' })
    setJob(makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' }))
    render(<ConsolePage />)

    expect(await screen.findByText('Recipient handover details are not available yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry pickup code' }))
    expect(await screen.findByText('87654321')).toBeTruthy()
  })

  it('shows the no-surplus acknowledgement without sending the chef to a record download', () => {
    setJob(makeJob({
      status: 'SEALED',
      outcome: 'no_surplus',
      events: [makeEvent('FOOD_BANK_NO_SURPLUS_ACKNOWLEDGED', 'Food Bank notified; slot released.')],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: /No extra food remained/ })).toBeTruthy()
    expect(screen.getByText(/The Food Bank was notified/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Download record' })).toBeNull()
  })

  it('explains that an already-closed event safety window routes directly to compost', () => {
    const referenceTime = '2026-12-28T15:00:00+00:00'
    setJob(makeJob({
      status: 'COMPOST_REQUESTED',
      event_id: demoEvent.id,
      remaining_safe_seconds: 0,
      events: [{
        ...makeEvent('WINDOW_COMPUTED', 'The safety window was already closed.'),
        payload: { remaining_seconds: 0, reference_time: referenceTime, event_start_time: referenceTime },
      }],
    }))
    render(<ConsolePage />)

    const expectedTime = new Date(referenceTime).toLocaleString()
    const dialog = screen.getByRole('dialog', { name: 'Safety time is over' })
    expect(dialog.textContent).toContain(`The event start time recorded by SafiOps was ${expectedTime}.`)
    expect(dialog.textContent).toContain('only organic-waste collection can proceed')
    fireEvent.click(screen.getByRole('button', { name: 'I understand — view dashboard' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('asks the organiser to choose compost or close after the active safety window expires', async () => {
    const job = makeJob({
      status: 'WINDOW_EXPIRED',
      cancelled: true,
      remaining_safe_seconds: 0,
      events: [
        makeEvent('WINDOW_EXPIRED', 'The food safety window expired before collection.'),
      ],
    })
    const command = setJob(job)
    render(<ConsolePage />)

    expect(screen.getByRole('dialog', { name: 'Safety time is over' })).toBeTruthy()
    expect(screen.getByText(/Should I request organic-waste collection, or close this food plan/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Request collection' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('WINDOW_EXPIRED_DECISION', 'organiser', { accept_compost: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Close food plan' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('WINDOW_EXPIRED_DECISION', 'organiser', { accept_compost: false }))
  })

  it('presents the person-takeover action in a dismissible foreground dialog', async () => {
    const command = setJob(makeJob({
      status: 'OFFERING',
      events: [makeEvent('ESCALATED', 'A person was alerted to take over.')],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('dialog', { name: 'Person alerted' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Take over rescue' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('HUMAN_TAKEOVER', 'organiser', { reason: 'Escalation threshold' }))
  })

  it('keeps route details and recent rescue activity in separate scroll areas', () => {
    setJob(makeJob({
      status: 'OFFERING',
      external_tracking: [
        {
          service: 'food-bank',
          name: 'UAE Food Bank',
          status: 'requested',
          pickup_location: 'Venue',
          destination_location: 'Food Bank hub',
          eta_min: 20,
        },
      ],
      events: [
        { ...makeEvent('OFFER_SENT', 'The Food Bank offer was sent.'), id: 1, seq: 1 },
        { ...makeEvent('OFFER_DECLINED', 'The Food Bank declined the offer.'), id: 2, seq: 2 },
      ],
    }))
    render(<ConsolePage />)

    const routeDetails = screen.getByRole('list', { name: 'Food bank and service status' })
    const recentActivity = screen.getByRole('region', { name: 'Recent rescue activity' })
    expect(routeDetails.closest('.external-tracking-panel')).toBe(recentActivity.closest('.external-tracking-panel'))
    expect(recentActivity.querySelector('.rescue-plan-history')).toBeTruthy()
    expect(routeDetails).not.toBe(recentActivity.querySelector('.rescue-plan-history'))
  })

  it('opens the driver portal without a static code and requires per-job handover codes', async () => {
    const job = makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' })
    const command = setJob(job)
    render(<DriverPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Driver pickup and delivery' })).toBeTruthy()
    const pickupField = screen.getByLabelText('Pickup code') as HTMLInputElement
    expect(pickupField.type).toBe('text')
    expect(pickupField.inputMode).toBe('numeric')
    fireEvent.change(pickupField, { target: { value: '00123456' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verify code and record pickup' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('PICKUP_CONFIRMED', 'driver', {
      pickup_code: '00123456',
      temperature_c: 4,
    }))
    expect(screen.queryByText('12345678')).toBeNull()
    expect(screen.queryByText('654321')).toBeNull()
  })

  it('submits the Food Bank delivery PIN entered by the driver', async () => {
    const job = makeJob({
      status: 'PICKED_UP',
      current_tier: 1,
      selected_recipient: 'uae-food-bank',
      events: [makeEvent('DRIVER_PICKUP_CONFIRMED', 'Driver pickup recorded.')],
    })
    const command = setJob(job)
    render(<DriverPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Step 2 · Delivery' })).toBeTruthy()
    const pinField = screen.getByLabelText('Recipient delivery PIN') as HTMLInputElement
    expect(pinField.type).toBe('text')
    expect(pinField.inputMode).toBe('numeric')
    fireEvent.change(pinField, { target: { value: '006543' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verify PIN & confirm delivery' }))
    await waitFor(() => expect(command).toHaveBeenCalledWith('DELIVERY_CONFIRMED', 'driver', {
      pin: '006543',
    }))
  })

  it('does not expose driver handover codes in the Food Bank portal', async () => {
    const job = makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' })
    setJob(job)
    render(<RecipientPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Waiting for driver' })).toBeTruthy()
    expect(screen.queryByText('12345678')).toBeNull()
    expect(screen.queryByText('654321')).toBeNull()
    expect(screen.queryByRole('img', { name: 'Pickup code for the driver' })).toBeNull()
    expect(apiMocks.getRecipientHandoverDetails).not.toHaveBeenCalled()
  })

  it('shows the delivery PIN in the Food Bank portal after driver pickup', async () => {
    const job = makeJob({
      status: 'PICKED_UP',
      current_tier: 1,
      selected_recipient: 'uae-food-bank',
      events: [makeEvent('DRIVER_PICKUP_CONFIRMED', 'Driver pickup recorded.')],
    })
    setJob(job)
    render(<FoodBankPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Driver has collected the food' })).toBeTruthy()
    expect(await screen.findByText('654321')).toBeTruthy()
    expect(screen.getByLabelText('Delivery PIN for driver')).toBeTruthy()
    expect(apiMocks.getRecipientDeliveryPin).toHaveBeenCalledWith(job.batch_id)
  })

  it('requires a one-time compost collection code instead of a portal access code', async () => {
    const job = makeJob({ status: 'COMPOST_REQUESTED', cancelled: true })
    const command = vi.fn().mockResolvedValue(job)
    const syncValue = (current: DemoJob) => ({
      job: current,
      loading: false,
      error: '',
      reconnecting: false,
      pending: false,
      command,
      refresh: vi.fn().mockResolvedValue(undefined),
    })
    vi.mocked(useJobSync).mockReturnValue(syncValue(job))
    const { rerender } = render(<ComposterPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Collection booking' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Collection booking progress' })).toBeTruthy()
    expect(screen.getByText('Accept', { selector: 'strong' })).toBeTruthy()
    expect(screen.getByText('Schedule', { selector: 'strong' })).toBeTruthy()
    expect(screen.getByText('Verify', { selector: 'strong' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Accept collection booking' })).toBeTruthy()
    expect(screen.queryByLabelText('Kitchen collection code')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Accept collection booking' }))
    expect(command).toHaveBeenCalledWith('COMPOST_ACCEPTED', 'composter')

    vi.mocked(useJobSync).mockReturnValue(syncValue({ ...job, compost_booking_status: 'accepted' }))
    rerender(<ComposterPortalPage />)
    expect(screen.getByLabelText('Proposed collection time')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Schedule collection' }))
    expect(command).toHaveBeenCalledWith('COMPOST_SCHEDULED', 'composter', expect.objectContaining({ scheduled_at: expect.any(String) }))

    vi.mocked(useJobSync).mockReturnValue(syncValue({
      ...job,
      compost_booking_status: 'accepted',
      compost_scheduled_at: new Date(Date.now() + 60 * 60_000).toISOString(),
    }))
    rerender(<ComposterPortalPage />)
    expect(screen.getByLabelText('Kitchen collection code')).toBeTruthy()
    const verify = screen.getByRole('button', { name: 'Verify code & confirm collection' })
    expect((verify as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Kitchen collection code'), { target: { value: '321654' } })
    expect((verify as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByLabelText('Access code')).toBeNull()
  })

  it('shows confirmed compost collection ahead of an earlier rescue-cancelled flag', async () => {
    const job = makeJob({
      status: 'SEALED',
      cancelled: true,
      events: [
        makeEvent('RESCUE_PLAN_CANCELLED', 'The food safety window expired before collection.'),
        makeEvent('COMPOST_CONFIRMED', 'The simulated compost collection was completed.'),
      ],
    })
    setJob(job)
    render(<ComposterPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Collection complete' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Food pickup stopped' })).toBeNull()
  })

  async function getToCheckView() {
    await screen.findByRole('heading', { name: 'Food left over?' })
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')
    if (!input) throw new Error('Photo input was not rendered.')
    fireEvent.change(input, { target: { files: [new File(['food'], 'meal.jpg', { type: 'image/jpeg' })] } })
    await screen.findByRole('heading', { name: 'Review food details' })
    fireEvent.click(screen.getByRole('checkbox', { name: /Vegetable biryani/ }))
  }

  it('analyzes up to three leftover photos with the optional description and allows gallery selection', async () => {
    setJob(makeJob())
    render(<ConsolePage />)
    await screen.findByRole('heading', { name: 'Food left over?' })
    fireEvent.change(screen.getByLabelText('Short description (optional)'), {
      target: { value: 'Three trays, still hot and never served.' },
    })
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')
    if (!input) throw new Error('Leftover photo input was not rendered.')
    expect(input.hasAttribute('capture')).toBe(false)
    fireEvent.change(input, {
      target: {
        files: [
          new File(['one'], 'tray-1.jpg', { type: 'image/jpeg' }),
          new File(['two'], 'tray-2.jpg', { type: 'image/jpeg' }),
          new File(['three'], 'tray-3.jpg', { type: 'image/jpeg' }),
        ],
      },
    })

    expect(await screen.findByRole('heading', { name: 'Review food details' })).toBeTruthy()
    expect(screen.getByRole('spinbutton', { name: 'Approximate weight (kg)' })).toBeTruthy()
    expect(apiMocks.analyzeEventLeftovers).toHaveBeenCalledTimes(3)
    expect(apiMocks.analyzeEventLeftovers).toHaveBeenLastCalledWith(demoEvent.id, 'DEMO-TEST-1', expect.objectContaining({
      voice_note: 'Three trays, still hot and never served.',
    }))
  })

  it('explains that location permission or device location must be enabled', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([])
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: vi.fn((_success: PositionCallback, failure: PositionErrorCallback) =>
          failure({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError)),
      },
    })
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Create event' }))
    fireEvent.click(screen.getByRole('button', { name: 'Capture required pickup coordinates' }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/Location permission is denied.*Turn on Location Services/i)
  })

  it('allows mobile photo inputs to open the camera or choose an existing gallery image', async () => {
    render(<MemoryRouter><ChefIntakePage /></MemoryRouter>)
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')

    expect(input).toBeTruthy()
    expect(input?.hasAttribute('capture')).toBe(false)
  })

  it('offers the three end-of-service choices and records zero surplus without starting a rescue', async () => {
    const command = vi.fn().mockResolvedValue(makeJob({ status: 'SEALED', outcome: 'no_surplus' }))
    vi.mocked(useJobSync).mockReturnValue({
      job: makeJob({ event_id: demoEvent.id }),
      loading: false,
      error: '',
      reconnecting: false,
      pending: false,
      command,
      refresh: vi.fn().mockResolvedValue(undefined),
    })
    render(<ConsolePage />)
    await screen.findByRole('heading', { name: 'Food left over?' })

    expect(screen.getByRole('button', { name: 'Nothing left' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Check food photo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Not sure — review photos' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Nothing left' }))
    expect(command).toHaveBeenCalledWith('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'nothing_left' })
  })

  it('allows rescue confirmation when optional safety details are unknown', async () => {
    const job = makeJob()
    setJob(job)
    render(<ConsolePage />)
    await getToCheckView()

    expect(screen.queryByText('60:00')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Food details look right' }))
    expect((screen.getByRole('button', { name: 'Confirm and find a home' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))

    expect(vi.mocked(useJobSync).mock.results[0]?.value.command).toHaveBeenCalledWith(
      'CHEF_CONFIRMED',
      'chef',
      expect.objectContaining({ untouched_confirmed: false, handling_history_confirmed: false, photo_name: 'meal.jpg' }),
    )
    expect(screen.queryByText('60:00')).toBeNull()
  })

  it('sends the chef-entered surplus weight with confirmation', async () => {
    const job = makeJob()
    setJob(job)
    render(<ConsolePage />)
    await getToCheckView()

    fireEvent.click(screen.getByRole('button', { name: 'Food details look right' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Approximate weight (kg)' }), {
      target: { value: '8.5' },
    })
    fireEvent.click(screen.getByLabelText('Food is untouched and has not been served'))
    fireEvent.click(screen.getByLabelText('Food handling history is known'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))

    expect(vi.mocked(useJobSync).mock.results[0]?.value.command).toHaveBeenCalledWith(
      'CHEF_CONFIRMED',
      'chef',
      expect.objectContaining({ estimated_weight_kg: 8.5 }),
    )
  })

  it('starts the rescue ladder from a voice description without photos', async () => {
    const command = vi.fn().mockResolvedValue(makeJob({ status: 'OFFERING', untouched_confirmed: true }))
    vi.mocked(useJobSync).mockReturnValue({
      job: makeJob({ event_id: demoEvent.id }),
      loading: false,
      error: '',
      reconnecting: false,
      pending: false,
      command,
      refresh: vi.fn().mockResolvedValue(undefined),
    })
    render(<ConsolePage />)

    fireEvent.change(await screen.findByLabelText('Short description (optional)'), {
      target: { value: 'Three trays of rice remain in the back of house.' },
    })
    fireEvent.click(screen.getByLabelText('Vegetable biryani'))
    fireEvent.click(screen.getByLabelText('Food is untouched and has not been served'))
    fireEvent.click(screen.getByLabelText('Food handling history is known'))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Approximate weight (kg)' }), {
      target: { value: '18.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review food details' }))
    fireEvent.click(screen.getByRole('button', { name: 'Food details look right' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))

    expect(command).toHaveBeenCalledWith('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'some_left' })
    await waitFor(() => expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', expect.objectContaining({
      dishes: ['Vegetable biryani'],
      estimated_weight_kg: 18.5,
      photo_name: 'voice-description',
      intake_method: 'combined',
      untouched_confirmed: true,
      handling_history_confirmed: true,
      voice_note: 'Three trays of rice remain in the back of house.',
    })))
  })

  it('lets a selected saved-menu dish alone enter the review and confirmation flow', async () => {
    const command = vi.fn().mockResolvedValue(makeJob({ status: 'OFFERING' }))
    vi.mocked(useJobSync).mockReturnValue({
      job: makeJob({ event_id: demoEvent.id }),
      loading: false,
      error: '',
      reconnecting: false,
      pending: false,
      command,
      refresh: vi.fn().mockResolvedValue(undefined),
    })
    render(<ConsolePage />)

    fireEvent.click(await screen.findByLabelText('Vegetable biryani'))
    fireEvent.click(screen.getByRole('button', { name: 'Review food details' }))
    expect(await screen.findByRole('heading', { name: 'Review food details' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Food details look right' }))
    fireEvent.click(screen.getByLabelText('Food is untouched and has not been served'))
    fireEvent.click(screen.getByLabelText('Food handling history is known'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))

    await waitFor(() => expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', expect.objectContaining({
      dishes: ['Vegetable biryani'],
      intake_method: 'combined',
      voice_note: 'Vegetable biryani',
      untouched_confirmed: true,
      handling_history_confirmed: true,
    })))
  })

  it('suggests a saved-menu dish from a voice description for chef confirmation', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([{
      ...demoEvent,
      menu_items: [
        demoEvent.menu_items[0],
        { ...demoEvent.menu_items[0], id: 'menu-mutton', name: 'Mutton biryani' },
        { ...demoEvent.menu_items[0], id: 'menu-chicken', name: 'Chicken biryani' },
      ],
    }])
    setJob(makeJob({ event_id: demoEvent.id }))
    render(<ConsolePage />)
    fireEvent.change(await screen.findByLabelText('Short description (optional)'), {
      target: { value: 'Three trays of biriyani are left over.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review food details' }))
    expect(await screen.findByRole('heading', { name: 'Review food details' })).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: /Vegetable biryani/ }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('checkbox', { name: /Mutton biryani/ }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByRole('checkbox', { name: /Chicken biryani/ }) as HTMLInputElement).checked).toBe(false)
    expect(screen.getAllByText(/Suggested by photo or description/).length).toBe(3)
  })

  it('offers menu variants and unlisted foods for explicit chef confirmation', async () => {
    const command = vi.fn().mockResolvedValue(makeJob({ status: 'COMPOST_REQUESTED' }))
    vi.mocked(useJobSync).mockReturnValue({
      job: makeJob({ event_id: demoEvent.id }),
      loading: false,
      error: '',
      reconnecting: false,
      pending: false,
      command,
      refresh: vi.fn().mockResolvedValue(undefined),
    })
    render(<ConsolePage />)
    fireEvent.change(await screen.findByLabelText('Short description (optional)'), {
      target: { value: 'Two trays of biriyani and salad are left.' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Review food details' }))

    expect(await screen.findByText('Additional food not on the saved menu — confirm if present')).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: /Vegetable biryani/ }) as HTMLInputElement).checked).toBe(false)
    expect((screen.getByLabelText('salad · New item — requires your confirmation') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByRole('checkbox', { name: /Vegetable biryani/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /salad.*New item/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Food details look right' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))

    await waitFor(() => expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', expect.objectContaining({
      dishes: ['Vegetable biryani', 'salad'],
      confirmed_new_items: ['salad'],
      untouched_confirmed: false,
      handling_history_confirmed: false,
    })))
  })

  it('shows a live voice recording indicator while dictating event food details', async () => {
    type Recognition = {
      lang: string
      interimResults: boolean
      onresult: ((event: { results: { [index: number]: { [index: number]: { transcript: string } }; length: number } }) => void) | null
      onerror: ((event: { error?: string }) => void) | null
      onend: (() => void) | null
      start: ReturnType<typeof vi.fn>
      stop: ReturnType<typeof vi.fn>
    }
    const speech: Recognition = {
      lang: '',
      interimResults: false,
      onresult: null,
      onerror: null,
      onend: null,
      start: vi.fn(),
      stop: vi.fn(),
    }
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: function () { return speech } })
    setJob(makeJob({ event_id: demoEvent.id }))
    render(<ConsolePage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Voice description' }))
    expect(await screen.findByText('Listening — speak now')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stop listening' }).querySelector('.voice-wave')).toBeTruthy()

    act(() => speech.onend?.())
    expect(screen.queryByText('Listening — speak now')).toBeNull()
  })

  it('turns quick-rescue photos into editable drafts without bypassing the safety confirmations', async () => {
    const job = makeJob()
    const command = vi.fn().mockResolvedValue(job)
    vi.mocked(useJobSync).mockReturnValue({
      job,
      loading: false,
      error: '',
      reconnecting: false,
      pending: false,
      command,
      refresh: vi.fn().mockResolvedValue(undefined),
    })
    mockGeolocation()
    window.history.replaceState({}, '', '/intake?quick=1')
    render(<ConsolePage />)
    fireEvent.change(await screen.findByLabelText('Event and venue'), { target: { value: 'Small gathering · Community hall' } })
    fireEvent.change(screen.getByLabelText('PIC contact'), { target: { value: 'PIC · +971 50 000 0000' } })
    fireEvent.change(screen.getByLabelText('Pickup address'), { target: { value: 'Service entrance' } })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Approximate weight (kg)' }), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Capture required pickup coordinates' }))
    const photoInput = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')
    if (!photoInput) throw new Error('Quick-rescue image input was not rendered.')
    fireEvent.change(photoInput, { target: { files: [new File(['food'], 'surplus.jpg', { type: 'image/jpeg' })] } })
    await waitFor(() => expect(apiMocks.describeQuickRescueFood).toHaveBeenCalledWith(expect.objectContaining({
      photo_name: 'surplus.jpg',
      content_type: 'image/jpeg',
    })))
    await waitFor(() => expect((screen.getByLabelText('Food details') as HTMLTextAreaElement).value)
      .toBe('Three trays of vegetable biryani'))
    expect((screen.getByLabelText('Untouched and never served') as HTMLInputElement).checked).toBe(false)
    expect((screen.getByLabelText('Handling and temperature history known') as HTMLInputElement).checked).toBe(false)
    fireEvent.change(screen.getByLabelText('Food details'), { target: { value: 'Three untouched trays of biryani' } })
    fireEvent.click(screen.getByLabelText('Untouched and never served'))
    fireEvent.click(screen.getByLabelText('Handling and temperature history known'))
    fireEvent.click(screen.getByRole('button', { name: 'Start food plan' }))

    await waitFor(() => expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', expect.objectContaining({
      quick_rescue: true,
      dishes: ['Three untouched trays of biryani'],
      photo_name: 'quick-rescue',
      food_description: 'Three untouched trays of biryani',
      pickup_location: 'Service entrance',
    })))
  })

  it('keeps quick-rescue food details editable when vision analysis is unavailable', async () => {
    apiMocks.describeQuickRescueFood.mockRejectedValueOnce(new Error(
      'The photo was not analyzed because no vision-capable AI provider is available.',
    ))
    window.history.replaceState({}, '', '/intake?quick=1')
    render(<ConsolePage />)
    const photoInput = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')
    if (!photoInput) throw new Error('Quick-rescue image input was not rendered.')
    fireEvent.change(photoInput, { target: { files: [new File(['food'], 'surplus.jpg', { type: 'image/jpeg' })] } })

    expect((await screen.findByRole('alert')).textContent).toContain('not analyzed')
    fireEvent.change(screen.getByLabelText('Food details'), { target: { value: 'Vegetable biryani' } })
    expect((screen.getByLabelText('Food details') as HTMLTextAreaElement).value).toBe('Vegetable biryani')
  })

  it('adds browser voice dictation to quick-rescue food details', async () => {
    type Recognition = {
      lang: string
      interimResults: boolean
      onresult: ((event: { results: { [index: number]: { [index: number]: { transcript: string } }; length: number } }) => void) | null
      onerror: ((event: { error?: string }) => void) | null
      onend: (() => void) | null
      start: ReturnType<typeof vi.fn>
      stop: ReturnType<typeof vi.fn>
    }
    const speech: Recognition = {
      lang: '',
      interimResults: false,
      onresult: null,
      onerror: null,
      onend: null,
      start: vi.fn(),
      stop: vi.fn(),
    }
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      value: function () { return speech },
    })
    window.history.replaceState({}, '', '/intake?quick=1')
    render(<ConsolePage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Speak food details' }))
    act(() => speech.onresult?.({
      results: { 0: { 0: { transcript: 'Three trays of biryani' } }, length: 1 },
    }))

    expect((screen.getByLabelText('Food details') as HTMLTextAreaElement).value)
      .toBe('Three trays of biryani')
  })

  it('requires the untouched-food safety confirmation before starting a photo rescue', async () => {
    const job = makeJob()
    setJob(job)
    render(<ConsolePage />)
    await getToCheckView()
    fireEvent.click(screen.getByRole('button', { name: 'Food details look right' }))

    expect(screen.getByText(/These safety details are optional/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Food is untouched and has not been served'))
    fireEvent.click(screen.getByLabelText('Food handling history is known'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))
    expect(vi.mocked(useJobSync).mock.results[0]?.value.command).toHaveBeenCalledWith(
      'CHEF_CONFIRMED',
      'chef',
      expect.objectContaining({ untouched_confirmed: true }),
    )
  })

  it('does not repeat scenario-selection noise in the Details timeline', () => {
    setJob(makeJob({
      status: 'OFFERING',
      events: [
        makeEvent('SCENARIO_SELECTED', 'Scenario selected'),
        makeEvent('SCENARIO_SELECTED', 'Scenario selected'),
        makeEvent('OFFER_SENT', 'An offer was sent to Food Bank / charity.'),
      ],
    }))
    render(<ConsolePage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open full food plan details' }))

    expect(screen.queryByText('Scenario selected')).toBeNull()
    expect(within(screen.getByRole('tabpanel')).getByText('An offer was sent to Food Bank / charity.')).toBeTruthy()
  })
})
