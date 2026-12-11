import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useJobSync } from '../lib/useJobSync'
import type { DemoJob, JobEvent } from '../types'
import { ConsolePage } from './ConsolePage'
import { ComposterPortalPage, DriverPortalPage, RecipientPortalPage } from './Portals'
import { EventHubPage } from './EventHubPage'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../lib/useJobSync', () => ({ useJobSync: vi.fn() }))
const apiMocks = vi.hoisted(() => ({
  getFoodEvents: vi.fn(),
  getJob: vi.fn(),
  selectFoodEvent: vi.fn(),
  analyzeEventLeftovers: vi.fn(),
  extractEventMenu: vi.fn(),
  createFoodEvent: vi.fn(),
  deleteFoodEvent: vi.fn(),
  getRecipientHandoverDetails: vi.fn(),
  getCompostVerificationCode: vi.fn(),
  updateFoodEvent: vi.fn(),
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

function setJob(job: DemoJob) {
  vi.mocked(useJobSync).mockReturnValue({
    job,
    loading: false,
    error: '',
    reconnecting: false,
    pending: false,
    command: vi.fn().mockResolvedValue(job),
    refresh: vi.fn().mockResolvedValue(undefined),
  })
}

describe('ConsolePage three-state presentation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    apiMocks.getFoodEvents.mockResolvedValue([demoEvent])
    apiMocks.getJob.mockResolvedValue(makeJob({
      observations: [{ menu_item: 'Vegetable biryani', detected: true, tray_count_min: 1, tray_count_max: 2, confidence: 0.9, notes: '' }],
      approved_items: ['Vegetable biryani'],
      unmatched: [],
      compost_only: [],
    }))
    apiMocks.selectFoodEvent.mockResolvedValue(makeJob({ event_id: demoEvent.id }))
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
    window.history.replaceState({}, '', '/')
  })

  it('shows the one-photo chef intake and does not display a countdown', async () => {
    setJob(makeJob())
    render(<ConsolePage />)

    expect(await screen.findByRole('heading', { name: 'Food left over?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Photo intake' })).toBeTruthy()
    expect(screen.getByText('Menu loaded · Evening banquet')).toBeTruthy()
    expect(screen.queryByText('60:00')).toBeNull()
  })

  it('starts on an event hub and offers quick rescue without a menu', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByRole('heading', { name: 'Events' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Quick rescue/ })).toBeTruthy()
    expect(screen.getByText('No saved events yet')).toBeTruthy()
  })

  it('creates a menu-free event with contact and pickup details', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([])
    apiMocks.createFoodEvent.mockImplementation(async (event) => event)
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Create event' }))
    fireEvent.change(screen.getByLabelText('Event name'), { target: { value: 'Small gathering' } })
    fireEvent.change(screen.getByLabelText('Venue'), { target: { value: 'Community hall' } })
    fireEvent.change(screen.getByLabelText('Person in charge · phone'), { target: { value: 'PIC · +971 50 000 0000' } })
    fireEvent.change(screen.getByLabelText('Pickup address'), { target: { value: 'Service entrance' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save event' }))

    await waitFor(() => expect(apiMocks.createFoodEvent).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Small gathering',
      venue: 'Community hall',
      contact: 'PIC · +971 50 000 0000',
      pickup_location: 'Service entrance',
      menu_items: [],
    })))
  })

  it('sends Event setup to the event hub', async () => {
    setJob(makeJob())
    render(<ConsolePage />)

    const setupLink = await screen.findByRole('link', { name: 'Event setup' })
    expect(setupLink.getAttribute('href')).toBe('/')
    expect(screen.queryByRole('button', { name: 'Event setup' })).toBeNull()
  })

  it('shows Menu intake only for events with a saved menu', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([demoEvent])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByRole('button', { name: 'Menu intake' })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Quick rescue/ })).toHaveLength(1)
  })

  it('shows Quick rescue for a saved event without a menu', async () => {
    apiMocks.getFoodEvents.mockResolvedValue([{ ...demoEvent, menu_items: [] }])
    render(<MemoryRouter><EventHubPage /></MemoryRouter>)

    expect(await screen.findByRole('button', { name: 'Quick rescue' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Menu intake' })).toBeNull()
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
      events: [makeEvent('JOB_CREATED', 'Job created.'), toolEvent, makeEvent('OFFER_SENT', 'An offer was sent to Food Bank / charity.')],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: 'Finding a home for 24 kg of food' })).toBeTruthy()
    expect(screen.getByText('Time left to place it safely')).toBeTruthy()
    expect(screen.getByText('If nobody can take it: Food Bank, then compost (booking — not time-raced), then a person steps in.')).toBeTruthy()
    expect(screen.queryByText('Rescue ladder')).toBeNull()
    expect(screen.getByRole('button', { name: 'Details' })).toBeTruthy()
    const pickupRegion = screen.getByRole('region', { name: 'Pickup location' })
    expect(pickupRegion).toBeTruthy()
    expect(within(pickupRegion).getByText(/North loading bay/)).toBeTruthy()
    expect(within(pickupRegion).getByText(/25\.2048\d*, 55\.2708\d*/)).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Accepted service locations' })).toBeTruthy()
    expect(screen.getByText('UAE Food Bank')).toBeTruthy()
    expect(screen.getByText(/UAE Food Bank hub \(simulated\)/)).toBeTruthy()
    expect(screen.getByText(/ETA 20 min/)).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Full process ladder' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'What the agent is doing' })).toBeTruthy()
    expect(screen.getAllByText('Check local conditions').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Live weather: Clear, 34°C \(feels like 38°C\), humidity 55%/).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('region', { name: 'Weather check' })).getByText(/Checked: Clear, 34°C/)).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Weather check' })).getByText(/precipitation 0 mm · wind 12 km\/h/)).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Full process ladder' })).toBeTruthy()
    const weatherToolName = screen.getByText('get_weather')
    expect(weatherToolName.parentElement?.textContent).toContain('140 ms')
    expect(screen.queryByText(/"temperature_c"/)).toBeNull()
    expect(screen.queryByText('Technical tool details')).toBeNull()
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
      ],
    }))
    render(<ConsolePage />)

    const tracking = screen.getByRole('region', { name: 'Accepted service locations' })
    const cards = within(tracking).getAllByRole('article')
    expect(cards[0].textContent).toContain('Courier')
    expect(cards[1].textContent).toContain('Food Bank')
    const history = within(tracking).getByRole('list', { name: 'Rescue plan history' })
    expect(within(history).getAllByRole('listitem')[0].textContent).toContain('Safe window expired.')
    expect(within(history).getAllByRole('listitem')[1].textContent).toContain('Food Bank accepted.')
  })

  it('shows weather as processing until the live reading arrives', () => {
    setJob(makeJob({ status: 'OFFERING', untouched_confirmed: true }))
    render(<ConsolePage />)

    expect(within(screen.getByRole('region', { name: 'Weather check' })).getByText(/Checking live weather/)).toBeTruthy()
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

  it('shows the DONE state, meal estimate, record link, and new-job action', () => {
    setJob(makeJob({
      status: 'SEALED',
      events: [makeEvent('DELIVERY_CONFIRMED', 'The delivery PIN was verified and handover was recorded.')],
    }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: '24 kg reached people tonight' })).toBeTruthy()
    expect(screen.getByText('estimate: about 60 meals')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Download record' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start another' })).toBeTruthy()
  })

  it('shows the one-time driver pickup code on the accepted-job dashboard', async () => {
    setJob(makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' }))
    render(<ConsolePage />)

    expect(await screen.findByLabelText('Driver pickup code')).toBeTruthy()
    expect(screen.getByText('12345678')).toBeTruthy()
    expect(apiMocks.getRecipientHandoverDetails).toHaveBeenCalledWith('DEMO-TEST-1')
  })

  it('shows the no-surplus outcome as a successful closed record', () => {
    setJob(makeJob({ status: 'SEALED', outcome: 'no_surplus' }))
    render(<ConsolePage />)

    expect(screen.getByRole('heading', { name: /No surplus remained/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Download record' })).toBeTruthy()
  })

  it('opens the driver portal without a static code and requires per-job handover codes', async () => {
    const job = makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' })
    setJob(job)
    render(<DriverPortalPage />)

    expect(await screen.findByRole('heading', { name: 'Driver handover' })).toBeTruthy()
    expect(screen.getByLabelText('Recipient pickup code')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Verify code & record pickup' })).toBeTruthy()
    expect(screen.queryByText('12345678')).toBeNull()
    expect(screen.queryByText('654321')).toBeNull()
  })

  it('shows one-time pickup and delivery codes only in the recipient handover portal', async () => {
    const job = makeJob({ status: 'ACCEPTED', current_tier: 1, selected_recipient: 'uae-food-bank' })
    setJob(job)
    render(<RecipientPortalPage />)

    expect(await screen.findByText('12345678')).toBeTruthy()
    expect(screen.getByText('654321')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Pickup code for the driver' })).toBeTruthy()
    expect(apiMocks.getRecipientHandoverDetails).toHaveBeenCalledWith(job.batch_id)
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

    expect(await screen.findByRole('heading', { name: 'Compost booking' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Compost booking progress' })).toBeTruthy()
    expect(screen.getByText('Accept', { selector: 'strong' })).toBeTruthy()
    expect(screen.getByText('Schedule', { selector: 'strong' })).toBeTruthy()
    expect(screen.getByText('Verify', { selector: 'strong' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Accept compost booking' })).toBeTruthy()
    expect(screen.queryByLabelText('Kitchen collection code')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Accept compost booking' }))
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

  async function getToCheckView() {
    await screen.findByRole('heading', { name: 'Food left over?' })
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')
    if (!input) throw new Error('Photo input was not rendered.')
    fireEvent.change(input, { target: { files: [new File(['food'], 'meal.jpg', { type: 'image/jpeg' })] } })
    await screen.findByRole('heading', { name: 'Does this look right?' })
  }

  it('analyzes up to three leftover photos with the optional description', async () => {
    setJob(makeJob())
    render(<ConsolePage />)
    await screen.findByRole('heading', { name: 'Food left over?' })
    fireEvent.change(screen.getByLabelText('Short description (optional)'), {
      target: { value: 'Three trays, still hot and never served.' },
    })
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')
    if (!input) throw new Error('Leftover photo input was not rendered.')
    fireEvent.change(input, {
      target: {
        files: [
          new File(['one'], 'tray-1.jpg', { type: 'image/jpeg' }),
          new File(['two'], 'tray-2.jpg', { type: 'image/jpeg' }),
          new File(['three'], 'tray-3.jpg', { type: 'image/jpeg' }),
        ],
      },
    })

    expect(await screen.findByRole('heading', { name: 'Does this look right?' })).toBeTruthy()
    expect(screen.getByRole('spinbutton', { name: 'Approximate leftover weight in kilograms' })).toBeTruthy()
    expect(apiMocks.analyzeEventLeftovers).toHaveBeenCalledTimes(3)
    expect(apiMocks.analyzeEventLeftovers).toHaveBeenLastCalledWith(demoEvent.id, expect.objectContaining({
      voice_note: 'Three trays, still hot and never served.',
    }))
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
    expect(screen.getByRole('button', { name: 'Photo intake' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Not sure — review photos' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Nothing left' }))
    expect(command).toHaveBeenCalledWith('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'nothing_left' })
  })

  it('starts the server countdown only after the intake confirmation command', async () => {
    const job = makeJob()
    setJob(job)
    render(<ConsolePage />)
    await getToCheckView()

    expect(screen.queryByText('60:00')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Looks right' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and find a home' }))

    expect(vi.mocked(useJobSync).mock.results[0]?.value.command).toHaveBeenCalledWith(
      'CHEF_CONFIRMED',
      'chef',
      expect.objectContaining({ untouched_confirmed: true, photo_name: 'meal.jpg' }),
    )
    expect(screen.queryByText('60:00')).toBeNull()
  })

  it('sends the chef-entered surplus weight with confirmation', async () => {
    const job = makeJob()
    setJob(job)
    render(<ConsolePage />)
    await getToCheckView()

    fireEvent.click(screen.getByRole('button', { name: 'Looks right' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Approximate leftover weight in kilograms' }), {
      target: { value: '8.5' },
    })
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
      target: { value: 'Three trays of vegetable biryani remain in the back of house.' },
    })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Voice intake approximate weight in kilograms' }), {
      target: { value: '18.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Start rescue' }))

    expect(command).toHaveBeenCalledWith('END_OF_SERVICE_CONFIRMED', 'chef', { outcome: 'some_left' })
    await waitFor(() => expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', expect.objectContaining({
      dishes: ['Vegetable biryani'],
      estimated_weight_kg: 18.5,
      photo_name: 'voice-description',
      voice_note: 'Three trays of vegetable biryani remain in the back of house.',
    })))
  })

  it('accepts voice/text food details and an image in a menu-free quick rescue', async () => {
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
    window.history.replaceState({}, '', '/intake?quick=1')
    render(<ConsolePage />)
    fireEvent.change(await screen.findByLabelText('Event and venue'), { target: { value: 'Small gathering · Community hall' } })
    fireEvent.change(screen.getByLabelText('PIC contact / mobile'), { target: { value: 'PIC · +971 50 000 0000' } })
    fireEvent.change(screen.getByLabelText('Pickup address'), { target: { value: 'Service entrance' } })
    fireEvent.change(screen.getByLabelText('Food details · type or voice'), { target: { value: 'Three untouched trays of biryani' } })
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Approximate total weight (kg)' }), { target: { value: '12' } })
    fireEvent.click(screen.getByLabelText('I confirm this food is untouched and never served'))
    fireEvent.click(screen.getByLabelText('I know the food’s handling and temperature history'))
    const photoInput = document.querySelector<HTMLInputElement>('input[type="file"][capture="environment"]')
    if (!photoInput) throw new Error('Quick-rescue image input was not rendered.')
    fireEvent.change(photoInput, { target: { files: [new File(['food'], 'surplus.jpg', { type: 'image/jpeg' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'Start rescue ladder' }))

    await waitFor(() => expect(command).toHaveBeenCalledWith('CHEF_CONFIRMED', 'chef', expect.objectContaining({
      quick_rescue: true,
      dishes: ['Three untouched trays of biryani'],
      photo_names: ['surplus.jpg'],
      food_description: 'Three untouched trays of biryani',
      pickup_location: 'Service entrance',
    })))
  })

  it('keeps a partly served batch out of human-consumption routing', async () => {
    const job = makeJob()
    setJob(job)
    render(<ConsolePage />)
    await getToCheckView()
    fireEvent.click(screen.getByRole('button', { name: 'Looks right' }))

    expect(screen.getByText('Only food kept in the back-of-house and never served can go to people.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Not sure — compost only' }))
    expect(vi.mocked(useJobSync).mock.results[0]?.value.command).toHaveBeenCalledWith(
      'CHEF_CONFIRMED',
      'chef',
      expect.objectContaining({ untouched_confirmed: false }),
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
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))

    expect(screen.queryByText('Scenario selected')).toBeNull()
    expect(within(screen.getByRole('tabpanel')).getByText('An offer was sent to Food Bank / charity.')).toBeTruthy()
  })
})
