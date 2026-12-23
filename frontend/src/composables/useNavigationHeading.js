//First-person navigation: map heading follows direction of walking, not phone compass.
//GPS movement bearing -> device heading fallback when barely moving.


const MIN_SPEED_MS = 0.25
// minimum displacement between fixes to trust movement bearing.
const MIN_MOVE_M = 1
const SMOOTH_ALPHA = 1

function norm360(deg) {
  let h = deg % 360
  if (h < 0) h += 360
  return h
}


export function resolveRawHeading(coords, prevLatLng, currentLatLng) {
  if (!coords) return null

  const g = window.google?.maps?.geometry?.spherical
  if (g && prevLatLng) {
    const from = new window.google.maps.LatLng(prevLatLng.lat, prevLatLng.lng)
    const to = new window.google.maps.LatLng(currentLatLng.lat, currentLatLng.lng)
    const dist = g.computeDistanceBetween(from, to)
    if (dist >= MIN_MOVE_M) {
      const h = g.computeHeading(from, to)
      if (typeof h === 'number' && !Number.isNaN(h)) {
        return norm360(h)
      }
    }
  }

  const heading = coords.heading
  const speed = coords.speed
  if (
    typeof heading === 'number' &&
    !Number.isNaN(heading) &&
    heading >= 0 &&
    heading <= 360
  ) {
    if (speed == null || speed >= MIN_SPEED_MS) {
      return norm360(heading)
    }
  }

  return null
}

// circular EMA to reduce jitter.
export function smoothHeading(prevSmoothed, newHeading, alpha = SMOOTH_ALPHA) {
  if (newHeading == null || Number.isNaN(newHeading)) return prevSmoothed
  if (prevSmoothed == null || Number.isNaN(prevSmoothed)) return norm360(newHeading)

  let diff = newHeading - prevSmoothed
  while (diff > 180) diff -= 360
  while (diff < -180) diff += 360

  return norm360(prevSmoothed + alpha * diff)
}

export const navigationHeadingConfig = {
  MIN_SPEED_MS,
  MIN_MOVE_M,
  // ema when using GPS movement / compass.
  SMOOTH_ALPHA,
  // ema when heading comes from route polyline.
  ROUTE_SMOOTH_ALPHA: 0.82,
  NAV_ZOOM: 17,
  BROWSE_ZOOM: 14,
  // 3d-style forward view while walking (vector maps).
  NAV_TILT: 30,
}
