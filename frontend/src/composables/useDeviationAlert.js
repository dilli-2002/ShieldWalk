import { ref, watch } from 'vue'
import { haversineM } from './useDirectionalSensors'

const DEVIATION_THRESHOLD_M = 50
const DEBOUNCE_MS = 10000
const RE_ALERT_DELTA_M = 100
const REJOIN_THRESHOLD_M = 20
const WALKING_SPEED_MS = 1.4

// Projects a lat/lng point onto the segment AB using a local Cartesian plane.
// Returns the nearest point on the segment and the distance to it in metres.
function nearestOnSegment(pLat, pLng, a, b) {
  const R = 6371000
  const refLat = ((a.lat + b.lat) / 2) * (Math.PI / 180)
  const refLngRad = ((a.lng + b.lng) / 2) * (Math.PI / 180)
  const toXY = (lat, lng) => ({
    x: ((lng * Math.PI) / 180 - refLngRad) * R * Math.cos(refLat),
    y: ((lat * Math.PI) / 180 - refLat) * R,
  })
  const fromXY = (x, y) => ({
    lat: (y / R + refLat) * (180 / Math.PI),
    lng: (x / (R * Math.cos(refLat)) + refLngRad) * (180 / Math.PI),
  })
  const P = toXY(pLat, pLng)
  const A = toXY(a.lat, a.lng)
  const B = toXY(b.lat, b.lng)
  const abx = B.x - A.x
  const aby = B.y - A.y
  const ab2 = abx * abx + aby * aby
  const t = ab2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * abx + (P.y - A.y) * aby) / ab2))
  const cx = A.x + t * abx
  const cy = A.y + t * aby
  return { point: fromXY(cx, cy), dist: Math.hypot(P.x - cx, P.y - cy) }
}

function pointToSegmentDistM(pLat, pLng, aLat, aLng, bLat, bLng) {
  return nearestOnSegment(pLat, pLng, { lat: aLat, lng: aLng }, { lat: bLat, lng: bLng }).dist
}

export function distanceToPolylineM(lat, lng, path) {
  if (!path || path.length < 2) return Infinity
  let best = Infinity
  for (let i = 0; i < path.length - 1; i++) {
    const d = pointToSegmentDistM(lat, lng, path[i].lat, path[i].lng, path[i + 1].lat, path[i + 1].lng)
    if (d < best) best = d
  }
  return best
}

// Returns the nearest point on the polyline to (lat, lng), plus its distance.
// Returns null for paths shorter than 2 points.
export function nearestPointOnPolyline(lat, lng, path) {
  if (!path || path.length < 2) return null
  let best = { point: null, distance: Infinity }
  for (let i = 0; i < path.length - 1; i++) {
    const { point, dist } = nearestOnSegment(lat, lng, path[i], path[i + 1])
    if (dist < best.distance) best = { point, distance: dist }
  }
  return best
}

// Accepts refs or computed values: userPosition ({ lat, lng } or null), isNavigating (boolean), routePath (array of { lat, lng })
export function useDeviationAlert(userPosition, isNavigating, routePath) {
  const isOffRoute = ref(false)
  const distanceFromRoute = ref(0)
  const isReturning = ref(false)
  const returnPath = ref(null)
  const returnEta = ref(null)
  const rejoinConfirmed = ref(false)
  const isMinimized = ref(false)

  let debounceTimer = null
  let dismissDistance = null
  let rejoinPoint = null
  let rejoinToastTimer = null

  function clearDebounce() {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  function dismissAlert() {
    isOffRoute.value = false
    isMinimized.value = false
    dismissDistance = distanceFromRoute.value
    clearDebounce()
  }

  function minimizeAlert() {
    isMinimized.value = true
  }

  function expandAlert() {
    isMinimized.value = false
  }

  function initiateReturn() {
    const pos = userPosition.value
    const path = routePath.value
    if (!pos || !path || path.length < 2) return
    const nearest = nearestPointOnPolyline(pos.lat, pos.lng, path)
    if (!nearest) return
    rejoinPoint = nearest.point
    returnPath.value = [{ lat: pos.lat, lng: pos.lng }, nearest.point]
    returnEta.value = Math.round(nearest.distance / WALKING_SPEED_MS)
    isOffRoute.value = false
    isReturning.value = true
    dismissDistance = null
    clearDebounce()
  }

  function clearReturn() {
    isReturning.value = false
    returnPath.value = null
    returnEta.value = null
    rejoinPoint = null
  }

  // Deviation detection watch
  watch(
    [userPosition, isNavigating, routePath],
    ([pos, navigating, path]) => {
      if (!navigating || !pos) {
        clearDebounce()
        isOffRoute.value = false
        distanceFromRoute.value = 0
        dismissDistance = null
        return
      }

      if (!path || path.length < 2) return

      const dist = distanceToPolylineM(pos.lat, pos.lng, path)
      distanceFromRoute.value = dist

      if (dist <= DEVIATION_THRESHOLD_M) {
        clearDebounce()
        isOffRoute.value = false
        dismissDistance = null
        return
      }

      // Alert is already showing, nothing more to do
      if (isOffRoute.value) return

      // Skip deviation check while actively returning
      if (isReturning.value) return

      // If dismissed, only re-alert once the user has moved RE_ALERT_DELTA_M further away
      if (dismissDistance !== null) {
        if (dist - dismissDistance < RE_ALERT_DELTA_M) return
        dismissDistance = null
      }

      if (!debounceTimer) {
        debounceTimer = setTimeout(() => {
          debounceTimer = null
          const pos = userPosition.value
          const navigating = isNavigating.value
          const path = routePath.value
          if (!navigating || !pos || !path || path.length < 2) return
          if (distanceToPolylineM(pos.lat, pos.lng, path) > DEVIATION_THRESHOLD_M) {
            isOffRoute.value = true
          }
        }, DEBOUNCE_MS)
      }
    },
    { deep: true, immediate: true },
  )

  // Re-join detection watch
  watch(
    userPosition,
    (pos) => {
      if (!isReturning.value || !rejoinPoint || !pos) return
      const dist = haversineM(pos.lat, pos.lng, rejoinPoint.lat, rejoinPoint.lng)
      if (dist <= REJOIN_THRESHOLD_M) {
        clearReturn()
        isMinimized.value = false
        rejoinConfirmed.value = true
        if (rejoinToastTimer) clearTimeout(rejoinToastTimer)
        rejoinToastTimer = setTimeout(() => {
          rejoinConfirmed.value = false
          rejoinToastTimer = null
        }, 3000)
      }
    },
    { deep: true },
  )

  watch(isNavigating, (navigating) => {
    if (!navigating) {
      clearDebounce()
      clearReturn()
      isOffRoute.value = false
      distanceFromRoute.value = 0
      dismissDistance = null
      isMinimized.value = false
    }
  })

  return {
    isOffRoute,
    distanceFromRoute,
    isReturning,
    returnPath,
    returnEta,
    rejoinConfirmed,
    isMinimized,
    dismissAlert,
    initiateReturn,
    minimizeAlert,
    expandAlert,
  }
}
