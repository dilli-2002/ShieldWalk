//Navigation map heading from the selected walking route polyline
// falls back to GPS movement / compass via resolveRawHeading when user is off the path.


import { resolveRawHeading } from '@/composables/useNavigationHeading'

const EARTH_RADIUS_M = 6371000
export const MAX_DISTANCE_FROM_ROUTE_M = 85

function latLngEqual(a, b) {
  return Math.abs(a.lat() - b.lat()) < 1e-5 && Math.abs(a.lng() - b.lng()) < 1e-5
}


export function decodeRoutePath(route) {
  if (!route || !window.google?.maps?.geometry?.encoding) return []

  const enc = window.google.maps.geometry.encoding

  if (route.overview_polyline) {
    try {
      return enc.decodePath(route.overview_polyline)
    } catch {
      return []
    }
  }

  const sections = route.sections
  if (!sections?.length) return []

  const out = []
  for (const sec of sections) {
    if (!sec.encoded_polyline) continue
    let part
    try {
      part = enc.decodePath(sec.encoded_polyline)
    } catch {
      continue
    }
    if (!part.length) continue
    if (out.length) {
      const last = out[out.length - 1]
      const first = part[0]
      if (latLngEqual(last, first)) {
        for (let i = 1; i < part.length; i++) out.push(part[i])
      } else {
        out.push(...part)
      }
    } else {
      out.push(...part)
    }
  }
  return out
}

/**
 * @param {google.maps.LatLng} p
 * @param {google.maps.LatLng} a
 * @param {google.maps.LatLng} b
 */
function pointToSegmentDistanceMeters(p, a, b) {
  const refLat = ((a.lat() + b.lat()) / 2) * (Math.PI / 180)
  const refLngRad = ((a.lng() + b.lng()) / 2) * (Math.PI / 180)

  function toXY(ll) {
    const phi = refLat
    const x = (ll.lng() * Math.PI) / 180 - refLngRad
    const y = (ll.lat() * Math.PI) / 180 - refLat
    return { x: x * EARTH_RADIUS_M * Math.cos(phi), y: y * EARTH_RADIUS_M }
  }

  const P = toXY(p)
  const A = toXY(a)
  const B = toXY(b)
  const abx = B.x - A.x
  const aby = B.y - A.y
  const ab2 = abx * abx + aby * aby
  if (ab2 < 1e-8) {
    return Math.hypot(P.x - A.x, P.y - A.y)
  }
  let t = ((P.x - A.x) * abx + (P.y - A.y) * aby) / ab2
  t = Math.max(0, Math.min(1, t))
  const cx = A.x + t * abx
  const cy = A.y + t * aby
  return Math.hypot(P.x - cx, P.y - cy)
}


export function bearingAlongRoute(userLatLng, path) {
  if (!path || path.length < 2) return null
  const g = window.google?.maps?.geometry?.spherical
  if (!g) return null

  const u = new window.google.maps.LatLng(userLatLng.lat, userLatLng.lng)
  let bestDist = Infinity
  let bestHeading = null

  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]
    const b = path[i + 1]
    const d = pointToSegmentDistanceMeters(u, a, b)
    if (d < bestDist) {
      bestDist = d
      const h = g.computeHeading(a, b)
      if (typeof h === 'number' && !Number.isNaN(h)) {
        bestHeading = h
      }
    }
  }

  if (bestHeading == null || bestDist > MAX_DISTANCE_FROM_ROUTE_M) return null

  let out = bestHeading % 360
  if (out < 0) out += 360
  return out
}


export function resolveNavigationHeading(coords, prevLatLng, currentLatLng, route) {
  const path = decodeRoutePath(route)
  if (path.length >= 2) {
    const routeHeading = bearingAlongRoute(currentLatLng, path)
    if (routeHeading != null) {
      return { heading: routeHeading, source: 'route' }
    }
  }
  return {
    heading: resolveRawHeading(coords, prevLatLng, currentLatLng),
    source: 'gps',
  }
}
