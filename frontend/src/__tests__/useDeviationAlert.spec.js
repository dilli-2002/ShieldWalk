import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, nextTick } from 'vue'
import { distanceToPolylineM, nearestPointOnPolyline, useDeviationAlert } from '@/composables/useDeviationAlert'

// Simple east-west route through Melbourne CBD
const ROUTE_START = { lat: -37.8136, lng: 144.9631 }
const ROUTE_END = { lat: -37.8136, lng: 144.9731 }
const ROUTE_MID = { lat: -37.8136, lng: 144.9681 }
const PATH = [ROUTE_START, ROUTE_END]

// Positions south of the route (1 degree lat is roughly 111,111m)
const OFF_60M = { lat: -37.8136 - 60 / 111111, lng: 144.9681 }
const OFF_140M = { lat: -37.8136 - 140 / 111111, lng: 144.9681 }
const OFF_165M = { lat: -37.8136 - 165 / 111111, lng: 144.9681 }

describe('distanceToPolylineM', () => {
  it('returns Infinity for an empty path', () => {
    expect(distanceToPolylineM(ROUTE_MID.lat, ROUTE_MID.lng, [])).toBe(Infinity)
  })

  it('returns Infinity for a single-point path', () => {
    expect(distanceToPolylineM(ROUTE_MID.lat, ROUTE_MID.lng, [ROUTE_START])).toBe(Infinity)
  })

  it('returns near-zero for a point sitting on the segment', () => {
    expect(distanceToPolylineM(ROUTE_MID.lat, ROUTE_MID.lng, PATH)).toBeLessThan(1)
  })

  it('returns approximately 60 m for a point 60 m off the route', () => {
    const d = distanceToPolylineM(OFF_60M.lat, OFF_60M.lng, PATH)
    expect(d).toBeGreaterThan(55)
    expect(d).toBeLessThan(65)
  })
})

describe('nearestPointOnPolyline', () => {
  it('returns null for an empty path', () => {
    expect(nearestPointOnPolyline(ROUTE_MID.lat, ROUTE_MID.lng, [])).toBeNull()
  })

  it('returns null for a single-point path', () => {
    expect(nearestPointOnPolyline(ROUTE_MID.lat, ROUTE_MID.lng, [ROUTE_START])).toBeNull()
  })

  it('returns a distance near zero for a point on the segment', () => {
    const result = nearestPointOnPolyline(ROUTE_MID.lat, ROUTE_MID.lng, PATH)
    expect(result.distance).toBeLessThan(1)
  })

  it('returns approximately 60 m for a point 60 m off the route', () => {
    const result = nearestPointOnPolyline(OFF_60M.lat, OFF_60M.lng, PATH)
    expect(result.distance).toBeGreaterThan(55)
    expect(result.distance).toBeLessThan(65)
  })

  it('returns a point close to the route for an off-route position', () => {
    const result = nearestPointOnPolyline(OFF_60M.lat, OFF_60M.lng, PATH)
    expect(result.point.lat).toBeCloseTo(ROUTE_MID.lat, 3)
    expect(result.point.lng).toBeCloseTo(ROUTE_MID.lng, 3)
  })
})

describe('useDeviationAlert', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup(posValue, navigatingValue, path = PATH) {
    const pos = ref(posValue)
    const navigating = ref(navigatingValue)
    const routePath = ref(path)
    const result = useDeviationAlert(pos, navigating, routePath)
    return { ...result, pos, navigating, routePath }
  }

  it('does not alert when not navigating', () => {
    const { isOffRoute } = setup(OFF_60M, false)
    vi.advanceTimersByTime(15000)
    expect(isOffRoute.value).toBe(false)
  })

  it('does not alert immediately when off route', () => {
    const { isOffRoute } = setup(OFF_60M, true)
    expect(isOffRoute.value).toBe(false)
  })

  it('alerts after 10 seconds of sustained off-route position', () => {
    const { isOffRoute } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(true)
  })

  it('does not alert if user returns on route within 10 seconds', async () => {
    const { isOffRoute, pos } = setup(OFF_60M, true)
    vi.advanceTimersByTime(5000)
    pos.value = ROUTE_MID
    await nextTick()
    vi.advanceTimersByTime(6000)
    expect(isOffRoute.value).toBe(false)
  })

  it('clears the alert when user returns on route', async () => {
    const { isOffRoute, pos } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(true)
    pos.value = ROUTE_MID
    await nextTick()
    expect(isOffRoute.value).toBe(false)
  })

  it('dismissAlert hides the alert', () => {
    const { isOffRoute, dismissAlert } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(true)
    dismissAlert()
    expect(isOffRoute.value).toBe(false)
  })

  it('does not re-alert when deviation is less than 100 m past the dismiss point', async () => {
    const { isOffRoute, dismissAlert, pos } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    dismissAlert()
    // 80 m further from the dismiss point, not enough to re-alert
    pos.value = OFF_140M
    await nextTick()
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(false)
  })

  it('re-alerts when deviation exceeds 100 m past the dismiss point', async () => {
    const { isOffRoute, dismissAlert, pos } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    dismissAlert()
    // 105 m further from the dismiss point, triggers re-alert
    pos.value = OFF_165M
    await nextTick()
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(true)
  })

  it('clears the alert when navigation ends', async () => {
    const { isOffRoute, navigating } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(true)
    navigating.value = false
    await nextTick()
    expect(isOffRoute.value).toBe(false)
  })

  it('initiateReturn sets isReturning and returnPath', () => {
    const { isOffRoute, isReturning, returnPath, initiateReturn } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    expect(isOffRoute.value).toBe(true)
    initiateReturn()
    expect(isReturning.value).toBe(true)
    expect(isOffRoute.value).toBe(false)
    expect(returnPath.value).toHaveLength(2)
    expect(returnPath.value[0]).toMatchObject({ lat: OFF_60M.lat, lng: OFF_60M.lng })
  })

  it('initiateReturn sets returnEta based on distance', () => {
    const { returnEta, initiateReturn } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    initiateReturn()
    // ~60m at 1.4 m/s is ~43 seconds
    expect(returnEta.value).toBeGreaterThan(30)
    expect(returnEta.value).toBeLessThan(60)
  })

  it('auto-resumes when within 20 m of the rejoin point', async () => {
    const { isReturning, initiateReturn, pos } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    initiateReturn()
    expect(isReturning.value).toBe(true)
    pos.value = ROUTE_MID
    await nextTick()
    expect(isReturning.value).toBe(false)
  })

  it('sets rejoinConfirmed briefly after auto-resume', async () => {
    const { rejoinConfirmed, isReturning, initiateReturn, pos } = setup(OFF_60M, true)
    vi.advanceTimersByTime(10000)
    initiateReturn()
    pos.value = ROUTE_MID
    await nextTick()
    expect(isReturning.value).toBe(false)
    expect(rejoinConfirmed.value).toBe(true)
    vi.advanceTimersByTime(3000)
    expect(rejoinConfirmed.value).toBe(false)
  })
})
