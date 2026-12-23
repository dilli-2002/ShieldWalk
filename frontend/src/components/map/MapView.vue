<script setup>
import { ref, onMounted, watch, watchEffect, onUnmounted } from 'vue'
import { Geolocation } from '@capacitor/geolocation'
import { MarkerClusterer } from '@googlemaps/markerclusterer'
import { initGoogleMaps } from '@/services/googleMaps'
import { getMapStyleForTheme } from '@/services/mapStyles'
import { useMapStore } from '@/stores/map'
import { useSensorStore } from '@/stores/sensor'
import { useThemeStore } from '@/stores/theme'
import { useHelpLocationsStore } from '@/stores/helpLocations'
import { useBoundaryStore } from '@/stores/boundary'
import { usePoliceStore } from '@/stores/police'
import { smoothHeading, navigationHeadingConfig } from '@/composables/useNavigationHeading'
import { resolveNavigationHeading } from '@/composables/useRouteHeading'
import { usePolygonCache } from '@/composables/usePolygonCache'
import { useCrimeInsightStore } from '@/stores/crimeInsight'
import CrimeInsightToast from '@/components/map/CrimeInsightToast.vue'
import CrimeInsightSheet from '@/components/map/CrimeInsightSheet.vue'

const props = defineProps({
  showSensors: { type: Boolean, default: true },
  helpTypeFilters: { type: Array, default: () => ['shelter', 'hospital', 'transport'] },
  showPolice: { type: Boolean, default: true },
  returnPath: { type: Array, default: null },
})

const emit = defineEmits(['section-tap'])

function haversine_m(lat1, lng1, lat2, lng2) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

const mapContainer = ref(null)
const mapStore = useMapStore()
const sensorStore = useSensorStore()
const themeStore = useThemeStore()
const helpLocationsStore = useHelpLocationsStore()
const boundaryStore = useBoundaryStore()
const policeStore = usePoliceStore()
const crimeInsightStore = useCrimeInsightStore()
const polygonCache = usePolygonCache()

let lastSa2Id = null
let lastResolvePos = null
const SA2_RESOLVE_THROTTLE_M = 50
const isLoading = ref(true)
const selectedLocation = ref(null)

let map = null
let returnPolyline = null
let routePolylines = []
let routeMarkers = []
let userMarker = null
let geolocationWatchId = null
let lastUserLatLng = null
let sensorMarkers = []
let sensorClusterer = null
let sensorInfoWindow = null
let helpMarkers = []
let policeMarker = null
let initialHelpFetchDone = false
let emptyToastTimer = null

const showEmptyToast = ref(false)

// Phase 8u — only surface the empty-help-locations toast once the user has
// actually planned a route. The mount-time bootstrap fetch (CBD default,
// pre-GPS) was firing this toast on first paint even though the user hadn't
// touched the search inputs — pure noise. Tied to routes.length so the
// message appears in the context where it's useful: "your route start has
// no nearby open help locations".
watch(
  () => helpLocationsStore.emptyMessage,
  (msg) => {
    clearTimeout(emptyToastTimer)
    if (msg && !helpLocationsStore.isLoading && mapStore.routes.length > 0) {
      showEmptyToast.value = true
      emptyToastTimer = setTimeout(() => {
        showEmptyToast.value = false
      }, 3500)
    } else {
      showEmptyToast.value = false
    }
  },
)

const HELP_MARKER_CONFIG = {
  shelter: { color: '#34A853', label: 'S' },
  hospital: { color: '#EA4335', label: 'H' },
  transport: { color: '#4285F4', label: 'T' },
}
// mirrors selected route sections so we can recolor without a full redraw
let selectedRouteSectionPolylines = []

let prevFixForBearing = null
let smoothedHeading = null
let zoomBeforeNav = null

// higher score = safer segment, lower = more risk
function scoreToColor(score) {
  const s = Number(score)
  if (s >= 80) return '#34A853'
  if (s >= 50) return '#FBBC04'
  return '#EA4335'
}

// dashed = score is low-confidence (2+ data dimensions missing)
function isSectionOutsideBoundary(path) {
  if (!boundaryStore.isLoaded || !path || path.length === 0) return false
  const mid = path[Math.floor(path.length / 2)]
  return !boundaryStore.isPointInside(mid.lat(), mid.lng())
}

function isSectionNoData(sec) {
  return !sec.crowd_covered && !sec.light_covered && !sec.amenities_covered
}

function sectionStrokeOptions(sec, outsideBoundary = false) {
  if (outsideBoundary || isSectionNoData(sec)) {
    return {
      strokeColor: '#9CA3AF',
      strokeOpacity: 0.6,
      icons: [],
    }
  }
  const color = scoreToColor(sec.shieldwalk_score)
  // Sections with no nearby sensor have their score estimated from surrounding
  // data. Render as dotted score-coloured to distinguish from sensor-based
  // solid (full data) and dashed (partial data).
  if (sec.ai_predicted) {
    return {
      strokeColor: color,
      strokeOpacity: 0,
      icons: [
        {
          icon: {
            path: window.google.maps.SymbolPath.CIRCLE,
            scale: 2,
            fillColor: color,
            fillOpacity: 1,
            strokeOpacity: 0,
          },
          offset: '0',
          repeat: '7px',
        },
      ],
    }
  }
  if (!sec.crowd_covered) {
    return {
      strokeColor: color,
      strokeOpacity: 0,
      icons: [
        {
          icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: color, scale: 3 },
          offset: '0',
          repeat: '12px',
        },
      ],
    }
  }
  return {
    strokeColor: color,
    strokeOpacity: 1,
    icons: [],
  }
}

function clearRouteOverlays() {
  routePolylines.forEach((p) => p.setMap(null))
  routePolylines = []
  routeMarkers.forEach((m) => m.setMap(null))
  routeMarkers = []
  selectedRouteSectionPolylines = []
}

function renderReturnPath(path) {
  if (returnPolyline) {
    returnPolyline.setMap(null)
    returnPolyline = null
  }
  if (!map || !path || path.length < 2) return
  returnPolyline = new window.google.maps.Polyline({
    map,
    path,
    strokeOpacity: 0,
    strokeWeight: 4,
    zIndex: 3,
    icons: [
      {
        icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: '#4285F4', scale: 3 },
        offset: '0',
        repeat: '14px',
      },
    ],
  })
}

watch(() => props.returnPath, renderReturnPath)

onMounted(async () => {
  try {
    await initGoogleMaps()
    const g = window.google.maps
    const customMapId = import.meta.env.VITE_GOOGLE_MAP_ID

    const mapOptions = {
      center: { lat: -37.8136, lng: 144.9631 },
      zoom: 14,
      disableDefaultUI: true,
      // Phase 8u — RIGHT_TOP so the +/- pair tucks under the layers FAB
      // (which is anchored just below SearchPanel). CSS in this file
      // translates the control down to clear the FAB.
      zoomControl: true,
      zoomControlOptions: { position: g.ControlPosition.RIGHT_TOP },
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      gestureHandling: 'greedy',
      styles: getMapStyleForTheme(themeStore.resolvedMode),
    }

    // ⚠️ DON'T set google.maps.ColorScheme here — it's an init-only option
    // that can NEVER be changed via setOptions later. If we set it once,
    // toggling the theme afterwards leaves the base map locked to the
    // original scheme while our styles array tries to overlay the other
    // theme — producing the "dark base + light overlay" mess that bug
    // reproduced. Relying on the styles array alone gives full runtime
    // control and matches both themes cleanly.

    // Vector rendering only honours Cloud-Console map styling (via mapId),
    // and silently ignores the inline `styles` array. Without a mapId,
    // forcing VECTOR breaks our day/night styling AND gains nothing —
    // there's no cloud style to render. So: vector only if a mapId is
    // configured; otherwise raster, where the styles array works.
    const RT = g.RenderingType
    if (customMapId && RT?.VECTOR != null) {
      mapOptions.renderingType = RT.VECTOR
      mapOptions.mapId = String(customMapId).trim()
    }

    map = new g.Map(mapContainer.value, mapOptions)

    // Runtime theme switches: reapply the styles array in place so the map
    // recolours without a full reload. Works on raster maps (our default
    // setup with no mapId). Vector maps with a mapId would need a second
    // dark-themed mapId in Cloud Console — out of scope here.
    watch(
      () => themeStore.resolvedMode,
      (mode) => {
        if (!map) return
        try {
          map.setOptions({ styles: getMapStyleForTheme(mode) })
        } catch {
          /* styling unsupported on this map instance */
        }
      },
    )
    boundaryStore.fetchBoundary()
    policeStore.fetchNearest()
    startLocationWatch()
    bootstrapPolygonCoverage()
    renderRoutes()
    // default to CBD centre, GPS watcher will refetch once we have a real position
    helpLocationsStore.fetchLocations(-37.8136, 144.9631, 1500)
  } finally {
    isLoading.value = false
  }
})

async function startLocationWatch() {
  try {
    if (geolocationWatchId != null) {
      try {
        await Geolocation.clearWatch({ id: geolocationWatchId })
      } catch {
        /* ignore */
      }
      geolocationWatchId = null
    }
    geolocationWatchId = await Geolocation.watchPosition(
      {
        enableHighAccuracy: true,
        // zero cache age always, deliver every GPS fix as soon as it arrives
        maximumAge: 0,
        timeout: 10000,
      },
      (position) => {
        if (!position?.coords || !map) return
        // Drop low-quality fixes (accuracy radius > 25m). 
        // These are dominated by error and cause visible "GPS shift" in dense CBD canyons and indoor environments.
        if (position.coords.accuracy != null && position.coords.accuracy > 25) return
        const pos = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        }
        lastUserLatLng = pos
        mapStore.updateUserPosition(pos.lat, pos.lng)
        boundaryStore.checkPosition(pos.lat, pos.lng)
        updateUserMarker(pos, position.coords)
        if (!initialHelpFetchDone && !mapStore.routes.length) {
          initialHelpFetchDone = true
          helpLocationsStore.fetchLocations(pos.lat, pos.lng, 1500)
        }
        handleSa2Transition(pos)
      },
    )
  } catch {
    // Permission denied or unavailable, map still works without the dot
  }
}

function updateUserMarker(pos, coords) {
  if (!map) return
  if (!userMarker) {
    userMarker = new window.google.maps.Marker({
      map,
      position: pos,
      zIndex: 9999,
      title: 'Your location',
      icon: {
        path: window.google.maps.SymbolPath.CIRCLE,
        scale: 9,
        fillColor: '#1a73e8',
        fillOpacity: 1,
        strokeColor: '#ffffff',
        strokeWeight: 3,
      },
    })
  } else {
    userMarker.setPosition(pos)
  }

  if (!mapStore.isNavigating) return

  // Auto-follow gating: pan/rotate the camera with the user as long as
  // they are near the route. If they planned the walk from elsewhere
  // (sofa, train, friend's place) their GPS may be kilometres off-route,
  // in which case don't yank the camera away from the route preview.
  // Once they're within FOLLOW_RADIUS_M of *any point on the route*,
  // normal navigation following resumes.
  const FOLLOW_RADIUS_M = 200
  const route = mapStore.selectedRoute
  let nearRoute = true
  if (route?.encoded_polyline && window.google?.maps?.geometry?.encoding) {
    const path = window.google.maps.geometry.encoding.decodePath(route.encoded_polyline)
    let minDist = Infinity
    for (const pt of path) {
      const d = haversine_m(pos.lat, pos.lng, pt.lat(), pt.lng())
      if (d < minDist) minDist = d
      if (minDist <= FOLLOW_RADIUS_M) break
    }
    nearRoute = minDist <= FOLLOW_RADIUS_M
  }
  if (!nearRoute) {
    // Still run arrival + step-advance checks (they don't move the camera).
    if (!mapStore.hasArrived) {
      const dest = mapStore.selectedRoute?.end_location
      if (dest) {
        const distToDest = haversine_m(pos.lat, pos.lng, dest.lat, dest.lng)
        if (distToDest <= 50) mapStore.setArrived()
      }
    }
    const stepFar = mapStore.currentStep
    if (stepFar?.end_lat && stepFar?.end_lng) {
      const distToStep = haversine_m(pos.lat, pos.lng, stepFar.end_lat, stepFar.end_lng)
      if (distToStep <= 20) mapStore.advanceStep()
    }
    return
  }

  const prev = prevFixForBearing
  map.panTo(pos)

  const { heading: raw, source } = resolveNavigationHeading(
    coords,
    prev,
    pos,
    mapStore.selectedRoute,
  )
  const alpha =
    source === 'route'
      ? navigationHeadingConfig.ROUTE_SMOOTH_ALPHA
      : navigationHeadingConfig.SMOOTH_ALPHA
  smoothedHeading = smoothHeading(smoothedHeading, raw, alpha)
  if (smoothedHeading != null) {
    map.setHeading(smoothedHeading)
  }

  prevFixForBearing = { lat: pos.lat, lng: pos.lng }

  // Arrival detection (within 50m of destination)
  if (!mapStore.hasArrived) {
    const dest = mapStore.selectedRoute?.end_location
    if (dest) {
      const distToDest = haversine_m(pos.lat, pos.lng, dest.lat, dest.lng)
      if (distToDest <= 50) mapStore.setArrived()
    }
  }

  // Step advance (within 20m of current step's end point)
  const step = mapStore.currentStep
  if (step && step.end_lat && step.end_lng) {
    const distToStep = haversine_m(pos.lat, pos.lng, step.end_lat, step.end_lng)
    if (distToStep <= 20) mapStore.advanceStep()
  }
}

async function bootstrapPolygonCoverage() {
  try {
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 8000 })
    const lat = pos?.coords?.latitude
    const lng = pos?.coords?.longitude
    if (lat == null || lng == null) return
    await polygonCache.ensurePointCoverage(lat, lng)
  } catch {
    /* permission denied / timeout — fetch lazily on first transition instead */
  }
}

function handleSa2Transition(pos) {
  if (lastResolvePos) {
    const moved = haversine_m(lastResolvePos.lat, lastResolvePos.lng, pos.lat, pos.lng)
    if (moved < SA2_RESOLVE_THROTTLE_M) return
  }
  lastResolvePos = pos

  if (!polygonCache.isPointCovered(pos.lat, pos.lng)) {
    // background fetch; on next tick the resolve will succeed
    polygonCache.ensurePointCoverage(pos.lat, pos.lng)
    return
  }

  const sa2 = polygonCache.resolveSa2(pos.lat, pos.lng)
  if (!sa2) return

  if (sa2.id === lastSa2Id) return
  // eslint-disable-next-line no-console
  console.log(`[sa2-transition] → ${sa2.id} (${sa2.name})`)
  lastSa2Id = sa2.id

  // Only surface toasts during navigation; idle map shouldn't pop them.
  if (!mapStore.isNavigating) return
  crimeInsightStore.showInsightFor('SA2', sa2.id)
}

async function prefetchRouteInsights() {
  const route = mapStore.selectedRoute
  if (!route) return
  let path = []
  try {
    if (route.sections?.length) {
      for (const sec of route.sections) {
        if (!sec.encoded_polyline) continue
        const decoded = window.google.maps.geometry.encoding.decodePath(sec.encoded_polyline)
        path.push(...decoded.map((p) => ({ lat: p.lat(), lng: p.lng() })))
      }
    } else if (route.overview_polyline) {
      const decoded = window.google.maps.geometry.encoding.decodePath(route.overview_polyline)
      path = decoded.map((p) => ({ lat: p.lat(), lng: p.lng() }))
    }
  } catch {
    return
  }
  if (!path.length) return

  await polygonCache.ensureRouteCoverage(path)

  const samples = polygonCache.sampleLatLngs(path, polygonCache.RESOLVE_SAMPLE_SPACING_M)
  const seen = new Set()
  const refs = []
  for (const p of samples) {
    const sa2 = polygonCache.resolveSa2(p.lat, p.lng)
    if (!sa2 || seen.has(sa2.id)) continue
    seen.add(sa2.id)
    refs.push({ table: 'SA2', id: sa2.id })
  }
  if (refs.length) {
    crimeInsightStore.prefetchBatch(refs)
  }
}

watch(
  () => mapStore.isNavigating,
  async (navigating) => {
    if (!map) return
    if (navigating) {
      zoomBeforeNav = map.getZoom()
      map.setZoom(navigationHeadingConfig.NAV_ZOOM)
      map.setTilt(navigationHeadingConfig.NAV_TILT)
      prevFixForBearing = null
      smoothedHeading = null
      // Pan to the typed origin first so the map jumps to the start of the
      // route, not wherever the phone happens to be (especially if the user
      // planned a route across town from the comfort of their couch). We
      // only fall back to the live GPS fix when no typed origin exists —
      // that's the rerouting case where origin is the user's current spot.
      const originLatLng = mapStore.origin?.latLng
      if (originLatLng) {
        map.panTo({ lat: originLatLng.lat, lng: originLatLng.lng })
      } else if (lastUserLatLng) {
        map.panTo(lastUserLatLng)
      }
      await startLocationWatch()
      crimeInsightStore.clearNotified()
      lastSa2Id = null
      lastResolvePos = null // clear movement throttle so the starting SA2 fires
      // Wait for the route prefetch to populate the cache before firing the
      // starting-SA2 toast — avoids a slow single-fetch hit on the very first toast.
      await prefetchRouteInsights()
      if (lastUserLatLng) {
        handleSa2Transition(lastUserLatLng)
      }
    } else {
      map.setHeading(0)
      map.setTilt(0)
      const z = zoomBeforeNav ?? navigationHeadingConfig.BROWSE_ZOOM
      map.setZoom(z)
      zoomBeforeNav = null
      prevFixForBearing = null
      smoothedHeading = null
      await startLocationWatch()
      renderRoutes()
      crimeInsightStore.clearAll()
      lastSa2Id = null
      lastResolvePos = null
    }
  },
)

watch(
  [() => mapStore.routes, () => mapStore.selectedRouteIndex],
  () => {
    // score refresh recolors in-place, no need to redraw everything
    if (mapStore.isScoreRefreshing) return
    if (mapStore.isNavigating) smoothedHeading = null
    renderRoutes()
  },
  { deep: true },
)

// after a refresh recolor segments without tearing down the polylines
watch(
  () => mapStore.isScoreRefreshing,
  (refreshing) => {
    if (!refreshing && mapStore.isNavigating) {
      updateSectionColors()
    }
  },
)

// recolors route sections after a score refresh without flickering
function updateSectionColors() {
  const sections = mapStore.routes[mapStore.selectedRouteIndex]?.sections
  if (!sections) return
  sections.forEach((sec, i) => {
    const poly = selectedRouteSectionPolylines[i]
    if (!poly) return
    const outside = isSectionOutsideBoundary(poly.getPath().getArray())
    poly.setOptions(sectionStrokeOptions(sec, outside))
  })
}

function renderRoutes() {
  clearRouteOverlays()
  if (!map || !mapStore.routes.length) return

  const routes = mapStore.routes
  const selectedIdx = mapStore.selectedRouteIndex
  const bounds = new window.google.maps.LatLngBounds()

  routes.forEach((route, index) => {
    if (index === selectedIdx) {
      const sections = route.sections
      if (sections && sections.length > 0) {
        for (const sec of sections) {
          if (!sec.encoded_polyline) continue
          const path = window.google.maps.geometry.encoding.decodePath(sec.encoded_polyline)
          path.forEach((latLng) => bounds.extend(latLng))
          const outside = isSectionOutsideBoundary(path)
          const poly = new window.google.maps.Polyline({
            map,
            path,
            strokeWeight: 6,
            zIndex: 2,
            clickable: true,
            ...sectionStrokeOptions(sec, outside),
          })
          // AC 3.4.1: Click handler for per-section detail
          poly.addListener('click', () => {
            // Add description from step instructions if available
            const sectionWithDesc = {
              ...sec,
              section_description: sec.section_description || sec.instruction || `Section ${routePolylines.length + 1}`,
            }
            emit('section-tap', sectionWithDesc)
          })
          routePolylines.push(poly)
          selectedRouteSectionPolylines.push(poly)
        }
      } else if (route.overview_polyline) {
        const path = window.google.maps.geometry.encoding.decodePath(route.overview_polyline)
        path.forEach((latLng) => bounds.extend(latLng))
        routePolylines.push(
          new window.google.maps.Polyline({
            map,
            path,
            strokeColor: '#4285F4',
            strokeWeight: 6,
            strokeOpacity: 1,
            zIndex: 2,
          }),
        )
      }

      const start = route.start_location
      const end = route.end_location
      if (start?.lat != null && start?.lng != null) {
        bounds.extend({ lat: start.lat, lng: start.lng })
        routeMarkers.push(
          new window.google.maps.Marker({
            map,
            position: { lat: start.lat, lng: start.lng },
            zIndex: 10,
            title: 'Start',
            icon: {
              path: window.google.maps.SymbolPath.CIRCLE,
              scale: 10,
              fillColor: '#34A853',
              fillOpacity: 1,
              strokeColor: '#ffffff',
              strokeWeight: 2,
            },
          }),
        )
      }
      if (end?.lat != null && end?.lng != null) {
        bounds.extend({ lat: end.lat, lng: end.lng })
        routeMarkers.push(
          new window.google.maps.Marker({
            map,
            position: { lat: end.lat, lng: end.lng },
            zIndex: 10,
            title: 'Destination',
            icon: {
              path: window.google.maps.SymbolPath.CIRCLE,
              scale: 10,
              fillColor: '#EA4335',
              fillOpacity: 1,
              strokeColor: '#ffffff',
              strokeWeight: 2,
            },
          }),
        )
      }
    } else if (route.overview_polyline) {
      const path = window.google.maps.geometry.encoding.decodePath(route.overview_polyline)
      path.forEach((latLng) => bounds.extend(latLng))
      routePolylines.push(
        new window.google.maps.Polyline({
          map,
          path,
          strokeColor: '#9CA3AF',
          strokeWeight: 4,
          strokeOpacity: 0.4,
          zIndex: 1,
        }),
      )
    }
  })

  if (!bounds.isEmpty() && !mapStore.isNavigating) {
    map.fitBounds(bounds, { top: 80, right: 40, bottom: 200, left: 40 })
  }
}

function getSensorColor(count) {
  if (count > 1000) return '#EA4335'
  if (count > 100) return '#FBBC04'
  return '#34A853'
}

function formatCount(count) {
  if (count >= 10000) return `${(count / 1000).toFixed(0)}K`
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
  return String(count)
}

function escapeHtml(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
}

function formatSensingTime(dt) {
  if (!dt) return 'recent'
  const d = new Date(dt)
  if (isNaN(d.getTime())) return 'recent'
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function getSensorInfoWindow() {
  if (!sensorInfoWindow) {
    sensorInfoWindow = new window.google.maps.InfoWindow()
  }
  return sensorInfoWindow
}

function renderSensors() {
  clearSensorMarkers()
  if (!map || !props.showSensors) return

  for (const sensor of sensorStore.sensors) {
    const count = sensor.total_of_directions
    const color = getSensorColor(count)

    // no `map:` prop, the clusterer owns visibility per zoom level
    const marker = new window.google.maps.Marker({
      position: { lat: sensor.latitude, lng: sensor.longitude },
      zIndex: 100,
      title: sensor.sensor_description,
      icon: {
        path: window.google.maps.SymbolPath.CIRCLE,
        scale: 16,
        fillColor: color,
        fillOpacity: 0.85,
        strokeColor: '#ffffff',
        strokeWeight: 2,
      },
      label: {
        text: formatCount(count),
        color: '#ffffff',
        fontSize: '9px',
        fontWeight: '700',
      },
    })
    marker.__sensorCount = count
    marker.__sensingDatetime = sensor.sensing_datetime

    marker.addListener('click', () => {
      const iw = getSensorInfoWindow()
      const timeText = formatSensingTime(sensor.sensing_datetime)
      iw.setContent(
        `<div style="font-family:'Plus Jakarta Sans',sans-serif;font-size:13px;min-width:180px;color:#0f172a;">
           <div style="font-weight:700;margin-bottom:4px;">${escapeHtml(sensor.sensor_description)}</div>
           <div><strong>${count.toLocaleString()}</strong> pedestrians passed through in the past hour</div>
           <div style="color:#64748b;font-size:11px;margin-top:4px;">Latest reading: ${escapeHtml(timeText)}</div>
         </div>`,
      )
      iw.open({ map, anchor: marker })
    })

    sensorMarkers.push(marker)
  }

  sensorClusterer = new MarkerClusterer({
    map,
    markers: sensorMarkers,
    renderer: {
      render: ({ position, markers }) => {
        const totalCount = markers.reduce((s, m) => s + (m.__sensorCount || 0), 0)
        const color = getSensorColor(totalCount)
        return new window.google.maps.Marker({
          position,
          zIndex: 200,
          icon: {
            path: window.google.maps.SymbolPath.CIRCLE,
            scale: 22,
            fillColor: color,
            fillOpacity: 0.9,
            strokeColor: '#ffffff',
            strokeWeight: 2,
          },
          label: {
            text: formatCount(totalCount),
            color: '#ffffff',
            fontSize: '11px',
            fontWeight: '700',
          },
        })
      },
    },
    onClusterClick: (_event, cluster, cMap) => {
      const markers = cluster.markers || []
      const totalCount = markers.reduce((s, m) => s + (m.__sensorCount || 0), 0)
      const latestTime = markers.reduce((max, m) => {
        const t = m.__sensingDatetime
        return t && (!max || t > max) ? t : max
      }, null)
      const timeText = formatSensingTime(latestTime)

      const container = document.createElement('div')
      container.style.cssText =
        "font-family:'Plus Jakarta Sans',sans-serif;font-size:13px;min-width:220px;color:#0f172a;"
      container.innerHTML = `<div style="margin-bottom:6px;">
           <strong>${totalCount.toLocaleString()}</strong> pedestrians passed through this area in the past hour
         </div>
         <div style="color:#64748b;font-size:11px;margin-bottom:10px;">Latest reading: ${escapeHtml(timeText)}</div>`
      const btn = document.createElement('button')
      btn.textContent = 'Pedestrians in this area'
      btn.style.cssText =
        'width:100%;padding:8px 12px;border:none;border-radius:8px;background:#1d4ed8;color:#fff;font-weight:600;cursor:pointer;font-size:13px;'
      btn.addEventListener('click', () => {
        const iw = getSensorInfoWindow()
        iw.close()
        if (cluster.bounds && !cluster.bounds.isEmpty?.()) {
          cMap.fitBounds(cluster.bounds, 80)
          // fitBounds can zoom past what's useful for tiny clusters, cap it
          window.google.maps.event.addListenerOnce(cMap, 'idle', () => {
            if (cMap.getZoom() > 17) cMap.setZoom(17)
          })
        } else {
          cMap.panTo(cluster.position)
          cMap.setZoom(Math.min((cMap.getZoom() || 14) + 2, 17))
        }
      })
      container.appendChild(btn)

      const iw = getSensorInfoWindow()
      iw.setContent(container)
      iw.setPosition(cluster.position)
      iw.open(cMap)
    },
  })
}

function clearSensorMarkers() {
  if (sensorClusterer) {
    sensorClusterer.clearMarkers()
    sensorClusterer = null
  }
  sensorMarkers.forEach((m) => {
    window.google.maps.event.clearInstanceListeners(m)
    m.setMap(null)
  })
  sensorMarkers = []
  if (sensorInfoWindow) {
    sensorInfoWindow.close()
  }
}

watch(() => sensorStore.sensors, renderSensors, { deep: true })
watch(() => props.showSensors, renderSensors)
watch(() => props.helpTypeFilters, renderHelpLocations, { deep: true })

// --- Help locations ---

function renderHelpLocations() {
  clearHelpMarkers()
  if (!map) return
  const visible = helpLocationsStore.locations.filter((loc) =>
    props.helpTypeFilters.includes(loc.type),
  )
  for (const loc of visible) {
    const cfg = HELP_MARKER_CONFIG[loc.type] ?? { color: '#64748b', label: '?' }
    const marker = new window.google.maps.Marker({
      map,
      position: { lat: Number(loc.latitude), lng: Number(loc.longitude) },
      zIndex: 90,
      title: loc.name,
      icon: {
        path: window.google.maps.SymbolPath.CIRCLE,
        scale: 14,
        fillColor: cfg.color,
        fillOpacity: 0.9,
        strokeColor: '#ffffff',
        strokeWeight: 2,
      },
      label: {
        text: cfg.label,
        color: '#ffffff',
        fontSize: '10px',
        fontWeight: '700',
      },
    })
    marker.addListener('click', () => {
      selectedLocation.value = loc
    })
    helpMarkers.push(marker)
  }
}

function clearHelpMarkers() {
  helpMarkers.forEach((m) => m.setMap(null))
  helpMarkers = []
}

watchEffect(() => {
  renderHelpLocations()
})

// --- Police station marker ---

function renderPoliceMarker() {
  clearPoliceMarker()
  if (!map || !props.showPolice || !policeStore.station) return
  const { latitude, longitude, lm_name } = policeStore.station
  policeMarker = new window.google.maps.Marker({
    map,
    position: { lat: Number(latitude), lng: Number(longitude) },
    zIndex: 95,
    title: lm_name,
    icon: {
      path: window.google.maps.SymbolPath.CIRCLE,
      scale: 14,
      fillColor: '#1a237e',
      fillOpacity: 0.92,
      strokeColor: '#ffffff',
      strokeWeight: 2,
    },
    label: {
      text: 'P',
      color: '#ffffff',
      fontSize: '10px',
      fontWeight: '700',
    },
  })
}

function clearPoliceMarker() {
  policeMarker?.setMap(null)
  policeMarker = null
}

watch(() => policeStore.station, renderPoliceMarker)
watch(() => props.showPolice, renderPoliceMarker)

// reload help locations around the route start whenever the selection changes
watch(
  [() => mapStore.routes, () => mapStore.selectedRouteIndex],
  async () => {
    const route = mapStore.routes[mapStore.selectedRouteIndex]
    if (!route) return
    const start = route.start_location
    if (start?.lat != null && start?.lng != null) {
      await helpLocationsStore.fetchLocations(start.lat, start.lng, 1000)
      renderHelpLocations()
    }
  },
  { deep: true },
)

onUnmounted(async () => {
  clearRouteOverlays()
  renderReturnPath(null)
  clearSensorMarkers()
  clearHelpMarkers()
  clearPoliceMarker()
  helpLocationsStore.clear()
  if (geolocationWatchId != null) {
    try {
      await Geolocation.clearWatch({ id: geolocationWatchId })
    } catch {
      /* ignore */
    }
  }
  userMarker?.setMap(null)
  userMarker = null
})

// Epic 7.2 — RouteComparisonView needs the underlying google.maps.Map
// instance to draw its dual polylines + fit bounds. Surfacing it via
// defineExpose keeps MapView the sole owner of the map lifecycle while
// letting siblings render on top of it.
defineExpose({
  getMap: () => map,
})
</script>

<template>
  <div class="map-wrapper">
    <div ref="mapContainer" class="map-container"></div>
    <div
      v-if="isLoading"
      class="map-loading"
      role="status"
      aria-live="polite"
      aria-label="Loading map"
    >
      <div class="loading-spinner"></div>
      <span>Loading map...</span>
    </div>

    <CrimeInsightToast />
    <CrimeInsightSheet />

    <!-- no help locations found, fades out on its own -->
    <Transition name="toast-fade">
      <div v-if="showEmptyToast" class="help-empty-toast" role="status" aria-live="polite">
        {{ helpLocationsStore.emptyMessage }}
      </div>
    </Transition>

    <!-- help location detail sheet -->
    <div
      v-if="selectedLocation"
      class="help-detail-sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="`Details for ${selectedLocation.name}`"
    >
      <div class="help-detail-header">
        <div class="help-detail-title-row">
          <span
            class="help-detail-dot"
            :style="{ background: HELP_MARKER_CONFIG[selectedLocation.type]?.color ?? '#64748b' }"
          ></span>
          <span class="help-detail-name">{{ selectedLocation.name }}</span>
        </div>
        <button class="help-detail-close" aria-label="Close" @click="selectedLocation = null">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>

      <div class="help-detail-body">
        <div class="help-detail-row">
          <span class="help-detail-label">Type</span>
          <span class="help-detail-value">{{
            selectedLocation.type.charAt(0).toUpperCase() + selectedLocation.type.slice(1)
          }}</span>
        </div>
        <div v-if="selectedLocation.address" class="help-detail-row">
          <span class="help-detail-label">Address</span>
          <span class="help-detail-value"
            >{{ selectedLocation.address
            }}<span v-if="selectedLocation.suburb">, {{ selectedLocation.suburb }}</span></span
          >
        </div>
        <div v-if="selectedLocation.phone" class="help-detail-row">
          <span class="help-detail-label">Phone</span>
          <a class="help-detail-link" :href="`tel:${selectedLocation.phone}`">{{
            selectedLocation.phone
          }}</a>
        </div>
        <div
          v-if="selectedLocation.hours_today && selectedLocation.hours_today.length"
          class="help-detail-row"
        >
          <span class="help-detail-label">Open today</span>
          <span class="help-detail-value">
            {{ selectedLocation.hours_today.map((s) => `${s[0]} - ${s[1]}`).join(', ') }}
          </span>
        </div>
        <div v-if="selectedLocation.distance_m != null" class="help-detail-row">
          <span class="help-detail-label">Distance</span>
          <span class="help-detail-value">
            {{
              selectedLocation.distance_m >= 1000
                ? (selectedLocation.distance_m / 1000).toFixed(1) + ' km'
                : selectedLocation.distance_m + ' m'
            }}
            away
          </span>
        </div>
        <a
          v-if="selectedLocation.website"
          class="help-detail-website"
          :href="selectedLocation.website"
          target="_blank"
          rel="noopener noreferrer"
          >Visit website</a
        >
      </div>
    </div>
  </div>
</template>

/* --- Styles --- */
<style scoped>
.map-wrapper {
  position: absolute;
  inset: 0;
}

.map-container {
  width: 100%;
  height: 100%;
  touch-action: auto;
}

.map-loading {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: var(--sw-surface, #f8fafc);
  color: var(--sw-text-muted, #475569);
  font-size: 14px;
}

.loading-spinner {
  width: 32px;
  height: 32px;
  border: 3px solid var(--sw-border, #e2e8f0);
  border-top-color: var(--sw-primary, #1d4ed8);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.help-empty-toast {
  position: absolute;
  bottom: 100px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(15, 23, 42, 0.85);
  color: #ffffff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  padding: 10px 18px;
  border-radius: 20px;
  max-width: 80%;
  text-align: center;
  pointer-events: none;
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 0.4s ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
}

.help-detail-sheet {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--sw-app-sheet-bg);
  border-top: 1px solid var(--sw-app-border);
  color: var(--sw-app-ink);
  border-radius: 20px 20px 0 0;
  padding: 20px 20px calc(env(safe-area-inset-bottom, 0px) + 20px);
  box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.18);
  z-index: 200;
}

.help-detail-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.help-detail-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.help-detail-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex-shrink: 0;
}

.help-detail-name {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-text, #0f172a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.help-detail-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: none;
  background: var(--sw-surface, #f8fafc);
  border-radius: 50%;
  cursor: pointer;
  color: var(--sw-text-muted, #475569);
  flex-shrink: 0;
}

.help-detail-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.help-detail-row {
  display: flex;
  gap: 12px;
  align-items: baseline;
}

.help-detail-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: var(--sw-text-muted, #475569);
  min-width: 72px;
  flex-shrink: 0;
}

.help-detail-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  color: var(--sw-text, #0f172a);
}

.help-detail-link {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  color: var(--sw-primary, #1d4ed8);
  text-decoration: none;
}

.help-detail-website {
  display: inline-block;
  margin-top: 4px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: var(--sw-primary, #1d4ed8);
  text-decoration: none;
}
</style>

<!-- Phase 8u — anchor the +/- zoom control directly under the layers FAB,
     centre-axis aligned. FAB: 48px wide, right: 16px → centre at right:40.
     Zoom widget is ~40px wide → right edge needs to be at right: 20 for
     its centre to also land at right: 40. Achieved via margin-right: 20
     (overrides Google's default ~10px). Vertical: FAB bottom at
     search-panel-height + 60; we translateY to put zoom top at
     search-panel-height + 86, giving a 26px breathing gap. -->
<style>
/* Non-navigation: position below the layers FAB, anchored to SearchPanel height. */
.gm-bundled-control {
  transform: translateY(calc(var(--search-panel-height, 320px) + 88px)) !important;
  margin-right: 20px !important;
  transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1) !important;
}

/* Navigation: E badge sits at top: 50% right: 16px. Place zoom just above it.
   E badge top ≈ 50vh - 27px; zoom is ~80px tall; 12px gap → zoom top at 50vh - 119px.
   RIGHT_TOP base is ~10px from top, so translateY(50vh - 130px) lands correctly. */
[data-navigating] .gm-bundled-control {
  transform: translateY(calc(50vh - 130px)) !important;
  margin-right: 16px !important;
}

/* Theme the native Google Maps +/- zoom buttons in BOTH modes. By
   default Google ships them in hardcoded white — that's fine in
   isolation but doesn't match our cream day surface or our night dark
   surface. Override the inner button background, border, and icon
   stroke so the widget reads as part of our UI in both themes. */
.gm-bundled-control button,
.gm-bundled-control [role='button'] {
  background: var(--sw-app-surface) !important;
  color: var(--sw-app-ink) !important;
  border-color: var(--sw-app-border) !important;
}

/* Night mode: lift the surface one tier (surface-2) so the buttons
   stand out clearly against the dark map tiles. */
[data-theme='night'] .gm-bundled-control button,
[data-theme='night'] .gm-bundled-control [role='button'] {
  background: var(--sw-app-surface-2) !important;
}

/* The +/- glyphs are inline SVG fills inside Google's button. The
   button's color drives currentColor — but Google ships explicit
   inline fills on the SVG paths that we need to recolour. We invert
   only in night mode so the originally-black icons become near-white. */
[data-theme='night'] .gm-bundled-control button img,
[data-theme='night'] .gm-bundled-control button svg {
  filter: invert(1) brightness(1.1) hue-rotate(180deg) !important;
}

/* Separator stripe between + and - buttons */
.gm-bundled-control [aria-hidden='true'] {
  background-color: var(--sw-app-border) !important;
}

/* Subtle theme-tuned shadow for both modes */
.gm-bundled-control > div {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18) !important;
}
</style>
