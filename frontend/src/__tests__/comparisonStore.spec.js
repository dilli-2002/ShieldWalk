import { beforeEach, describe, expect, it } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useComparisonStore } from '@/stores/comparison'
import {
  decodePolyline,
  routeOverlapDifference,
  pickAlternativeRoute,
  ROUTE_ALTERNATIVE_MIN_DIFFERENCE,
} from '@/utils/routeGeometry'

// Mirrors the Python encoder so tests don't depend on a fixture file.
function encodePolyline(points) {
  const encodeUnsigned = (u) => {
    let chunks = ''
    while (u >= 0x20) {
      chunks += String.fromCharCode((0x20 | (u & 0x1f)) + 63)
      u >>= 5
    }
    chunks += String.fromCharCode(u + 63)
    return chunks
  }
  let result = ''
  let prevLat = 0
  let prevLng = 0
  for (const { lat, lng } of points) {
    const ilat = Math.round(lat * 1e5)
    const ilng = Math.round(lng * 1e5)
    const dlat = ilat - prevLat
    const dlng = ilng - prevLng
    prevLat = ilat
    prevLng = ilng
    const slat = dlat < 0 ? ~(dlat << 1) : dlat << 1
    const slng = dlng < 0 ? ~(dlng << 1) : dlng << 1
    result += encodeUnsigned(slat) + encodeUnsigned(slng)
  }
  return result
}

const SAVED_PTS = [
  { lat: -37.8183, lng: 144.9671 },
  { lat: -37.8170, lng: 144.9671 },
  { lat: -37.8160, lng: 144.9671 },
  { lat: -37.8150, lng: 144.9671 },
]

const ALT_PTS = [
  { lat: -37.8183, lng: 144.9671 },
  { lat: -37.8170, lng: 144.9685 },
  { lat: -37.8160, lng: 144.9685 },
  { lat: -37.8150, lng: 144.9671 },
]

describe('routeGeometry', () => {
  it('decodePolyline round-trips a hand-rolled encoding', () => {
    const encoded = encodePolyline(SAVED_PTS)
    const decoded = decodePolyline(encoded)
    expect(decoded.length).toBe(SAVED_PTS.length)
    decoded.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(SAVED_PTS[i].lat, 4)
      expect(p.lng).toBeCloseTo(SAVED_PTS[i].lng, 4)
    })
  })

  it('overlap difference is ~0 for identical paths', () => {
    expect(routeOverlapDifference(SAVED_PTS, SAVED_PTS)).toBeCloseTo(0, 2)
  })

  it('overlap difference is high for clearly different paths', () => {
    expect(routeOverlapDifference(ALT_PTS, SAVED_PTS)).toBeGreaterThan(0.2)
  })

  it('pickAlternativeRoute returns null when only candidate hugs the saved path', () => {
    const result = pickAlternativeRoute(
      [{ shieldwalk_score: 80, overview_polyline: encodePolyline(SAVED_PTS) }],
      encodePolyline(SAVED_PTS),
    )
    expect(result).toBeNull()
  })

  it('pickAlternativeRoute returns the highest-scoring divergent candidate', () => {
    const altEncoded = encodePolyline(ALT_PTS)
    const result = pickAlternativeRoute(
      [
        { shieldwalk_score: 60, overview_polyline: encodePolyline(SAVED_PTS) },
        { shieldwalk_score: 88, overview_polyline: altEncoded },
      ],
      encodePolyline(SAVED_PTS),
    )
    expect(result).not.toBeNull()
    expect(result.shieldwalk_score).toBe(88)
    expect(result.overlap_difference).toBeGreaterThan(ROUTE_ALTERNATIVE_MIN_DIFFERENCE)
  })

  it('pickAlternativeRoute returns null with no exclude polyline', () => {
    expect(pickAlternativeRoute([{ overview_polyline: 'abc' }], '')).toBeNull()
    expect(pickAlternativeRoute([{ overview_polyline: 'abc' }], null)).toBeNull()
  })
})

// Swap-banner state. MapScreen activates the store after the Lambda
// returns both the saved route (re-scored under today's conditions) and
// today's top live candidates. The store computes the comfort delta and
// tracks which side is currently shown on the map.
describe('comparisonStore — saved-route swap banner', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  const SAVED_ROUTE = {
    shieldwalk_score: 72,
    overview_polyline: encodePolyline(SAVED_PTS),
    summary: 'Saved route',
    duration_text: '12 min',
    distance_text: '900 m',
  }
  const BEST_ROUTE = {
    shieldwalk_score: 88,
    overview_polyline: encodePolyline(ALT_PTS),
    summary: 'Best today',
    duration_text: '14 min',
    distance_text: '1.0 km',
  }
  const SECOND_BEST_ROUTE = {
    shieldwalk_score: 82,
    overview_polyline: encodePolyline(ALT_PTS),
    summary: 'Second pick',
  }

  it('starts inactive with no routes', () => {
    const store = useComparisonStore()
    expect(store.isActive).toBe(false)
    expect(store.savedRoute).toBeNull()
    expect(store.todaysLiveRoutes).toEqual([])
    expect(store.bestRoute).toBeNull()
    expect(store.showSwapBanner).toBe(false)
  })

  it('activate stores both sides and exposes the comfort delta', () => {
    const store = useComparisonStore()
    store.activate({
      savedRouteId: 'r-1',
      savedRouteName: 'Work walk',
      savedRoute: SAVED_ROUTE,
      todaysLiveRoutes: [BEST_ROUTE, SECOND_BEST_ROUTE],
    })
    expect(store.isActive).toBe(true)
    expect(store.savedRoute).toMatchObject(SAVED_ROUTE)
    expect(store.bestRoute).toMatchObject(BEST_ROUTE)
    expect(store.savedRouteId).toBe('r-1')
    expect(store.savedRouteName).toBe('Work walk')
    // Default lands on the saved side so the user sees their familiar route first.
    expect(store.showing).toBe('saved')
    // (88 - 72) / 72 = 22.22% → rounded to 22.
    expect(store.comfortDeltaPercent).toBe(22)
    expect(store.showSwapBanner).toBe(true)
  })

  it('activate with no live routes resets instead of half-activating', () => {
    const store = useComparisonStore()
    store.activate({
      savedRouteId: 'r-2',
      savedRoute: SAVED_ROUTE,
      todaysLiveRoutes: [],
    })
    expect(store.isActive).toBe(false)
    expect(store.savedRoute).toBeNull()
  })

  it('activate with a missing saved route resets', () => {
    const store = useComparisonStore()
    store.activate({
      todaysLiveRoutes: [BEST_ROUTE],
      savedRoute: null,
    })
    expect(store.isActive).toBe(false)
  })

  it('swapToBest and undoSwap flip the showing flag', () => {
    const store = useComparisonStore()
    store.activate({
      savedRoute: SAVED_ROUTE,
      todaysLiveRoutes: [BEST_ROUTE],
    })
    expect(store.showing).toBe('saved')
    store.swapToBest()
    expect(store.showing).toBe('best')
    store.undoSwap()
    expect(store.showing).toBe('saved')
  })

  it('hides the banner when today\'s best does not beat the saved score', () => {
    const store = useComparisonStore()
    store.activate({
      savedRoute: { ...SAVED_ROUTE, shieldwalk_score: 90 },
      todaysLiveRoutes: [{ ...BEST_ROUTE, shieldwalk_score: 80 }],
    })
    expect(store.isActive).toBe(true)
    expect(store.comfortDeltaPercent).toBeNull()
    expect(store.showSwapBanner).toBe(false)
  })

  it('hides the banner when either score is missing', () => {
    const store = useComparisonStore()
    store.activate({
      savedRoute: { ...SAVED_ROUTE, shieldwalk_score: null },
      todaysLiveRoutes: [BEST_ROUTE],
    })
    expect(store.comfortDeltaPercent).toBeNull()
    expect(store.showSwapBanner).toBe(false)
  })

  it('reset clears all swap-banner state', () => {
    const store = useComparisonStore()
    store.activate({
      savedRoute: SAVED_ROUTE,
      todaysLiveRoutes: [BEST_ROUTE],
    })
    store.swapToBest()
    store.reset()
    expect(store.isActive).toBe(false)
    expect(store.savedRoute).toBeNull()
    expect(store.todaysLiveRoutes).toEqual([])
    expect(store.showing).toBe('saved')
    expect(store.showSwapBanner).toBe(false)
  })
})
