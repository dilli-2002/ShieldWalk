import { computed } from 'vue'

// Skip sensors further than this, even if they are the nearest in that direction.
const MAX_DISTANCE_M = 500

// Straight-line distance in metres between two lat/lng points.
export function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

// Thresholds are based on total pedestrians counted in the past hour by the sensor.
// These should be validated against real Melbourne sensor data before going to production.
export function activityLevel(count) {
  if (count >= 100) return 'Busy'
  if (count >= 20) return 'Moderate'
  return 'Quiet'
}

// Green means people are around (safer). Red means the area is quiet (fewer people).
export function activityColor(level) {
  if (level === 'Busy') return '#34A853'
  if (level === 'Moderate') return '#FBBC04'
  return '#EA4335'
}

// Plain-language summary shown in the badge detail panel.
export function activitySummary(level) {
  if (level === 'Busy') return 'Lots of activity here at the moment'
  if (level === 'Moderate') return 'Some pedestrian activity in this area'
  return 'Pretty quiet right now, not many people around'
}

function nearestIn(sensors, userLat, userLng, filterFn) {
  let best = null
  let bestDist = Infinity
  for (const s of sensors) {
    if (!filterFn(s.latitude, s.longitude)) continue
    const d = haversineM(userLat, userLng, s.latitude, s.longitude)
    if (d > MAX_DISTANCE_M || d >= bestDist) continue
    bestDist = d
    best = s
  }
  if (!best) return null
  const level = activityLevel(best.total_of_directions)
  return {
    sensor: best,
    distanceM: Math.round(bestDist),
    level,
    color: activityColor(level),
  }
}

// Half-plane split: N = sensor has higher lat, E = higher lng, etc.
export function useDirectionalSensors(userPosition, sensors) {
  return computed(() => {
    const pos = userPosition.value
    const list = sensors.value
    if (!pos || !list?.length) return { N: null, S: null, E: null, W: null }
    const { lat, lng } = pos
    return {
      N: nearestIn(list, lat, lng, (sLat) => sLat > lat),
      S: nearestIn(list, lat, lng, (sLat) => sLat < lat),
      E: nearestIn(list, lat, lng, (_sLat, sLng) => sLng > lng),
      W: nearestIn(list, lat, lng, (_sLat, sLng) => sLng < lng),
    }
  })
}
