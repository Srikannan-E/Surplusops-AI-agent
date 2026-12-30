import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildPortalShareHref,
  createDemoJob,
  getJob,
  getLinkedJobId,
  getDemoAdminToken,
  menuExtractionFailureMessage,
  normalizeOneTimeCode,
  portalCapabilityStorageKey,
  resolveApiBaseUrl,
  resolvePublicBaseUrl,
  saveDemoAdminToken,
  sendJobCommand,
} from './api'

function capability(batchId: string, scope: string) {
  const body = btoa(JSON.stringify({ batch_id: batchId, scope, expires_at: 4_102_444_800 }))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${body}.signature`
}

describe('portal capability headers', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    sessionStorage.clear()
    delete (window as Window & { __SURPLUSOPS_CONFIG__?: unknown }).__SURPLUSOPS_CONFIG__
    window.history.replaceState({}, '', '/')
  })

  describe('API base URL resolution for shared portal links', () => {
    it('replaces a configured localhost API address for a phone using a public production host', () => {
      expect(resolveApiBaseUrl('http://localhost:8000', false, {
        hostname: 'safiops.example',
        origin: 'https://safiops.example',
        protocol: 'https:',
      })).toBe('https://safiops.example')
    })

    describe('mobile one-time code input normalization', () => {
      it('preserves zero-padded codes and normalizes Arabic and Persian numeral keyboards', () => {
        expect(normalizeOneTimeCode('0012 3456')).toBe('00123456')
        expect(normalizeOneTimeCode('٠٠١٢٣٤٥٦')).toBe('00123456')
        expect(normalizeOneTimeCode('۰۶۵۴۳۲')).toBe('065432')
        expect(normalizeOneTimeCode('００１２３４')).toBe('001234')
      })
    })

    it('uses the phone-reachable host and backend port for a development share link', () => {
      expect(resolveApiBaseUrl('http://127.0.0.1:8000', true, {
        hostname: '192.168.1.20',
        origin: 'http://192.168.1.20:5173',
        protocol: 'http:',
      })).toBe('http://192.168.1.20:8000')
    })

    it('preserves localhost API configuration in the local browser', () => {
      expect(resolveApiBaseUrl('http://localhost:8000', true, {
        hostname: 'localhost',
        origin: 'http://localhost:5173',
        protocol: 'http:',
      })).toBe('http://localhost:8000')
    })

    it('prevents a localhost-configured portal QR from being shared to a remote device', () => {
      expect(resolvePublicBaseUrl('http://localhost:5173', 'https://safiops.example'))
        .toBe('https://safiops.example')
    })

    it('keeps an explicitly configured public portal origin', () => {
      expect(resolvePublicBaseUrl('https://demo.example', 'https://safiops.example'))
        .toBe('https://demo.example')
    })
  })

  it('sends the entered admin token with reset commands', async () => {
    ;(window as Window & { __SURPLUSOPS_CONFIG__?: { demoAdminTokenRequired?: boolean } }).__SURPLUSOPS_CONFIG__ = {
      demoAdminTokenRequired: true,
    }
    saveDemoAdminToken('current-railway-admin-token')
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await sendJobCommand('DEMO-TEST', 'JOB_RESET', 'organiser')

    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('X-Demo-Admin-Token'))
      .toBe('current-railway-admin-token')
    expect(getDemoAdminToken()).toBe('current-railway-admin-token')
  })

  it('keeps the owner capability in this browser session for private job reads', async () => {
    const ownerCapability = capability('DEMO-OWNER', 'organiser')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        batch_id: 'DEMO-OWNER',
        owner_capability: ownerCapability,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ batch_id: 'DEMO-OWNER' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }))
    vi.stubGlobal('fetch', fetchMock)

    await createDemoJob()
    await getJob('DEMO-OWNER')

    expect(sessionStorage.getItem('surplusops.owner-capability.DEMO-OWNER')).toBe(ownerCapability)
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('Authorization')).toBe(`Bearer ${ownerCapability}`)
  })

  it('retains a shared rescue capability across in-app navigation without widening its scope', async () => {
    const sharedCapability = capability('DEMO-SHARED', 'food_bank')
    window.history.replaceState({}, '', `/portal/food-bank?job=DEMO-SHARED#cap=${encodeURIComponent(sharedCapability)}`)
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ batch_id: 'DEMO-SHARED' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ batch_id: 'DEMO-SHARED' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }))
    vi.stubGlobal('fetch', fetchMock)

    await getJob('DEMO-SHARED')
    window.history.replaceState({}, '', '/intake?job=DEMO-SHARED')
    await getJob('DEMO-SHARED')

    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Authorization')).toBe(`Bearer ${sharedCapability}`)
    expect(new Headers(fetchMock.mock.calls[1][1].headers).get('Authorization')).toBe(`Bearer ${sharedCapability}`)
    expect(sessionStorage.getItem('surplusops.owner-capability.DEMO-SHARED')).toBeNull()
  })

  it('uses the driver-scoped shared capability for a scanned collection link', async () => {
    const driverCapability = capability('DEMO-DRIVER', 'driver')
    window.history.replaceState({}, '', `/portal/food-bank?tab=collection&job=DEMO-DRIVER#cap=${encodeURIComponent(driverCapability)}`)
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ batch_id: 'DEMO-DRIVER' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await sendJobCommand('DEMO-DRIVER', 'PICKUP_CONFIRMED', 'driver', {
      pickup_code: '00123456',
      temperature_c: 4,
    })

    const init = fetchMock.mock.calls[0][1]
    expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${driverCapability}`)
    expect(JSON.parse(String(init.body))).toMatchObject({ actor: 'driver', payload: { pickup_code: '00123456' } })
  })

  it('does not send an admin command when the required token is empty', async () => {
    ;(window as Window & { __SURPLUSOPS_CONFIG__?: { demoAdminTokenRequired?: boolean } }).__SURPLUSOPS_CONFIG__ = {
      demoAdminTokenRequired: true,
    }
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendJobCommand('DEMO-TEST', 'JOB_RESET', 'organiser'))
      .rejects.toThrow('Enter the current Railway DEMO_ADMIN_TOKEN')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('explains how to correct a rejected admin token', async () => {
    ;(window as Window & { __SURPLUSOPS_CONFIG__?: { demoAdminTokenRequired?: boolean } }).__SURPLUSOPS_CONFIG__ = {
      demoAdminTokenRequired: true,
    }
    saveDemoAdminToken('stale-token')
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: 'A valid demo admin token is required.' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    ))
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendJobCommand('DEMO-TEST', 'JOB_RESET', 'organiser'))
      .rejects.toThrow('Check the current DEMO_ADMIN_TOKEN in Railway Variables')
  })

  it('uses the saved compost capability for a previously opened compost tab', async () => {
    window.history.replaceState({}, '', '/portal/compost')
    localStorage.setItem(portalCapabilityStorageKey('DEMO-TEST'), JSON.stringify({
      compost: 'saved-compost-capability',
    }))
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await sendJobCommand('DEMO-TEST', 'COMPOST_ACCEPTED', 'composter')

    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      Authorization: 'Bearer saved-compost-capability',
    })
  })

  it('prefers the scoped capability in a shared link', async () => {
    window.history.replaceState({}, '', '/portal/compost#cap=shared-capability')
    localStorage.setItem(portalCapabilityStorageKey('DEMO-TEST'), JSON.stringify({
      compost: 'saved-compost-capability',
    }))
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await sendJobCommand('DEMO-TEST', 'COMPOST_ACCEPTED', 'composter')

    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
      Authorization: 'Bearer shared-capability',
    })
  })

  it('uses the driver capability instead of the Food Bank capability on the collection tab', async () => {
    const foodBankCapability = capability('DEMO-TEST', 'food_bank')
    const driverCapability = capability('DEMO-TEST', 'driver')
    window.history.replaceState(
      {},
      '',
      `/portal/food-bank?tab=collection#cap=${encodeURIComponent(foodBankCapability)}`,
    )
    localStorage.setItem(portalCapabilityStorageKey('DEMO-TEST'), JSON.stringify({
      food_bank: foodBankCapability,
      driver: driverCapability,
    }))
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await sendJobCommand('DEMO-TEST', 'PICKUP_CONFIRMED', 'driver', { pickup_code: '12345678' })

    const authorization = new Headers(fetchMock.mock.calls[0][1].headers).get('Authorization')
    expect(authorization).toContain(driverCapability)
    expect(authorization).not.toContain(foodBankCapability)
  })

  it('explains how to recover from a missing portal capability', async () => {
    window.history.replaceState({}, '', '/portal/compost')
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: 'A valid portal link for this job is required.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    ))
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendJobCommand('DEMO-TEST', 'COMPOST_ACCEPTED', 'composter'))
      .rejects.toThrow('Open it using the matching Share link or QR in Demo controls')
  })

  it('builds a share link bound to the rescue and portal capability', () => {
    expect(buildPortalShareHref('/portal/food-bank?tab=collection', 'DEMO-123', 'token/with+chars'))
      .toBe('/portal/food-bank?tab=collection&job=DEMO-123#cap=token%2Fwith%2Bchars')
  })

  it('reads the rescue id from a shared portal link', () => {
    expect(getLinkedJobId('?tab=collection&job=DEMO-123')).toBe('DEMO-123')
    expect(getLinkedJobId('?job=%20%20')).toBeNull()
    expect(getLinkedJobId('')).toBeNull()
  })

  it('explains fallback setup when menu extraction returns no items', () => {
    expect(menuExtractionFailureMessage({
      fallback: true,
      reason: 'gemini: not configured; nvidia: not configured',
    })).toContain('Configure a vision-capable AI provider')
  })

  it('distinguishes a provider timeout from missing provider configuration', () => {
    const message = menuExtractionFailureMessage({
      fallback: true,
      reason: 'nvidia: request timed out; gemini: not configured',
    })
    expect(message).toContain('nvidia: request timed out')
    expect(message).toContain('The configured AI provider could not process this menu')
    expect(message).not.toContain('Configure a vision-capable AI provider')
  })

  it('suggests a clearer or searchable source when a live reader finds no menu items', () => {
    expect(menuExtractionFailureMessage({ fallback: false })).toContain('searchable PDF')
  })
})
