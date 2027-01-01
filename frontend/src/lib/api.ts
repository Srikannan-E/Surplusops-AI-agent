import type { AuditSummary, DemoJob, EventAnalysis, FoodEvent, FoodSafetyEstimate, HotelRecordData, JobCommandType, PortalRecord, RescueResult, ServiceId, SimulationEvent } from '../types'

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

export function resolveApiBaseUrl(
  configuredUrl: string | undefined,
  development: boolean,
  location: Pick<Location, 'hostname' | 'origin' | 'protocol'>,
): string {
  const configured = configuredUrl?.trim()
  if (configured) {
    let configuredHost = ''
    try {
      configuredHost = new URL(configured).hostname.toLowerCase()
    } catch {
      return configured
    }
    if (LOOPBACK_HOSTNAMES.has(configuredHost) && !LOOPBACK_HOSTNAMES.has(location.hostname.toLowerCase())) {
      return development ? `${location.protocol}//${location.hostname}:8000` : location.origin
    }
    return configured
  }
  return development ? `${location.protocol}//${location.hostname}:8000` : ''
}

export function resolvePublicBaseUrl(configuredUrl: string | null | undefined, currentOrigin: string): string {
  const configured = configuredUrl?.trim()
  if (!configured) return currentOrigin
  try {
    const configuredHost = new URL(configured).hostname.toLowerCase()
    const currentHost = new URL(currentOrigin).hostname.toLowerCase()
    if (LOOPBACK_HOSTNAMES.has(configuredHost) && !LOOPBACK_HOSTNAMES.has(currentHost)) {
      return currentOrigin
    }
  } catch {
    return configured
  }
  return configured
}

const API_BASE = resolveApiBaseUrl(
  import.meta.env.VITE_API_BASE_URL,
  import.meta.env.DEV,
  window.location,
)

export function getPublicBaseUrl(): string {
  const runtimeConfig = (window as Window & {
    __SURPLUSOPS_CONFIG__?: { publicBaseUrl?: string | null }
  }).__SURPLUSOPS_CONFIG__
  return resolvePublicBaseUrl(
    runtimeConfig?.publicBaseUrl || import.meta.env.VITE_PUBLIC_BASE_URL,
    window.location.origin,
  )
}

export function normalizeOneTimeCode(value: string): string {
  return value.normalize('NFKC')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[^\d]/g, '')
}

export const portalCapabilityStorageKey = (batchId: string) => `surplusops.portal-capabilities.${batchId}`
const ownerCapabilityStorageKey = (batchId: string) => `surplusops.owner-capability.${batchId}`
const linkedCapabilityStorageKey = (batchId: string) => `surplusops.linked-capability.${batchId}`
export const portalCapabilitiesUpdatedEvent = 'surplusops:portal-capabilities-updated'
const demoAdminTokenStorageKey = 'surplusops.demo-admin-token'
const sessionJobStorageKey = 'surplusops.session-job-id'
let sessionJobCreation: Promise<DemoJob> | null = null

export function getSessionDemoJobId(): string | null {
  return window.sessionStorage.getItem(sessionJobStorageKey)
}

export function setSessionDemoJobId(batchId: string): void {
  window.sessionStorage.setItem(sessionJobStorageKey, batchId)
}

export function isDemoAdminTokenRequired(): boolean {
  return (window as Window & {
    __SURPLUSOPS_CONFIG__?: { demoAdminTokenRequired?: boolean }
  }).__SURPLUSOPS_CONFIG__?.demoAdminTokenRequired === true
}

function demoAdminHeaders(): Record<string, string> {
  const token = window.sessionStorage.getItem(demoAdminTokenStorageKey)
  return token ? { 'X-Demo-Admin-Token': token } : {}
}

export function saveDemoAdminToken(token: string): void {
  const normalized = token.trim()
  if (normalized) window.sessionStorage.setItem(demoAdminTokenStorageKey, normalized)
  else window.sessionStorage.removeItem(demoAdminTokenStorageKey)
}

export function getDemoAdminToken(): string {
  return window.sessionStorage.getItem(demoAdminTokenStorageKey) ?? ''
}

export function getLinkedJobId(search = window.location.search): string | null {
  const batchId = new URLSearchParams(search).get('job')?.trim()
  return batchId || null
}

export function buildPortalShareHref(path: string, batchId: string, capability: string): string {
  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}job=${encodeURIComponent(batchId)}#cap=${encodeURIComponent(capability)}`
}

function capabilityMatchesScope(capability: string, batchId: string, scope?: string): boolean {
  if (!capability.includes('.')) return true
  const [body] = capability.split('.', 2)
  if (!body) return false
  try {
    const base64 = body.replace(/-/g, '+').replace(/_/g, '/')
    const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))) as {
      batch_id?: unknown
      scope?: unknown
    }
    return claims.batch_id === batchId && (!scope || claims.scope === scope)
  } catch {
    return false
  }
}

function linkedCapability(batchId: string, scope?: string): string | null {
  const urlCapability = new URLSearchParams(window.location.hash.slice(1)).get('cap')
  if (urlCapability && capabilityMatchesScope(urlCapability, batchId, scope)) {
    window.sessionStorage.setItem(linkedCapabilityStorageKey(batchId), urlCapability)
    return urlCapability
  }
  const saved = window.sessionStorage.getItem(linkedCapabilityStorageKey(batchId))
  return saved && capabilityMatchesScope(saved, batchId, scope) ? saved : null
}

function portalAuthorizationHeaders(batchId: string, scope: string): Record<string, string> {
  const capability = linkedCapability(batchId, scope)
  if (capability) return { Authorization: `Bearer ${capability}` }

  const saved = window.localStorage.getItem(portalCapabilityStorageKey(batchId))
  if (!saved) {
    const ownerCapability = scope === 'organiser'
      ? window.sessionStorage.getItem(ownerCapabilityStorageKey(batchId))
      : null
    return ownerCapability ? { Authorization: `Bearer ${ownerCapability}` } : {}
  }
  try {
    const parsed: unknown = JSON.parse(saved)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const scopedCapability = (parsed as Record<string, unknown>)[scope]
    return typeof scopedCapability === 'string'
      ? { Authorization: `Bearer ${scopedCapability}` }
      : {}
  } catch {
    window.localStorage.removeItem(portalCapabilityStorageKey(batchId))
  }
  if (scope === 'organiser') {
    const ownerCapability = window.sessionStorage.getItem(ownerCapabilityStorageKey(batchId))
    if (ownerCapability) return { Authorization: `Bearer ${ownerCapability}` }
  }
  return {}
}

export function hasPortalCapability(batchId: string, scope: string): boolean {
  return Boolean(portalAuthorizationHeaders(batchId, scope).Authorization)
}

function jobAuthorizationHeaders(batchId: string): Record<string, string> {
  const sharedCapability = linkedCapability(batchId)
  if (sharedCapability) {
    return { Authorization: `Bearer ${sharedCapability}` }
  }
  const ownerCapability = window.sessionStorage.getItem(ownerCapabilityStorageKey(batchId))
  if (ownerCapability) return { Authorization: `Bearer ${ownerCapability}` }
  const saved = window.localStorage.getItem(portalCapabilityStorageKey(batchId))
  if (!saved) return {}
  try {
    const parsed: unknown = JSON.parse(saved)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const capability = Object.values(parsed as Record<string, unknown>).find(
      (value): value is string => typeof value === 'string' && capabilityMatchesScope(value, batchId),
    )
    return capability ? { Authorization: `Bearer ${capability}` } : {}
  } catch {
    window.localStorage.removeItem(portalCapabilityStorageKey(batchId))
    return {}
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    })
  } catch {
    throw new Error('Cannot reach the simulation API. Start the backend on port 8000.')
  }

  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { detail?: unknown } | undefined
    const detail = typeof body?.detail === 'string'
      ? body.detail
      : 'Request rejected. Check the form fields and try again.'
    if (response.status === 401 && detail === 'A valid demo admin token is required.') {
      throw new Error(
        'This demo action needs administrator access. Ask the demo operator to verify the current DEMO_ADMIN_TOKEN in Railway Variables.',
      )
    }
    if (response.status === 403 && detail === 'A valid portal link for this job is required.') {
      throw new Error(
        'This portal tab is not linked to the active rescue. Open it using the matching Share link or QR in Demo controls. If the rescue started before portal links were issued, start a new demo rescue.',
      )
    }
    if (response.status === 404 && detail === 'Not Found') {
      throw new Error(`The backend does not recognize ${path}. Restart it from the current backend/app/main.py so event menus and hall QR links are available.`)
    }
    throw new Error(detail)
  }
  return response.json() as Promise<T>
}

export function getRecipientHandoverDetails(batchId: string) {
  const scope = window.location.pathname.includes('charity')
    ? 'charity'
    : window.location.pathname.includes('food-bank') ? 'food_bank' : 'organiser'
  return request<{ pickup_code: string; delivery_pin: string }>(
    `/api/jobs/${encodeURIComponent(batchId)}/handover-credentials`,
    { cache: 'no-store', headers: portalAuthorizationHeaders(batchId, scope) },
  )
}

export function getRecipientDeliveryPin(batchId: string) {
  return request<{ delivery_pin: string }>(`/api/jobs/${encodeURIComponent(batchId)}/recipient-delivery-pin`, {
    cache: 'no-store', headers: portalAuthorizationHeaders(batchId, portalScopeForCurrentPage()),
  })
}

export function getCompostVerificationCode(batchId: string) {
  return request<{ verification_code: string }>(`/api/jobs/${encodeURIComponent(batchId)}/compost-credentials`, {
    cache: 'no-store', headers: portalAuthorizationHeaders(batchId, 'compost'),
  })
}

export function getAIHealth() {
  return request<{
    status: 'live' | 'fallback'
    provider: string
    provider_order: string[]
    configured_models: Record<string, string | null>
    last_latency_ms: number
    last_model: string
    cache_enabled: boolean
    nvidia_rate_limit_rpm: number
  }>('/api/ai/health')
}

export function getHealth() {
  return request<{ status: string; mode: string }>('/api/health')
}

export function getActiveJob() {
  const batchId = getSessionDemoJobId()
  return batchId ? getJob(batchId) : createDemoJob()
}

export function getFoodEvents() {
  return request<FoodEvent[]>('/api/events')
}

export function getFoodSafetyEstimate(payload: {
  food_cooked_at: string
  venue_setting: 'indoor' | 'outdoor'
  food_category: 'cooked_perishable' | 'low_risk'
  latitude?: number
  longitude?: number
}) {
  return request<FoodSafetyEstimate>('/api/demo/safety-estimate', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function extractEventMenu(payload: { text?: string; filename: string; content_type: string; file_base64?: string }) {
  return request<{ items: FoodEvent['menu_items']; model: { provider: string; fallback: boolean; reason?: string } }>('/api/events/extract', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function describeQuickRescueFood(payload: { photo_name: string; content_type: string; photo_base64: string }) {
  return request<{ description: string; provider: string; model: string }>('/api/intake/describe-food', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function menuExtractionFailureMessage(model: { fallback: boolean; reason?: string }) {
  const diagnosis = model.reason ? ` Reader detail: ${model.reason}` : ''
  const providerMissing = model.fallback && model.reason
    ? model.reason.split(';').every((failure) => failure.toLowerCase().includes('not configured'))
    : model.fallback
  const nextStep = providerMissing
    ? 'Configure a vision-capable AI provider in the backend environment, then try again.'
    : model.fallback
      ? 'The configured AI provider could not process this menu. Try again later or upload a clearer image, searchable PDF, or CSV/text menu.'
      : 'Try a clearer image, a searchable PDF, or a CSV/text menu.'
  return `No menu items were extracted.${diagnosis} ${nextStep}`
}

export function createFoodEvent(payload: FoodEvent) {
  return request<FoodEvent>('/api/events', { method: 'POST', body: JSON.stringify(payload) })
}

export function updateFoodEvent(eventId: string, payload: FoodEvent) {
  return request<FoodEvent>(`/api/events/${encodeURIComponent(eventId)}`, { method: 'PUT', body: JSON.stringify(payload) })
}

export function deleteFoodEvent(eventId: string) {
  return request<{ deleted: boolean; event_id: string }>(`/api/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' })
}

export function selectFoodEvent(eventId: string, batchId?: string) {
  const query = batchId ? `?batch_id=${encodeURIComponent(batchId)}` : ''
  return request<DemoJob>(`/api/events/${encodeURIComponent(eventId)}/select${query}`, {
    method: 'POST', headers: batchId ? jobAuthorizationHeaders(batchId) : {},
  })
}

export function analyzeEventLeftovers(eventId: string, batchId: string, payload: { photo_name: string; photo_base64: string; voice_note?: string; served_status: 'untouched' | 'some_served' | 'unknown' }) {
  return request<EventAnalysis>(`/api/events/${encodeURIComponent(eventId)}/analyze?batch_id=${encodeURIComponent(batchId)}`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function getJob(batchId: string) {
  return request<DemoJob>(`/api/jobs/${encodeURIComponent(batchId)}`, {
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function createDemoJob() {
  if (!sessionJobCreation) {
    sessionJobCreation = request<DemoJob & { owner_capability?: string }>('/api/jobs', { method: 'POST' })
      .then(({ owner_capability, ...job }) => {
        if (owner_capability) window.sessionStorage.setItem(ownerCapabilityStorageKey(job.batch_id), owner_capability)
        return job
      })
      .finally(() => { sessionJobCreation = null })
  }
  return sessionJobCreation
}

export function getHotelRecord(jobId: string) {
  return request<HotelRecordData>(`/api/jobs/${encodeURIComponent(jobId)}/record.json?variant=auto`, {
    cache: 'no-store', headers: jobAuthorizationHeaders(jobId),
  })
}

export async function downloadJobFile(batchId: string, path: string, filename: string) {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, { headers: jobAuthorizationHeaders(batchId) })
  } catch {
    throw new Error('Cannot reach the simulation API. Start the backend on port 8000.')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => undefined) as { detail?: unknown } | undefined
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'The requested file could not be downloaded.')
  }
  const href = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
  URL.revokeObjectURL(href)
}

export async function sendJobCommand(
  batchId: string,
  type: JobCommandType,
  actor: string,
  payload: Record<string, unknown> = {},
) {
  const scope = actor === 'composter' ? 'compost'
    : actor === 'driver' ? 'driver'
      : actor === 'recipient' ? window.location.pathname.includes('charity') ? 'charity' : 'food_bank'
        : 'organiser'
  const adminCommand = type === 'SCENARIO_SELECTED'
  if (adminCommand && isDemoAdminTokenRequired() && !getDemoAdminToken()) {
    throw new Error('This demo action needs administrator access. Ask the demo operator to verify the current DEMO_ADMIN_TOKEN in Railway Variables.')
  }
  const headers = {
    ...(scope ? portalAuthorizationHeaders(batchId, scope) : {}),
    ...(adminCommand ? demoAdminHeaders() : {}),
  }
  return request<DemoJob & { portal_capabilities?: Record<string, string>; owner_capability?: string }>(`/api/jobs/${encodeURIComponent(batchId)}/commands`, {
    method: 'POST',
    body: JSON.stringify({ type, actor, payload, idempotency_key: crypto.randomUUID() }),
    headers,
  })
}

export function sendPartnerReply(batchId: string, partner: 'food_bank' | 'charity' | 'compost', text: string) {
  return request<{ reply: string; decision: Record<string, unknown> }>(`/api/jobs/${encodeURIComponent(batchId)}/partner-replies`, {
    method: 'POST',
    body: JSON.stringify({ partner, text }),
    headers: portalAuthorizationHeaders(batchId, partner),
  })
}

export function sendSurpriseUpdate(batchId: string, text: string, confirmCancellation = false) {
  const actor = portalScopeForCurrentPage()
  return request<{
    decision: Record<string, unknown>
    job?: DemoJob
    reply: string
    cancellation_confirmation_required: boolean
  }>(`/api/jobs/${encodeURIComponent(batchId)}/surprise-updates`, {
    method: 'POST',
    body: JSON.stringify({ text, actor, confirm_cancellation: confirmCancellation }),
    headers: portalAuthorizationHeaders(batchId, actor),
  })
}

function portalScopeForCurrentPage(): string {
  const path = window.location.pathname
  if (path.includes('/portal/food-bank')) {
    return new URLSearchParams(window.location.search).get('tab') === 'collection' ? 'driver' : 'food_bank'
  }
  if (path.includes('/portal/charity')) return 'charity'
  if (path.includes('/portal/compost')) return 'compost'
  return 'organiser'
}

export function getJobStreamUrl(batchId: string) {
  return `${API_BASE}/api/jobs/${encodeURIComponent(batchId)}/stream`
}

export function getRecords(service: ServiceId, batchId?: string) {
  const query = batchId ? `?batch_id=${encodeURIComponent(batchId)}` : ''
  return request<PortalRecord[]>(`/api/services/${service}/requests${query}`, {
    headers: batchId ? jobAuthorizationHeaders(batchId) : {},
  })
}

export function submitPortalRequest(service: ServiceId, payload: Record<string, unknown>, batchId?: string) {
  return request<PortalRecord>(`/api/services/${service}/requests`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: batchId ? jobAuthorizationHeaders(batchId) : {},
  })
}

export function runRescue(payload: Record<string, unknown>) {
  const batchId = typeof payload.batch_id === 'string' ? payload.batch_id : ''
  return request<RescueResult>('/api/demo/rescue', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: batchId ? jobAuthorizationHeaders(batchId) : {},
  })
}

export function getEvents(batchId: string) {
  return request<SimulationEvent[]>(`/api/demo/events/${encodeURIComponent(batchId)}`, {
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function confirmIntake(batchId: string, payload: Record<string, unknown>) {
  return request<SimulationEvent>(`/api/demo/intake/${encodeURIComponent(batchId)}`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function recordCustody(batchId: string, payload: Record<string, unknown>) {
  return request<SimulationEvent>(`/api/demo/custody/${encodeURIComponent(batchId)}`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function revokeRescue(batchId: string, reason: string) {
  return request<RescueResult>(`/api/demo/revoke/${encodeURIComponent(batchId)}`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function recordOrganiserTakeover(batchId: string, reason: string) {
  return request<SimulationEvent>(`/api/demo/organiser/${encodeURIComponent(batchId)}/takeover`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function getAudit(batchId: string) {
  return request<AuditSummary>(`/api/demo/audit/${encodeURIComponent(batchId)}`, {
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function getAllRecords(batchId: string) {
  return request<PortalRecord[]>(`/api/demo/requests?batch_id=${encodeURIComponent(batchId)}`, {
    headers: jobAuthorizationHeaders(batchId),
  })
}

export function createNemaStyleRecord(payload: Record<string, unknown>) {
  const batchId = typeof payload.batch_id === 'string' ? payload.batch_id : ''
  return request<PortalRecord>('/api/demo/requests/ne-ma-style', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: batchId ? jobAuthorizationHeaders(batchId) : {},
  })
}

export function getApiBase() {
  return API_BASE
}
