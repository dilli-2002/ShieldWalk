import { reactive } from 'vue'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL
const STORAGE_KEY = 'sw_polygon_cache_v1'
const REGION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_REGIONS = 5
const SAFETY_MARGIN_KM = 1
const DEFAULT_RADIUS_KM = 10
const ROUTE_SAMPLE_SPACING_M = 500
const RESOLVE_SAMPLE_SPACING_M = 150

function haversineKm(a, b) {
  const R = 6371
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
}

// ray casting against a single ring (array of [lng, lat])
function pointInRing(lng, lat, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function pointInGeometry(lng, lat, geometry) {
  if (!geometry) return false
  if (geometry.type === 'Polygon') {
    const [outer, ...holes] = geometry.coordinates
    if (!pointInRing(lng, lat, outer)) return false
    return !holes.some((h) => pointInRing(lng, lat, h))
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.some((poly) => {
      const [outer, ...holes] = poly
      if (!pointInRing(lng, lat, outer)) return false
      return !holes.some((h) => pointInRing(lng, lat, h))
    })
  }
  return false
}

const state = reactive({
  regions: [],
  index: new Map(),
  isFetching: false,
})

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (!parsed?.regions) return
    const now = Date.now()
    const fresh = parsed.regions.filter((r) => now - r.fetched_at < REGION_TTL_MS)
    state.regions = fresh
    rebuildIndex()
  } catch {
    /* ignore corrupt cache */
  }
}

function persist() {
  try {
    const payload = {
      regions: state.regions.map((r) => ({
        center: r.center,
        radius_km: r.radius_km,
        fetched_at: r.fetched_at,
        feature_ids: Array.from(r.feature_ids),
        features: r.features,
      })),
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    /* quota exceeded — drop oldest and retry once */
    if (state.regions.length > 1) {
      state.regions.shift()
      rebuildIndex()
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ regions: state.regions }),
        )
      } catch {
        /* give up */
      }
    }
  }
}

function rebuildIndex() {
  state.index = new Map()
  for (const region of state.regions) {
    const ids = region.feature_ids instanceof Set
      ? region.feature_ids
      : new Set(region.feature_ids)
    region.feature_ids = ids
    for (const feature of region.features) {
      if (!state.index.has(feature.id)) {
        state.index.set(feature.id, feature)
      }
    }
  }
}

function isPointCovered(lat, lng) {
  const point = { lat, lng }
  return state.regions.some(
    (r) => haversineKm(r.center, point) <= r.radius_km - SAFETY_MARGIN_KM,
  )
}

function isRouteCovered(polyline) {
  if (!polyline?.length) return true
  const samples = sampleLatLngs(polyline, ROUTE_SAMPLE_SPACING_M)
  return samples.every((p) => isPointCovered(p.lat, p.lng))
}

function sampleLatLngs(latLngs, spacingM) {
  if (!latLngs?.length) return []
  const out = [latLngs[0]]
  let acc = 0
  for (let i = 1; i < latLngs.length; i++) {
    const seg = haversineKm(latLngs[i - 1], latLngs[i]) * 1000
    acc += seg
    if (acc >= spacingM) {
      out.push(latLngs[i])
      acc = 0
    }
  }
  if (out[out.length - 1] !== latLngs[latLngs.length - 1]) {
    out.push(latLngs[latLngs.length - 1])
  }
  return out
}

async function fetchRegion(lat, lng, radiusKm = DEFAULT_RADIUS_KM) {
  const url = `${API_BASE_URL}/vic-sa-polygons?lat=${lat}&lng=${lng}&radius_km=${radiusKm}`
  const resp = await fetch(url)
  if (!resp.ok) throw new Error(`polygon fetch failed: HTTP ${resp.status}`)
  const data = await resp.json()
  const features = Array.isArray(data.features) ? data.features : []
  const region = {
    center: { lat, lng },
    radius_km: data.radius_km ?? radiusKm,
    fetched_at: Date.now(),
    feature_ids: new Set(features.map((f) => f.id)),
    features,
  }
  return region
}

function mergeRegion(region) {
  state.regions.push(region)
  while (state.regions.length > MAX_REGIONS) {
    state.regions.shift()
  }
  rebuildIndex()
  persist()
}

async function ensurePointCoverage(lat, lng) {
  if (isPointCovered(lat, lng)) return
  if (state.isFetching) return
  state.isFetching = true
  try {
    const region = await fetchRegion(lat, lng)
    mergeRegion(region)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[polygon-cache] point coverage fetch failed', e)
  } finally {
    state.isFetching = false
  }
}

async function ensureRouteCoverage(polyline) {
  if (!polyline?.length || isRouteCovered(polyline)) return
  const samples = sampleLatLngs(polyline, ROUTE_SAMPLE_SPACING_M)
  const uncovered = samples.filter((p) => !isPointCovered(p.lat, p.lng))
  if (!uncovered.length) return
  // greedy: fetch around midpoint of uncovered samples; max 3 fetches
  const fetches = []
  let pending = [...uncovered]
  while (pending.length && fetches.length < 3) {
    const mid = pending[Math.floor(pending.length / 2)]
    fetches.push(fetchRegion(mid.lat, mid.lng).then(mergeRegion))
    pending = pending.filter((p) => haversineKm(p, mid) > DEFAULT_RADIUS_KM - SAFETY_MARGIN_KM)
  }
  state.isFetching = true
  try {
    await Promise.all(fetches)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[polygon-cache] route coverage fetch failed', e)
  } finally {
    state.isFetching = false
  }
}

function resolveSa2(lat, lng) {
  for (const feature of state.index.values()) {
    if (pointInGeometry(lng, lat, feature.geometry)) {
      return {
        id: feature.id,
        name: feature.properties?.name || 'this area',
        sa3_code: feature.properties?.sa3_code || null,
      }
    }
  }
  return null
}

let initialised = false
function init() {
  if (initialised) return
  initialised = true
  loadFromStorage()
}

export function usePolygonCache() {
  init()
  return {
    state,
    isPointCovered,
    isRouteCovered,
    ensurePointCoverage,
    ensureRouteCoverage,
    resolveSa2,
    sampleLatLngs,
    RESOLVE_SAMPLE_SPACING_M,
  }
}
