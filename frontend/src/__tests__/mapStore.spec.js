import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useMapStore } from '@/stores/map'

const ORIGIN_PLACE = {
  description: 'Flinders Street Station',
  latLng: { lat: -37.8183, lng: 144.9671 },
}
const DEST_PLACE = {
  description: 'Melbourne Central',
  latLng: { lat: -37.8102, lng: 144.9628 },
}
const GPS_POSITION = { lat: -37.8136, lng: 144.9631 }

function mockFetchOk(payload) {
  return vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve(payload),
  })
}

describe('map store — searchRoutes origin override', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('uses the typed origin when no override is supplied', async () => {
    const fetchSpy = mockFetchOk({ routes: [{ id: 'r1', shieldwalk_score: 80 }] })
    vi.stubGlobal('fetch', fetchSpy)

    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    await store.searchRoutes()

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const url = fetchSpy.mock.calls[0][0]
    expect(url).toContain(`origin=${encodeURIComponent('-37.8183,144.9671')}`)
    expect(url).toContain(`destination=${encodeURIComponent('-37.8102,144.9628')}`)
  })

  it('uses the GPS override coordinates when provided, keeping the original destination', async () => {
    const fetchSpy = mockFetchOk({ routes: [{ id: 'r2', shieldwalk_score: 70 }] })
    vi.stubGlobal('fetch', fetchSpy)

    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    await store.searchRoutes(GPS_POSITION)

    const url = fetchSpy.mock.calls[0][0]
    expect(url).toContain(`origin=${encodeURIComponent('-37.8136,144.9631')}`)
    expect(url).not.toContain(encodeURIComponent('-37.8183,144.9671'))
    expect(url).toContain(`destination=${encodeURIComponent('-37.8102,144.9628')}`)
  })

  it('does not search when destination is missing even with an override', async () => {
    const fetchSpy = mockFetchOk({ routes: [] })
    vi.stubGlobal('fetch', fetchSpy)

    const store = useMapStore()
    await store.searchRoutes(GPS_POSITION)

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('clears stale routes upfront when called with an override', async () => {
    const fetchSpy = mockFetchOk({ routes: [{ id: 'fresh', shieldwalk_score: 90 }] })
    vi.stubGlobal('fetch', fetchSpy)

    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    store.routes = [{ id: 'stale', shieldwalk_score: 40 }]
    store.selectedRouteIndex = 0

    await store.searchRoutes(GPS_POSITION)

    expect(store.routes).toHaveLength(1)
    expect(store.routes[0].id).toBe('fresh')
  })
})

describe('map store — clearAllNavigation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('resets all route, navigation, and reroute state in a single call', () => {
    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    store.routes = [{ id: 'a' }, { id: 'b' }]
    store.selectRoute(1)
    store.startNavigation()
    store.advanceStep()
    store.setArrived()
    store.badgePanelOpen = true
    store.isRerouting = true
    store.error = 'something bad'

    store.clearAllNavigation()

    expect(store.isNavigating).toBe(false)
    expect(store.isRerouting).toBe(false)
    expect(store.routes).toEqual([])
    expect(store.selectedRouteIndex).toBe(0)
    expect(store.currentStepIndex).toBe(0)
    expect(store.hasArrived).toBe(false)
    expect(store.badgePanelOpen).toBe(false)
    expect(store.error).toBeNull()
    expect(store.origin).toBeNull()
    expect(store.destination).toBeNull()
  })
})

describe('map store — arrival detection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('hasArrived starts as false', () => {
    const store = useMapStore()
    expect(store.hasArrived).toBe(false)
  })

  it('setArrived marks the walk as arrived without ending navigation', () => {
    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    store.routes = [{ id: 'r1', shieldwalk_score: 80 }]
    store.startNavigation()
    store.setArrived()
    expect(store.hasArrived).toBe(true)
    expect(store.isNavigating).toBe(true)
  })

  it('setArrived does not fire again once already arrived', () => {
    const store = useMapStore()
    store.startNavigation()
    store.setArrived()
    store.setArrived()
    expect(store.hasArrived).toBe(true)
  })

  it('stopNavigation clears hasArrived and ends the walk', () => {
    const store = useMapStore()
    store.startNavigation()
    store.setArrived()
    store.stopNavigation()
    expect(store.hasArrived).toBe(false)
    expect(store.isNavigating).toBe(false)
  })

  it('startNavigation resets hasArrived so a fresh walk starts clean', () => {
    const store = useMapStore()
    store.hasArrived = true
    store.startNavigation()
    expect(store.hasArrived).toBe(false)
  })
})

describe('map store — remainingDistance and remainingTime', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  const ROUTE_WITH_STEPS = {
    id: 'r1',
    shieldwalk_score: 80,
    steps: [
      { distance_value: 420 },
      { distance_value: 840 },
    ],
  }

  it('returns null for both when no route is loaded', () => {
    const store = useMapStore()
    expect(store.remainingDistance).toBeNull()
    expect(store.remainingTime).toBeNull()
  })

  it('sums all step distances before any step is advanced', () => {
    const store = useMapStore()
    store.routes = [ROUTE_WITH_STEPS]
    store.selectedRouteIndex = 0

    // 420 + 840 = 1260 m → "1.3 km"
    expect(store.remainingDistance).toBe('1.3 km')
  })

  it('computes time as ceil(totalM / 1.4 / 60) before any step is advanced', () => {
    const store = useMapStore()
    store.routes = [ROUTE_WITH_STEPS]
    store.selectedRouteIndex = 0

    // 1260 / 1.4 = 900.0000000000001 (floating point), / 60 = 15.000...02 → ceil = 16 min
    expect(store.remainingTime).toBe('16 min')
  })

  it('distance and time both decrease after advancing a step', () => {
    const store = useMapStore()
    store.routes = [ROUTE_WITH_STEPS]
    store.selectedRouteIndex = 0
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    store.routes = [ROUTE_WITH_STEPS]
    store.startNavigation()
    store.advanceStep()

    // Only step[1] remains: 840 m → "840 m"
    expect(store.remainingDistance).toBe('840 m')
    // 840 / 1.4 / 60 = 10.0 → ceil = 10 min
    expect(store.remainingTime).toBe('10 min')
  })

  it('returns "< 1 min" when remaining distance rounds down to zero minutes', () => {
    const store = useMapStore()
    // 0 m / 1.4 / 60 = 0 → ceil(0) = 0, which triggers the < 1 min branch
    store.routes = [{ id: 'short', shieldwalk_score: 90, steps: [{ distance_value: 0 }] }]
    store.selectedRouteIndex = 0
    expect(store.remainingTime).toBe('< 1 min')
  })
})

describe('map store — cancel exit from reroute mode', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('leaves no residual state after the user enters reroute mode and cancels', async () => {
    const fetchSpy = mockFetchOk({ routes: [{ id: 'reroute', shieldwalk_score: 65 }] })
    vi.stubGlobal('fetch', fetchSpy)

    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    store.routes = [{ id: 'original', shieldwalk_score: 80 }]
    store.startNavigation()

    // Simulate the MapScreen reroute handler entering reroute mode.
    store.stopNavigation()
    store.isRerouting = true
    await store.searchRoutes(GPS_POSITION)

    expect(store.isRerouting).toBe(true)
    expect(store.routes).toHaveLength(1)
    expect(store.routes[0].id).toBe('reroute')
    expect(store.isNavigating).toBe(false)

    // User taps Cancel in RouteSelector.
    store.clearAllNavigation()

    expect(store.isRerouting).toBe(false)
    expect(store.isNavigating).toBe(false)
    expect(store.routes).toEqual([])
    expect(store.origin).toBeNull()
    expect(store.destination).toBeNull()
  })

  it('clears isRerouting when the user picks one of the new routes and starts navigation', async () => {
    const fetchSpy = mockFetchOk({ routes: [{ id: 'r1', shieldwalk_score: 75 }] })
    vi.stubGlobal('fetch', fetchSpy)

    const store = useMapStore()
    store.setOrigin(ORIGIN_PLACE)
    store.setDestination(DEST_PLACE)
    store.isRerouting = true
    await store.searchRoutes(GPS_POSITION)

    store.startNavigation()

    expect(store.isRerouting).toBe(false)
    expect(store.isNavigating).toBe(true)
    expect(store.currentStepIndex).toBe(0)
  })
})
