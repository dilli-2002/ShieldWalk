<script setup>
/*
 * Epic 7.2 Plan B — saved-route comparison view.
 *
 * Owns the dual polyline overlay on the Google Map, plus the comparison
 * panel that lays the two routes side-by-side: the user's saved path
 * (re-scored under today's conditions by the Lambda) and today's best
 * route. Tapping either polyline on the map OR a card in the panel
 * updates `comparisonStore.selectedSide`. Selected side gets a thicker /
 * brighter polyline so the user can always tell which one is currently
 * chosen.
 *
 * MapScreen is responsible for the smart trigger — it only activates
 * the comparison store when the two paths meaningfully differ. So when
 * we render here, we always have both routes; no empty-state UI needed.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { initGoogleMaps } from '@/services/googleMaps'
import { useMapStore } from '@/stores/map'
import { useComparisonStore } from '@/stores/comparison'
import { decodePolyline } from '@/utils/routeGeometry'

const props = defineProps({
  // Provided by MapScreen — the underlying google.maps.Map instance lives
  // in MapView and isn't easily reachable from here, so MapScreen passes a
  // getter callback.
  getMap: { type: Function, required: true },
})

const emit = defineEmits(['start-navigation'])

const mapStore = useMapStore()
const comparisonStore = useComparisonStore()

const SAVED_COLOR = '#4F46E5'        // indigo-blue — saved route
const BEST_COLOR  = '#0F9D58'        // green — today's best
const SAVED_DIM   = '#A5B4FC'
const BEST_DIM    = '#86efac'

let savedPolyline = null
let bestPolyline = null
let savedClickListener = null
let bestClickListener = null

const panelCollapsed = ref(false)

const bestMetrics = computed(() => formatMetrics(comparisonStore.bestRoute))
const savedMetrics = computed(() => formatMetrics(comparisonStore.savedRoute))

function formatMetrics(route) {
  if (!route) return null
  const peds = Number(route.total_pedestrians_near_route ?? 0)
  let pedLabel = 'quiet'
  if (peds >= 800) pedLabel = 'busy'
  else if (peds >= 200) pedLabel = 'moderate'

  const lighting = route.sections?.length
    ? Math.round(
        route.sections.reduce((sum, s) => sum + (s.light_score || 0), 0) /
          route.sections.length,
      )
    : null

  return {
    score: route.shieldwalk_score ?? null,
    duration: route.duration_text ?? '—',
    distance: route.distance_text ?? '',
    pedLabel,
    lighting,
  }
}

async function ensureGoogle() {
  await initGoogleMaps()
  return window.google.maps
}

function clearPolylines() {
  if (savedClickListener) {
    savedClickListener.remove()
    savedClickListener = null
  }
  if (bestClickListener) {
    bestClickListener.remove()
    bestClickListener = null
  }
  if (savedPolyline) {
    savedPolyline.setMap(null)
    savedPolyline = null
  }
  if (bestPolyline) {
    bestPolyline.setMap(null)
    bestPolyline = null
  }
}

async function renderPolylines() {
  const map = props.getMap()
  if (!map) return
  const g = await ensureGoogle()
  clearPolylines()

  const savedRoute = comparisonStore.savedRoute
  if (!savedRoute) return
  const savedPath = decodePolyline(savedRoute.overview_polyline || savedRoute.encoded_polyline || '')
  if (savedPath.length < 2) return

  savedPolyline = new g.Polyline({
    path: savedPath.map((p) => ({ lat: p.lat, lng: p.lng })),
    strokeColor: SAVED_COLOR,
    strokeOpacity: 0.95,
    strokeWeight: 6,
    zIndex: 50,
    map,
    clickable: true,
  })

  const bestRoute = comparisonStore.bestRoute
  if (bestRoute) {
    const bestPath = decodePolyline(bestRoute.overview_polyline || bestRoute.encoded_polyline || '')
    if (bestPath.length >= 2) {
      bestPolyline = new g.Polyline({
        path: bestPath.map((p) => ({ lat: p.lat, lng: p.lng })),
        strokeColor: BEST_COLOR,
        strokeOpacity: 0.95,
        strokeWeight: 6,
        zIndex: 51,
        map,
        clickable: true,
      })
      bestClickListener = bestPolyline.addListener('click', () =>
        comparisonStore.selectSide('best'),
      )
    }
  }

  savedClickListener = savedPolyline.addListener('click', () =>
    comparisonStore.selectSide('saved'),
  )

  // Fit map bounds so both routes fit with padding.
  const bounds = new g.LatLngBounds()
  for (const p of savedPath) bounds.extend({ lat: p.lat, lng: p.lng })
  if (bestRoute) {
    const bestPath = decodePolyline(bestRoute.overview_polyline || bestRoute.encoded_polyline || '')
    for (const p of bestPath) bounds.extend({ lat: p.lat, lng: p.lng })
  }
  map.fitBounds(bounds, { top: 80, right: 60, bottom: 320, left: 60 })

  applyHighlight()
}

function applyHighlight() {
  if (!savedPolyline) return
  const sel = comparisonStore.selectedSide
  savedPolyline.setOptions({
    strokeColor: sel === 'saved' ? SAVED_COLOR : SAVED_DIM,
    strokeWeight: sel === 'saved' ? 7 : 5,
    zIndex: sel === 'saved' ? 60 : 50,
  })
  if (bestPolyline) {
    bestPolyline.setOptions({
      strokeColor: sel === 'best' ? BEST_COLOR : BEST_DIM,
      strokeWeight: sel === 'best' ? 7 : 5,
      zIndex: sel === 'best' ? 60 : 50,
    })
  }
}

watch(() => comparisonStore.selectedSide, applyHighlight)
watch(() => comparisonStore.savedRoute?.overview_polyline, renderPolylines)
watch(() => comparisonStore.bestRoute?.overview_polyline, renderPolylines)
watch(() => comparisonStore.isActive, (active) => {
  if (active) renderPolylines()
  else clearPolylines()
})

onMounted(() => {
  if (comparisonStore.isActive) renderPolylines()
})

onUnmounted(() => {
  clearPolylines()
})

function selectSavedAndStart() {
  comparisonStore.selectSide('saved')
  startNavigationOnSelected()
}

function selectBestAndStart() {
  comparisonStore.selectSide('best')
  startNavigationOnSelected()
}

function startNavigationOnSelected() {
  // The mapStore.routes list contains today's live candidates (best
  // first, by score). The saved route lives only in the comparison
  // store — it's not in mapStore.routes. To start navigation on it we
  // splice it into routes[0] so the existing navigation pipeline
  // (NavigationBar, NavigationPanel, deviation alerts) treats it as
  // the active route.
  const sel = comparisonStore.selectedRoute
  if (!sel) return
  const selEncoded = sel.overview_polyline || sel.encoded_polyline
  const idx = mapStore.routes.findIndex(
    (r) => (r.overview_polyline || r.encoded_polyline) === selEncoded,
  )
  if (idx === -1) {
    // Saved route isn't in routes — prepend it so navigation sees it.
    mapStore.routes = [sel, ...mapStore.routes]
  } else if (idx > 0) {
    const reordered = [...mapStore.routes]
    const [picked] = reordered.splice(idx, 1)
    reordered.unshift(picked)
    mapStore.routes = reordered
  }
  mapStore.selectedRouteIndex = 0
  emit('start-navigation')
}

function exitComparison() {
  comparisonStore.reset()
}

function ariaSideLabel(side) {
  return side === 'saved' ? 'Your saved route' : 'Best route today'
}
</script>

<template>
  <div v-if="comparisonStore.isActive" class="comparison-root">
    <div class="panel-wrap" :class="{ collapsed: panelCollapsed }">
      <button
        class="panel-handle"
        type="button"
        :aria-label="panelCollapsed ? 'Expand comparison panel' : 'Collapse comparison panel'"
        :aria-expanded="!panelCollapsed"
        @click="panelCollapsed = !panelCollapsed"
      >
        <span class="grip" aria-hidden="true" />
      </button>

      <div class="panel-header">
        <h3 class="panel-title">Compare routes</h3>
        <button class="exit-btn" type="button" aria-label="Close comparison" @click="exitComparison">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
          </svg>
        </button>
      </div>

      <div class="panel-cards">
        <button
          type="button"
          class="route-card route-card--saved"
          :class="{ 'is-selected': comparisonStore.selectedSide === 'saved' }"
          :aria-pressed="comparisonStore.selectedSide === 'saved'"
          :aria-label="ariaSideLabel('saved')"
          @click="comparisonStore.selectSide('saved')"
        >
          <div class="card-top">
            <span class="card-swatch" aria-hidden="true" :style="{ background: SAVED_COLOR }" />
            <span class="card-eyebrow">Your saved route</span>
          </div>
          <div class="card-score">
            <span class="score-num">{{ savedMetrics?.score ?? '—' }}</span>
            <span class="score-suffix">/100</span>
          </div>
          <ul class="card-metrics">
            <li><span>ETA</span><strong>{{ savedMetrics?.duration }}</strong></li>
            <li><span>Distance</span><strong>{{ savedMetrics?.distance }}</strong></li>
            <li><span>Lighting</span><strong>{{ savedMetrics?.lighting ?? '—' }}/100</strong></li>
            <li><span>Pedestrians</span><strong>{{ savedMetrics?.pedLabel }}</strong></li>
          </ul>
        </button>

        <button
          type="button"
          class="route-card route-card--best"
          :class="{ 'is-selected': comparisonStore.selectedSide === 'best' }"
          :aria-pressed="comparisonStore.selectedSide === 'best'"
          :aria-label="ariaSideLabel('best')"
          @click="comparisonStore.selectSide('best')"
        >
          <div class="card-top">
            <span class="card-swatch" aria-hidden="true" :style="{ background: BEST_COLOR }" />
            <span class="card-eyebrow">Best route</span>
          </div>
          <div class="card-score">
            <span class="score-num">{{ bestMetrics?.score ?? '—' }}</span>
            <span class="score-suffix">/100</span>
          </div>
          <ul class="card-metrics">
            <li><span>ETA</span><strong>{{ bestMetrics?.duration }}</strong></li>
            <li><span>Distance</span><strong>{{ bestMetrics?.distance }}</strong></li>
            <li><span>Lighting</span><strong>{{ bestMetrics?.lighting ?? '—' }}/100</strong></li>
            <li><span>Pedestrians</span><strong>{{ bestMetrics?.pedLabel }}</strong></li>
          </ul>
        </button>
      </div>

      <button
        type="button"
        class="start-btn"
        :class="{ 'start-btn--best': comparisonStore.selectedSide === 'best' }"
        @click="comparisonStore.selectedSide === 'best' ? selectBestAndStart() : selectSavedAndStart()"
      >
        Start
        {{ comparisonStore.selectedSide === 'best' ? 'best route' : 'saved route' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.comparison-root {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 250;
  pointer-events: none;
}

/* ── Comparison panel ── */
.panel-wrap {
  pointer-events: auto;
  background: var(--sw-app-sheet-bg);
  border-top: 1px solid var(--sw-app-border);
  color: var(--sw-app-ink);
  border-radius: 20px 20px 0 0;
  padding: 0 16px calc(env(safe-area-inset-bottom, 8px) + 16px);
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.22);
  transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
}

.panel-wrap.collapsed {
  transform: translateY(calc(100% - 56px));
}

.panel-handle {
  display: block;
  width: 100%;
  height: 28px;
  border: none;
  background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.grip {
  display: block;
  width: 36px;
  height: 4px;
  margin: 12px auto 0;
  border-radius: 2px;
  background: var(--sw-app-border-strong);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.panel-title {
  margin: 0;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-app-ink-strong);
}

.exit-btn {
  width: 32px;
  height: 32px;
  border: 1px solid var(--sw-app-border);
  border-radius: 50%;
  background: transparent;
  color: var(--sw-app-ink-sub);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  -webkit-tap-highlight-color: transparent;
}

.exit-btn:hover {
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink);
}

.panel-cards {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

@media (max-width: 380px) {
  .panel-cards {
    grid-template-columns: 1fr;
  }
}

.route-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 2px solid var(--sw-app-border);
  border-radius: 14px;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
  text-align: left;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: border-color 0.15s, background-color 0.15s, transform 0.1s;
}

.route-card:active {
  transform: scale(0.99);
}

.route-card--saved.is-selected {
  border-color: #4F46E5;
  background: color-mix(in srgb, #4F46E5 10%, var(--sw-app-surface));
}

.route-card--best.is-selected {
  border-color: #0F9D58;
  background: color-mix(in srgb, #0F9D58 10%, var(--sw-app-surface));
}

.card-top {
  display: flex;
  align-items: center;
  gap: 8px;
}

.card-swatch {
  width: 12px;
  height: 12px;
  border-radius: 4px;
  flex-shrink: 0;
}

.card-eyebrow {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--sw-app-ink-sub);
}

.card-score {
  display: flex;
  align-items: baseline;
  gap: 4px;
  margin-top: 2px;
}

.score-num {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 28px;
  font-weight: 800;
  color: var(--sw-app-ink-strong);
  line-height: 1;
}

.score-suffix {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: var(--sw-app-ink-faint);
}

.card-metrics {
  list-style: none;
  margin: 4px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.card-metrics li {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: var(--sw-app-ink-sub);
}

.card-metrics strong {
  font-weight: 700;
  color: var(--sw-app-ink);
  font-size: 12.5px;
}

.start-btn {
  width: 100%;
  margin-top: 14px;
  height: 46px;
  border: none;
  border-radius: 12px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14.5px;
  font-weight: 700;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  background: #4F46E5;
  color: #ffffff;
  transition: filter 0.15s, transform 0.1s;
}

.start-btn--best {
  background: #0F9D58;
}

.start-btn:hover { filter: brightness(1.04); }
.start-btn:active { transform: scale(0.99); }
</style>
