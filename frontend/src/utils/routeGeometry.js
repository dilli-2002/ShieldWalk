// Route geometry helpers shared between the route-comparison flow and the
// existing navigation overlays. The overlap math here mirrors the Python
// implementation in backend/get-customised-routes/app.py so the frontend
// and the Lambda agree on what counts as a "meaningful alternative".

const EARTH_RADIUS_M = 6371000

export const ROUTE_OVERLAP_TOLERANCE_M = 25
export const ROUTE_ALTERNATIVE_MIN_DIFFERENCE = 0.20

export function decodePolyline(encoded) {
  if (!encoded) return []
  const coords = []
  let index = 0
  let lat = 0
  let lng = 0
  while (index < encoded.length) {
    let result = 0
    let shift = 0
    let byte
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    const dlat = result & 1 ? ~(result >> 1) : result >> 1
    lat += dlat

    result = 0
    shift = 0
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    const dlng = result & 1 ? ~(result >> 1) : result >> 1
    lng += dlng

    coords.push({ lat: lat * 1e-5, lng: lng * 1e-5 })
  }
  return coords
}

function toRad(d) {
  return (d * Math.PI) / 180
}

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const p1 = toRad(lat1)
  const p2 = toRad(lat2)
  const dphi = toRad(lat2 - lat1)
  const dlmb = toRad(lng2 - lng1)
  const a =
    Math.sin(dphi / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dlmb / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)))
}

function pointToSegmentDistanceM(pla, plo, ala, alo, bla, blo) {
  const refLat = (ala + bla) / 2
  const refLng = (alo + blo) / 2
  const phi = toRad(refLat)
  const toXY = (lat, lng) => ({
    x: toRad(lng - refLng) * EARTH_RADIUS_M * Math.cos(phi),
    y: toRad(lat - refLat) * EARTH_RADIUS_M,
  })
  const p = toXY(pla, plo)
  const a = toXY(ala, alo)
  const b = toXY(bla, blo)
  const abx = b.x - a.x
  const aby = b.y - a.y
  const ab2 = abx * abx + aby * aby
  if (ab2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / ab2),
  )
  const cx = a.x + t * abx
  const cy = a.y + t * aby
  return Math.hypot(p.x - cx, p.y - cy)
}

export function minDistanceToPolyline(lat, lng, points) {
  if (points.length < 2) {
    if (points.length === 1) {
      return haversineMeters(lat, lng, points[0].lat, points[0].lng)
    }
    return Infinity
  }
  let best = Infinity
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const d = pointToSegmentDistanceM(lat, lng, a.lat, a.lng, b.lat, b.lng)
    if (d < best) best = d
  }
  return best
}

export function routeOverlapDifference(
  candidatePoints,
  referencePoints,
  toleranceM = ROUTE_OVERLAP_TOLERANCE_M,
) {
  if (candidatePoints.length < 2 || referencePoints.length < 2) return 1
  let totalLen = 0
  let divergingLen = 0
  for (let i = 1; i < candidatePoints.length; i++) {
    const a = candidatePoints[i - 1]
    const b = candidatePoints[i]
    const segLen = haversineMeters(a.lat, a.lng, b.lat, b.lng)
    if (segLen <= 0) continue
    const midLat = (a.lat + b.lat) / 2
    const midLng = (a.lng + b.lng) / 2
    const d = minDistanceToPolyline(midLat, midLng, referencePoints)
    totalLen += segLen
    if (d > toleranceM) divergingLen += segLen
  }
  if (totalLen <= 0) return 1
  return divergingLen / totalLen
}

function getRouteEncodedPolyline(route) {
  if (!route) return ''
  return (
    route.encoded_polyline ||
    route.overview_polyline ||
    route.polyline ||
    ''
  )
}

export function pickAlternativeRoute(
  candidates,
  excludeEncoded,
  minDifference = ROUTE_ALTERNATIVE_MIN_DIFFERENCE,
) {
  if (!Array.isArray(candidates) || !candidates.length) return null
  if (!excludeEncoded) return null
  const referencePoints = decodePolyline(excludeEncoded)
  if (referencePoints.length < 2) return null

  const qualified = []
  for (const route of candidates) {
    const encoded = getRouteEncodedPolyline(route)
    if (!encoded || encoded === excludeEncoded) continue
    const candidatePoints = decodePolyline(encoded)
    const diff = routeOverlapDifference(candidatePoints, referencePoints)
    if (diff < minDifference) continue
    qualified.push({ route, diff })
  }
  if (!qualified.length) return null

  qualified.sort((a, b) => {
    const scoreDelta = (b.route.shieldwalk_score || 0) - (a.route.shieldwalk_score || 0)
    if (scoreDelta !== 0) return scoreDelta
    return b.diff - a.diff
  })
  const chosen = { ...qualified[0].route }
  chosen.overlap_difference = Math.round(qualified[0].diff * 10000) / 10000
  return chosen
}
