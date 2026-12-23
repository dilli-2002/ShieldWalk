<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { initGoogleMaps } from '@/services/googleMaps'
import { getMapStyleForTheme } from '@/services/mapStyles'
import { useThemeStore } from '@/stores/theme'
import AppHeader from '@/components/AppHeader.vue'

const themeStore = useThemeStore()

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const POLL_INTERVAL_MS = 5000

const route = useRoute()
const router = useRouter()

const mapContainer = ref(null)
const shareTokenInput = ref('')
const isLoading = ref(false)
const isMapReady = ref(false)
const error = ref('')
const session = ref(null)
const latestPosition = ref(null)
const recentPath = ref([])
const lastSyncedAt = ref(null)

let map = null
let routePolyline = null
let liveMarker = null
let pollTimer = null

const activeToken = computed(() => String(route.params.token || '').trim())

const sessionStatusMeta = computed(() => {
  const status = session.value?.status || 'unknown'
  if (status === 'active') {
    return { label: 'Live now', className: 'status-live' }
  }
  if (status === 'expired') {
    return { label: 'Expired', className: 'status-expired' }
  }
  if (status === 'ended') {
    return { label: 'Ended', className: 'status-ended' }
  }
  return { label: 'Waiting', className: 'status-waiting' }
})

const walkerDisplayName = computed(() => {
  const raw = String(
    session.value?.walker_label ||
      session.value?.walker_name ||
      session.value?.walker ||
      session.value?.name ||
      '',
  ).trim()
  return raw || 'Anonymous walker'
})

const positionSummary = computed(() => {
  const pos = latestPosition.value
  if (!pos) return null
  return {
    latitude: Number(pos.latitude).toFixed(5),
    longitude: Number(pos.longitude).toFixed(5),
    heading: pos.heading == null ? 'Not available' : `${Math.round(Number(pos.heading))} deg`,
    accuracy: pos.accuracy_m == null ? 'Not available' : `${Math.round(Number(pos.accuracy_m))} m`,
    recordedAt: formatTimestamp(pos.recorded_at),
  }
})

const pathStats = computed(() => {
  const path = recentPath.value || []
  if (!path.length) {
    return {
      pointCount: 0,
      startedAt: null,
      latestAt: null,
    }
  }
  return {
    pointCount: path.length,
    startedAt: formatTimestamp(path[0].recorded_at),
    latestAt: formatTimestamp(path[path.length - 1].recorded_at),
  }
})

function formatTimestamp(value) {
  if (!value) return 'Not available'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function buildSessionUrl(token) {
  if (!API_BASE_URL) {
    throw new Error('VITE_API_BASE_URL is not configured')
  }
  const url = new URL(`${API_BASE_URL}/location-sharing/session`)
  url.searchParams.set('token', token)
  url.searchParams.set('path_limit', '200')
  return url.toString()
}

function normalizeSession(rawSession, payload = {}) {
  const hasTrackingPayload =
    rawSession != null ||
    payload?.walker_label != null ||
    payload?.walker_name != null ||
    payload?.walker != null ||
    payload?.name != null ||
    payload?.status != null ||
    payload?.started_at != null ||
    payload?.expires_at != null ||
    payload?.latest_position != null ||
    payload?.latestPosition != null ||
    payload?.recent_path != null ||
    payload?.recentPath != null ||
    payload?.path != null ||
    payload?.updates != null

  if (!hasTrackingPayload) return null

  return {
    ...rawSession,
    id: rawSession?.id ?? payload?.session_id ?? null,
    share_token: rawSession?.share_token ?? payload?.share_token ?? null,
    walker_label:
      rawSession?.walker_label ??
      rawSession?.walker_name ??
      rawSession?.walker ??
      rawSession?.name ??
      payload?.walker_label ??
      payload?.walker_name ??
      payload?.walker ??
      payload?.name ??
      null,
    status: rawSession?.status ?? payload?.status ?? 'unknown',
    started_at: rawSession?.started_at ?? payload?.started_at ?? null,
    expires_at: rawSession?.expires_at ?? payload?.expires_at ?? null,
    ended_at: rawSession?.ended_at ?? payload?.ended_at ?? null,
  }
}

function normalizeLatestPosition(payload = {}) {
  const raw =
    payload?.latest_position ||
    payload?.latestPosition ||
    payload?.last_position ||
    payload?.lastPosition ||
    payload?.current_location ||
    payload?.currentLocation ||
    null

  if (!raw) return null

  return {
    latitude: raw.latitude ?? raw.lat ?? null,
    longitude: raw.longitude ?? raw.lng ?? null,
    heading: raw.heading ?? null,
    accuracy_m: raw.accuracy_m ?? raw.accuracy ?? null,
    recorded_at: raw.recorded_at ?? raw.recordedAt ?? raw.timestamp ?? null,
  }
}

function normalizeRecentPath(payload = {}) {
  const rawPath =
    payload?.recent_path || payload?.recentPath || payload?.path || payload?.updates || payload?.points || []

  if (!Array.isArray(rawPath)) return []

  return rawPath
    .map((point) => ({
      latitude: point.latitude ?? point.lat ?? null,
      longitude: point.longitude ?? point.lng ?? null,
      heading: point.heading ?? null,
      accuracy_m: point.accuracy_m ?? point.accuracy ?? null,
      recorded_at: point.recorded_at ?? point.recordedAt ?? point.timestamp ?? null,
    }))
    .filter((point) => point.latitude != null && point.longitude != null)
}

async function ensureMap() {
  if (map || !mapContainer.value) return
  await initGoogleMaps()
  map = new window.google.maps.Map(mapContainer.value, {
    center: { lat: -37.8136, lng: 144.9631 },
    zoom: 13,
    disableDefaultUI: true,
    zoomControl: true,
    streetViewControl: false,
    mapTypeControl: false,
    fullscreenControl: false,
    gestureHandling: 'greedy',
    styles: getMapStyleForTheme(themeStore.resolvedMode),
  })

  // Reapply the styles array whenever the theme flips so the tracker
  // map matches the rest of the app (was previously locked to day).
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
  routePolyline = new window.google.maps.Polyline({
    map,
    path: [],
    strokeColor: '#f97316',
    strokeOpacity: 0.92,
    strokeWeight: 5,
  })
  liveMarker = new window.google.maps.Marker({
    map,
    title: 'Live location',
    zIndex: 5,
    icon: {
      path: window.google.maps.SymbolPath.CIRCLE,
      scale: 8,
      fillColor: '#fff7ed',
      fillOpacity: 1,
      strokeColor: '#ea580c',
      strokeWeight: 4,
    },
  })
  isMapReady.value = true
}

function updateMap() {
  if (!map || !routePolyline || !liveMarker) return

  const path = (recentPath.value || []).map((point) => ({
    lat: Number(point.latitude),
    lng: Number(point.longitude),
  }))

  routePolyline.setPath(path)

  const latest = latestPosition.value
  if (latest?.latitude != null && latest?.longitude != null) {
    liveMarker.setVisible(true)
    liveMarker.setPosition({
      lat: Number(latest.latitude),
      lng: Number(latest.longitude),
    })
  } else {
    liveMarker.setVisible(false)
  }

  const bounds = new window.google.maps.LatLngBounds()
  let hasBounds = false

  path.forEach((point) => {
    bounds.extend(point)
    hasBounds = true
  })

  if (!hasBounds && latest?.latitude != null && latest?.longitude != null) {
    bounds.extend({
      lat: Number(latest.latitude),
      lng: Number(latest.longitude),
    })
    hasBounds = true
  }

  if (hasBounds) {
    map.fitBounds(bounds, 72)
    const zoom = map.getZoom()
    if (zoom > 17) map.setZoom(17)
  }
}

async function fetchSessionSnapshot() {
  const token = activeToken.value
  if (!token) {
    error.value = ''
    session.value = null
    latestPosition.value = null
    recentPath.value = []
    updateMap()
    return
  }

  isLoading.value = true
  try {
    const response = await fetch(buildSessionUrl(token))
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(payload.error || payload.message || `HTTP ${response.status}`)
    }
    session.value = normalizeSession(payload.session, payload)
    latestPosition.value = normalizeLatestPosition(payload)
    recentPath.value = normalizeRecentPath(payload)
    lastSyncedAt.value = new Date()
    error.value = ''
    updateMap()
  } catch (err) {
    error.value = err.message || 'Failed to load the live session'
  } finally {
    isLoading.value = false
  }
}

function startPolling() {
  stopPolling()
  if (!activeToken.value) return
  pollTimer = window.setInterval(fetchSessionSnapshot, POLL_INTERVAL_MS)
}

function stopPolling() {
  if (pollTimer) {
    window.clearInterval(pollTimer)
    pollTimer = null
  }
}

function openTrackingSession() {
  const token = shareTokenInput.value.trim()
  if (!token) {
    error.value = 'Enter a walk code to load a live walk.'
    return
  }
  if (token === activeToken.value) {
    fetchSessionSnapshot()
    if (session.value?.status === 'active') startPolling()
    return
  }
  router.replace({ name: 'live-tracking', params: { token } })
}

watch(
  activeToken,
  async (token) => {
    shareTokenInput.value = token
    stopPolling()
    await fetchSessionSnapshot()
    if (token && session.value?.status === 'active') {
      startPolling()
    }
  },
  { immediate: true },
)

watch(
  () => session.value?.status,
  (status) => {
    if (status === 'active' && activeToken.value) {
      startPolling()
    } else {
      stopPolling()
    }
  },
)

watch(
  () => recentPath.value,
  () => {
    updateMap()
  },
  { deep: true },
)

watch(
  () => latestPosition.value,
  () => {
    updateMap()
  },
  { deep: true },
)

onMounted(async () => {
  await ensureMap()
  updateMap()
})

onUnmounted(() => {
  stopPolling()
})
</script>

<template>
  <div class="live-page">
    <!-- Header -->
    <AppHeader title="Walk Tracker" />

    <div class="live-content">
      <!-- Walk code input -->
      <div class="input-card">
        <label class="input-label" for="share-token">Walk code</label>
        <div class="input-row">
          <input
            id="share-token"
            v-model="shareTokenInput"
            class="walk-input"
            type="text"
            placeholder="Paste a walk code"
            autocapitalize="off"
            autocomplete="off"
            spellcheck="false"
            @keyup.enter="openTrackingSession"
          />
          <button
            class="load-btn"
            type="button"
            :disabled="isLoading"
            @click="openTrackingSession"
          >
            {{ isLoading ? 'Loading…' : 'Load walk' }}
          </button>
        </div>
      </div>

      <!-- Map -->
      <div class="map-card">
        <div class="map-card-header">
          <span class="card-eyebrow">Route so far</span>
          <div class="status-chip" :class="sessionStatusMeta.className">
            {{ sessionStatusMeta.label }}
          </div>
        </div>
        <div class="map-surface">
          <div ref="mapContainer" class="map-canvas"></div>
          <div v-if="!isMapReady" class="map-overlay">Loading map…</div>
        </div>
      </div>

      <!-- Walker info -->
      <div class="info-card">
        <p class="card-eyebrow">Walking as</p>
        <p class="info-value">
          {{ session || latestPosition || recentPath.length ? walkerDisplayName : '—' }}
        </p>
        <p v-if="session?.started_at" class="info-meta">Started {{ formatTimestamp(session.started_at) }}</p>
        <p v-else-if="session || latestPosition || recentPath.length" class="info-meta">
          Tracking data loaded for this walk code
        </p>
        <p v-else class="info-meta">Load a walk code above to start tracking</p>
        <div class="stat-row">
          <div class="stat-tile">
            <span class="stat-label">Points tracked</span>
            <strong class="stat-value">{{ pathStats.pointCount }}</strong>
          </div>
          <div class="stat-tile">
            <span class="stat-label">Last update</span>
            <strong class="stat-value stat-value--sm">
              {{ lastSyncedAt ? formatTimestamp(lastSyncedAt) : '—' }}
            </strong>
          </div>
        </div>
      </div>

      <!-- Last known location -->
      <div v-if="positionSummary" class="info-card">
        <p class="card-eyebrow">Last seen</p>
        <div class="detail-list">
          <div class="detail-row">
            <span>Coordinates</span>
            <strong>{{ positionSummary.latitude }}, {{ positionSummary.longitude }}</strong>
          </div>
          <div class="detail-row">
            <span>Recorded</span>
            <strong>{{ positionSummary.recordedAt }}</strong>
          </div>
          <div class="detail-row">
            <span>Walk started</span>
            <strong>{{ pathStats.startedAt || '—' }}</strong>
          </div>
        </div>
      </div>

      <p v-if="error" class="error-banner" role="alert">{{ error }}</p>
    </div>
  </div>
</template>

<style scoped>
.live-page {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--sw-bg, #FFF5F9);
  overflow: hidden;
}

/* Scrollable content */
.live-content {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 16px 16px calc(env(safe-area-inset-bottom, 16px) + 16px);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* Walk code input */
.input-card {
  background: var(--sw-app-surface);
  border-radius: 16px;
  padding: 18px;
  box-shadow: 0 1px 4px rgba(87, 73, 100, 0.08);
}

.input-label {
  display: block;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: var(--sw-text, #2D1520);
  margin-bottom: 10px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.input-row {
  display: flex;
  gap: 10px;
}

.walk-input {
  flex: 1;
  min-width: 0;
  height: 46px;
  border: 1px solid var(--sw-border, #F0CEDF);
  border-radius: 12px;
  padding: 0 14px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  color: var(--sw-text, #1A0514);
  background: var(--sw-bg, #FFF5F9);
}

.walk-input::placeholder {
  color: var(--sw-sub, #7B3C6E);
  opacity: 0.6;
}

.walk-input:focus {
  outline: 2px solid var(--sw-rose, #C2185B);
  outline-offset: 1px;
}

.load-btn {
  height: 46px;
  padding: 0 20px;
  border: none;
  border-radius: 12px;
  background: var(--sw-rose, #C2185B);
  color: #ffffff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, transform 0.1s;
  flex-shrink: 0;
}

.load-btn:hover:not(:disabled) {
  background: var(--sw-rose-dk, #880E4F);
}

.load-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.load-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Map card */
.map-card {
  background: var(--sw-app-surface);
  border-radius: 16px;
  padding: 16px;
  box-shadow: 0 1px 4px rgba(87, 73, 100, 0.08);
}

.map-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.card-eyebrow {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--sw-muted, #9F8383);
}

.map-surface {
  position: relative;
  height: 300px;
  border-radius: 12px;
  overflow: hidden;
  background: #f3e5f5;
}

.map-canvas {
  width: 100%;
  height: 100%;
}

.map-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--sw-sub, #7B3C6E);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  background: rgba(255, 245, 249, 0.4);
}

/* Status chips */
.status-chip {
  padding: 5px 12px;
  border-radius: 999px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 700;
}

.status-live {
  color: #052e16;
  background: #86efac;
}

.status-expired {
  color: #431407;
  background: #fdba74;
}

.status-ended {
  color: #f8fafc;
  background: #9F8383;
}

.status-waiting {
  color: var(--sw-dark, #3D0C2E);
  background: #F8BBD9;
}

/* Info cards */
.info-card {
  background: var(--sw-card, #FFFFFF);
  border-radius: 16px;
  padding: 18px;
  box-shadow: 0 1px 6px rgba(61, 12, 46, 0.08);
}

.info-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 22px;
  font-weight: 700;
  color: var(--sw-text, #1A0514);
  margin: 6px 0 4px;
}

.info-meta {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  color: var(--sw-sub, #7B3C6E);
  margin-bottom: 14px;
}

/* Stat row */
.stat-row {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin-top: 4px;
}

.stat-tile {
  padding: 12px;
  border-radius: 12px;
  background: var(--sw-bg, #FFF5F9);
  border: 1px solid var(--sw-border, #F0CEDF);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.stat-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  color: var(--sw-sub, #7B3C6E);
}

.stat-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 20px;
  font-weight: 700;
  color: var(--sw-text, #1A0514);
}

.stat-value--sm {
  font-size: 13px;
  line-height: 1.4;
}

/* Detail list */
.detail-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin-top: 10px;
}

.detail-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 11px 0;
  border-bottom: 1px solid var(--sw-border, #F0CEDF);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
}

.detail-row:last-child {
  border-bottom: none;
}

.detail-row span {
  color: var(--sw-sub, #7B3C6E);
  flex-shrink: 0;
}

.detail-row strong {
  color: var(--sw-text, #1A0514);
  text-align: right;
  font-weight: 600;
  word-break: break-all;
}

/* Error */
.error-banner {
  padding: 14px 16px;
  border-radius: 14px;
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #dc2626;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  line-height: 1.5;
}
</style>
