<script setup>
import { ref, computed } from 'vue'
import { useMapStore } from '@/stores/map'
import { usePredictionStore } from '@/stores/prediction'
import { useSavedRoutesStore } from '@/stores/savedRoutes'
import { useThemeStore } from '@/stores/theme'
import ScoreBreakdown from './ScoreBreakdown.vue'
import SavedRouteModal from './SavedRouteModal.vue'

const mapStore = useMapStore()
const predictionStore = usePredictionStore()
const savedRoutesStore = useSavedRoutesStore()
const themeStore = useThemeStore()
const collapsed = ref(false)

// Save Route modal state — kept here because RouteSelector is the single
// owner of the route preview UI in the map screen. AC 7.1.1.
const saveModalOpen = ref(false)
const saveError = ref('')
const saveSubmitting = ref(false)
const saveToast = ref('')
let saveToastTimer = null

const originName = computed(() => mapStore.origin?.name || '')
const destinationName = computed(() => mapStore.destination?.name || '')

const defaultSavedName = computed(() => {
  const o = (originName.value || '').split(',')[0].trim()
  const d = (destinationName.value || '').split(',')[0].trim()
  if (o && d) return `${o} → ${d}`
  if (d) return `Walk to ${d}`
  return ''
})

const canSaveRoute = computed(
  () => !!mapStore.origin?.latLng && !!mapStore.destination?.latLng,
)

// Score of the route the user has currently picked. Drives the marker
// position on the comfort axis above the route list — when the user
// selects a different route the marker slides to its score, anchoring
// the meaning of "this route's score" against the red-yellow-green
// comfort scale.
const selectedScore = computed(() => {
  const route = mapStore.selectedRoute
  if (!route) return 0
  return Math.max(0, Math.min(100, Math.round(route.shieldwalk_score ?? 0)))
})

// Marker bubble inherits the colour of the zone the score lands in so
// it visually echoes the band on the bar below. Yellow gets dark
// navy text because white-on-yellow fails WCAG contrast; red and
// green carry plenty of luminance contrast against white text.
const selectedMarkerStyle = computed(() => {
  const s = selectedScore.value
  if (s >= 80) {
    return { background: '#34A853', color: '#FFFFFF', borderColor: '#34A853' }
  }
  if (s >= 50) {
    return { background: '#FBBC04', color: 'var(--sw-app-ink-strong)', borderColor: '#FBBC04' }
  }
  return { background: '#EA4335', color: '#FFFFFF', borderColor: '#EA4335' }
})

const selectedMarkerArrowColor = computed(() => selectedMarkerStyle.value.background)

// Selected-route card visuals. Day mode gets a clean pastel wash of
// the zone colour over the cream surface — yellow + cream blends to
// soft butter, red + cream to dusty pink, green + cream to mint. All
// nice.
//
// Night mode is different: yellow (#FBBC04) + dark navy (#232348)
// linearly mixes to muddy brown ("shit yellow" per the user). That's
// a mathematical truth of sRGB blending, not a CSS bug — yellow and
// blue are roughly complementary, so any mix lands in the desaturated
// middle. We sidestep it entirely at night by skipping the bg tint
// and leaning on (a) an elevated surface-2 background to mark
// selection and (b) the saturated zone-colour border to communicate
// the score band. The marker bubble above the route list still shows
// the colour in full saturation, so the visual link from axis →
// border holds.
function selectedRouteCardStyle(route) {
  const color = routeScoreColor(route.shieldwalk_score)
  if (themeStore.isNight) {
    return {
      background: 'var(--sw-app-surface-2)',
      borderColor: color,
    }
  }
  return {
    background: `color-mix(in srgb, ${color} 18%, var(--sw-app-surface))`,
    borderColor: color,
  }
}

function openSaveModal() {
  saveError.value = ''
  saveModalOpen.value = true
}

function closeSaveModal() {
  if (saveSubmitting.value) return
  saveModalOpen.value = false
  saveError.value = ''
}

function handleSaveConfirm(name) {
  saveError.value = ''
  saveSubmitting.value = true
  try {
    // Capture the polyline of the route the user actually picked at save
    // time. Plan B uses this on reload to ask the Lambda to re-score the
    // EXACT saved path under today's conditions, so the comparison view
    // can show "your saved route" as the path the user remembers walking
    // (not whatever Google would route them through right now).
    const selected = mapStore.routes[mapStore.selectedRouteIndex] || null
    const polyline =
      selected?.overview_polyline || selected?.encoded_polyline || ''
    savedRoutesStore.addRoute({
      name,
      origin: mapStore.origin,
      destination: mapStore.destination,
      polyline,
    })
    saveModalOpen.value = false
    showSaveToast(`Saved "${name}"`)
  } catch (err) {
    saveError.value = err?.message || 'Could not save route. Please try again.'
  } finally {
    saveSubmitting.value = false
  }
}

function showSaveToast(message) {
  saveToast.value = message
  if (saveToastTimer) clearTimeout(saveToastTimer)
  saveToastTimer = setTimeout(() => {
    saveToast.value = ''
    saveToastTimer = null
  }, 2400)
}

// Track drag on the handle/header to snap between expanded and collapsed.
const dragStartY = ref(null)
const SNAP_THRESHOLD_PX = 50

function onHandlePointerDown(e) {
  dragStartY.value = e.clientY ?? e.touches?.[0]?.clientY ?? null
}

function onHandlePointerUp(e) {
  if (dragStartY.value == null) return
  const endY = e.clientY ?? e.changedTouches?.[0]?.clientY ?? dragStartY.value
  const delta = endY - dragStartY.value
  dragStartY.value = null
  if (delta > SNAP_THRESHOLD_PX) collapsed.value = true
  else if (delta < -SNAP_THRESHOLD_PX) collapsed.value = false
  // delta in between is a tap — toggle
  else collapsed.value = !collapsed.value
}

function routeScoreColor(score) {
  const s = Number(score)
  if (s >= 80) return '#34A853'
  if (s >= 50) return '#FBBC04'
  return '#EA4335'
}

function badgeClass(score) {
  const s = Number(score)
  if (s >= 80) return 'badge-high'
  if (s >= 50) return 'badge-moderate'
  return 'badge-low'
}

// Compute average component scores for the selected route (US 3.4 + Phase 5b).
// `eyes_score` and `bar_risk_score` are now produced per section by
// get-customised-routes / rescore-routes; we surface them only when at
// least one section reports a value so legacy route payloads (without
// these fields) still render the original 3-bar breakdown.
const selectedRouteBreakdown = computed(() => {
  const route = mapStore.selectedRoute
  if (!route?.sections?.length) return null
  const sections = route.sections
  const avg = (key) => {
    const vals = sections.map((s) => s[key] || 0)
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)
  }
  const hasEyes = sections.some((s) => s.eyes_score !== undefined && s.eyes_score !== null)
  const hasBar  = sections.some((s) => s.bar_risk_score !== undefined && s.bar_risk_score !== null)
  return {
    crowd:     avg('crowd_score'),
    lighting:  avg('light_score'),
    amenities: avg('amenities_score'),
    eyes:      hasEyes ? avg('eyes_score')     : null,
    barRisk:   hasBar  ? avg('bar_risk_score') : null,
  }
})
</script>

<template>
  <Transition name="slide-up">
    <div
      v-if="mapStore.routes.length && !mapStore.isNavigating && !predictionStore.isPredictedMode"
      class="route-selector"
      :class="{ collapsed }"
      role="region"
      aria-label="Route options"
    >
      <!-- Sticky top: handle + header + comfort axis. Stays put while the
           user scrolls through the route list below, so the axis marker
           remains visible as they move between options. -->
      <div class="route-selector__top">
        <div
          class="handle-area"
          role="button"
          tabindex="0"
          :aria-label="collapsed ? 'Expand routes panel' : 'Collapse routes panel'"
          :aria-expanded="!collapsed"
          @pointerdown="onHandlePointerDown"
          @pointerup="onHandlePointerUp"
          @pointercancel="dragStartY = null"
        >
          <div class="handle" aria-hidden="true"></div>
        </div>
        <div class="route-header">
          <h3 class="font-heading">{{ mapStore.isRerouting ? 'New route from here' : 'ShieldWalk Routes' }}</h3>
          <div class="header-trailing">
            <button
              v-if="canSaveRoute"
              type="button"
              class="save-route-btn"
              aria-label="Save this route"
              title="Save this route"
              @click="openSaveModal"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M17 3H5a2 2 0 0 0-2 2v16l9-3.86 9 3.86V5a2 2 0 0 0-2-2zM5 18.97V5h12v13.97L12 16.81 5 18.97z"/>
              </svg>
              <span>Save</span>
            </button>
            <button
              v-if="mapStore.isRerouting"
              type="button"
              class="cancel-btn"
              aria-label="Cancel new route and return to map"
              @click="mapStore.clearAllNavigation()"
            >
              Cancel
            </button>
            <!-- Always-available close button. Mirrors the X close pattern
                 from Google Maps' route preview — clears origin /
                 destination / routes and returns the map to its empty
                 search state. -->
            <button
              type="button"
              class="close-btn"
              aria-label="Close route preview"
              title="Close"
              @click="mapStore.clearAllNavigation()"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
              </svg>
            </button>
          </div>
        </div>

        <!-- Comfort axis. Replaces the verbose "ShieldWalk score (0-100)..."
             paragraph with a brand-prefixed one-liner + a horizontal
             traffic-light scale. The marker slides to the currently
             selected route's score and inherits the colour of the band
             it lands in (red < 50, yellow 50–79, green 80+) — yellow
             gets dark navy text since white-on-yellow fails contrast. -->
        <div class="comfort-axis">
          <p class="axis-caption">
            <span class="axis-caption__brand">ShieldWalk Score:</span>
            How comfortable this walk feels for you right now.
          </p>
          <div class="axis-marker-rail">
            <div
              class="axis-marker"
              :style="{ left: `${selectedScore}%` }"
              :aria-label="`Selected route score ${selectedScore} of 100`"
            >
              <span class="axis-marker-bubble" :style="selectedMarkerStyle">{{ selectedScore }}</span>
              <span
                class="axis-marker-arrow"
                :style="{ borderTopColor: selectedMarkerArrowColor }"
                aria-hidden="true"
              ></span>
            </div>
          </div>
          <div class="axis-track" aria-hidden="true">
            <div class="axis-zone axis-zone--low"></div>
            <div class="axis-zone axis-zone--mid"></div>
            <div class="axis-zone axis-zone--high"></div>
          </div>
          <div class="axis-ticks" aria-hidden="true">
            <span class="axis-tick axis-tick--start">0</span>
            <span class="axis-tick" style="left: 50%">50</span>
            <span class="axis-tick" style="left: 80%">80</span>
            <span class="axis-tick axis-tick--end">100</span>
          </div>
        </div>
      </div>

      <!-- Scrollable body: only the route list scrolls. The sticky top
           above stays put so the axis marker keeps tracking the picked
           route as the user moves between options. -->
      <div class="route-selector__body">
        <div class="route-list" role="listbox" aria-label="Select a route">
        <div
          v-for="(route, index) in mapStore.routes"
          :key="index"
          class="route-item"
          :class="{ selected: index === mapStore.selectedRouteIndex }"
          :style="index === mapStore.selectedRouteIndex ? selectedRouteCardStyle(route) : null"
          role="option"
          tabindex="0"
          :aria-selected="index === mapStore.selectedRouteIndex"
          :aria-label="`Route ${index + 1}: ${route.duration_text}, ${route.distance_text}, comfort score ${route.shieldwalk_score}`"
          @click="mapStore.selectRoute(index)"
          @keydown.enter.prevent="mapStore.selectRoute(index)"
          @keydown.space.prevent="mapStore.selectRoute(index)"
        >
          <div class="route-row">
            <div
              class="route-color"
              :style="{ backgroundColor: routeScoreColor(route.shieldwalk_score) }"
            ></div>
            <div class="route-details">
              <div class="route-main">
                <span class="route-duration">{{ route.duration_text }}</span>
                <span class="route-divider">·</span>
                <span class="route-distance">{{ route.distance_text }}</span>
              </div>
              <div class="route-summary">via {{ route.summary }}</div>
              <div class="route-meta">
                <span>{{ route.nearby_sensors }} sensors nearby</span>
                <span class="meta-dot">·</span>
                <span>{{ route.total_pedestrians_near_route }} pedestrians (route corridor)</span>
              </div>
            </div>
            <div class="route-trailing">
              <div class="score-badge" :class="badgeClass(route.shieldwalk_score)">
                {{ route.shieldwalk_score }}
              </div>
              <div v-if="index === mapStore.selectedRouteIndex" class="check-icon">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
                </svg>
              </div>
            </div>
          </div>
          <div
            v-if="index === mapStore.selectedRouteIndex && !mapStore.isNavigating"
            class="lets-go-wrap"
            @click.stop
          >
            <!-- Iteration 2: Score breakdown (US 3.4 + Phase 5b 5-dim model) -->
            <ScoreBreakdown
              v-if="selectedRouteBreakdown"
              :crowd="selectedRouteBreakdown.crowd"
              :lighting="selectedRouteBreakdown.lighting"
              :amenities="selectedRouteBreakdown.amenities"
              :eyes="selectedRouteBreakdown.eyes"
              :bar-risk="selectedRouteBreakdown.barRisk"
              crowd-label="Based on live pedestrian activity along this route"
              lighting-label="Street lighting coverage along this route"
              amenities-label="Nearby toilets, services, furniture, and fountains"
              eyes-label="Residences and active businesses along this route"
              bar-risk-label="Nearby licensed venues — heavier penalty at night"
            />
            <button type="button" class="lets-go-btn btn" aria-label="Start navigation on selected route" @click="mapStore.startNavigation()">
              Let's go
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  </Transition>

  <SavedRouteModal
    :open="saveModalOpen"
    :default-name="defaultSavedName"
    :origin-label="originName"
    :destination-label="destinationName"
    :is-submitting="saveSubmitting"
    :error-message="saveError"
    @confirm="handleSaveConfirm"
    @close="closeSaveModal"
  />

  <Transition name="toast-fade">
    <div v-if="saveToast" class="save-toast" role="status" aria-live="polite">
      {{ saveToast }}
    </div>
  </Transition>
</template>

<style scoped>
.route-selector {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--sw-app-sheet-bg);
  color: var(--sw-app-ink);
  border-top: 1px solid var(--sw-app-border);
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.18);
  /* Outer container: NO overflow — handed off to .route-selector__body
     so the sticky top (handle + header + axis) stays put while only
     the route list scrolls. */
  max-height: clamp(320px, 45vh, 600px);
  z-index: 200;
  transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1), max-height 0.28s ease;
  will-change: transform;
  display: flex;
  flex-direction: column;
}

/*
 * Collapsed state: slide sheet down so only the handle area peeks above
 * the bottom edge. User drags up or taps the handle to expand.
 */
.route-selector.collapsed {
  transform: translateY(calc(100% - 28px));
}

/* Sticky top region — handle + header + comfort axis. Padding lives
   here (not on the outer container) so it scrolls correctly with the
   visual header chrome. */
.route-selector__top {
  flex-shrink: 0;
  padding: 0 16px;
  background: var(--sw-app-sheet-bg);
}

/* Scrollable body — only the route list scrolls. The bottom padding
   provides safe-area clearance on notched devices. min-height: 0 is
   required so the flex item can shrink below its content size and
   actually scroll rather than overflow the max-height container. */
.route-selector__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 0 16px calc(env(safe-area-inset-bottom, 8px) + 8px);
}

.handle-area {
  padding: 10px 0;
  margin: 0 -16px 2px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}

.handle-area:active {
  cursor: grabbing;
}

.handle {
  width: 36px;
  height: 4px;
  background: var(--sw-app-border-strong);
  border-radius: 2px;
  margin: 0 auto;
}

.route-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

/* ── Comfort axis ── */
.comfort-axis {
  margin: 0 0 12px;
  /* Shaved padding from 14/16/12 → 10/14/10 to bring the box down to a
     more proportional height now that the caption + marker + bar +
     ticks all stack inside it. */
  padding: 10px 14px 10px;
  background: var(--sw-app-surface-2);
  border-radius: 12px;
  border: 1px solid var(--sw-app-border);
}

.axis-caption {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  line-height: 1.4;
  color: var(--sw-app-ink-sub);
  margin: 0 0 10px;
}

/* Pink brand prefix anchors the caption to "ShieldWalk Score:" so users
   immediately know what scoring system the axis represents. Bolded and
   spaced slightly tighter than the rest of the sentence. */
.axis-caption__brand {
  color: var(--sw-brand);
  font-weight: 700;
  margin-right: 4px;
}

/* Rail above the colour-band track holds the score marker. Its height
   is reserved so the layout doesn't jump when a marker is/isn't shown. */
.axis-marker-rail {
  position: relative;
  height: 22px;
  margin-bottom: 2px;
}

.axis-marker {
  position: absolute;
  top: 0;
  /* Centre the marker on its score position */
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  pointer-events: none;
  /* Smoothly slide between routes when the user picks a different one */
  transition: left 0.35s cubic-bezier(0.4, 0, 0.2, 1);
}

/* Bubble visuals (background, text colour, border) are bound from JS
   via :style="selectedMarkerStyle" so the colour follows the band the
   score lands in (red <50, yellow 50–79, green 80+). Yellow gets dark
   navy text — white-on-yellow fails WCAG contrast. */
.axis-marker-bubble {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11.5px;
  font-weight: 800;
  line-height: 1.1;
  border: 1.5px solid;
  border-radius: 999px;
  padding: 2px 9px;
  font-variant-numeric: tabular-nums;
  /* Smooth colour change when crossing zone thresholds */
  transition: background-color 0.25s ease, color 0.25s ease, border-color 0.25s ease;
}

.axis-marker-arrow {
  width: 0;
  height: 0;
  margin-top: -1px;
  border-left: 5px solid transparent;
  border-right: 5px solid transparent;
  border-top: 6px solid;
  /* Colour set inline to match the bubble bg, with smooth transition. */
  transition: border-top-color 0.25s ease;
}

/* Three coloured zones — same hex codes as the on-map polyline scoring
   colours, so the user can connect the marker on this axis with the
   coloured segments along the route on the map. The widths match the
   score thresholds: 0–50 = less, 50–80 = moderate, 80–100 = comfortable. */
.axis-track {
  display: flex;
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  border: 1px solid var(--sw-app-border);
}

.axis-zone {
  height: 100%;
}

.axis-zone--low  { width: 50%; background: #EA4335; }
.axis-zone--mid  { width: 30%; background: #FBBC04; }
.axis-zone--high { width: 20%; background: #34A853; }

/* Tick labels (0 / 50 / 80 / 100) sit under the track at the same
   horizontal positions as their values on the axis. */
.axis-ticks {
  position: relative;
  height: 14px;
  margin-top: 4px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 10px;
  color: var(--sw-app-ink-faint);
  font-variant-numeric: tabular-nums;
}

.axis-tick {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
}

.axis-tick--start {
  left: 0;
  transform: translateX(0);
}

.axis-tick--end {
  left: 100%;
  transform: translateX(-100%);
}

.route-header h3 {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 17px;
  font-weight: 700;
  color: var(--sw-app-ink);
  margin: 0;
}


.header-trailing {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cancel-btn {
  height: 28px;
  padding: 0 12px;
  border: 1.5px solid var(--sw-app-border-strong);
  border-radius: 14px;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.cancel-btn:active {
  background: var(--sw-app-surface-2);
}

/* X close button — small round chip on the right of the header. */
.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--sw-app-border);
  border-radius: 50%;
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink-sub);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.15s, color 0.15s, transform 0.1s;
}

.close-btn:hover {
  background: var(--sw-app-border);
  color: var(--sw-app-ink);
}

.close-btn:active {
  transform: scale(0.94);
}

.route-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.route-item {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border-radius: 12px;
  cursor: pointer;
  transition:
    background-color 0.2s,
    border-color 0.2s,
    transform 0.1s;
  border: 2px solid transparent;
  -webkit-tap-highlight-color: transparent;
}

.route-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}

.route-item:active {
  transform: scale(0.98);
}

/* Selected card visuals (background + border colour) are bound inline
   from selectedRouteCardStyle(route) so each route's tint matches its
   own score zone — no static .selected pink wash. */
.route-item:not(.selected):active {
  background: var(--sw-app-surface-2);
}

.route-color {
  width: 6px;
  height: 36px;
  border-radius: 3px;
  flex-shrink: 0;
}

.route-details {
  flex: 1;
  min-width: 0;
}

.route-main {
  display: flex;
  gap: 6px;
  align-items: baseline;
}

/* Phase 8u — bump all secondary text to weight 700 per user request so
   the route card reads consistently bold. Colours still differentiate
   the rows; hierarchy now comes from size + colour rather than weight. */
.route-duration {
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

.route-divider {
  color: #9ca3af;
}

.route-distance {
  font-size: 14px;
  font-weight: 700;
  color: #6b7280;
}

.route-summary {
  font-size: 13px;
  font-weight: 700;
  color: #9ca3af;
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.route-meta {
  font-size: 11px;
  font-weight: 700;
  color: #9ca3af;
  margin-top: 4px;
}

.meta-dot {
  margin: 0 4px;
}

.score-badge {
  flex-shrink: 0;
  min-width: 40px;
  height: 40px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 700;
  color: #fff;
}

.score-badge.badge-high {
  background: #34a853;
}

.score-badge.badge-moderate {
  background: #f9ab00;
  color: #1a1a1a;
}

.score-badge.badge-low {
  background: #ea4335;
}

.route-trailing {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.check-icon {
  flex-shrink: 0;
  color: var(--sw-brand);
}

.lets-go-wrap {
  width: 100%;
  padding-top: 2px;
}

.lets-go-btn {
  width: 100%;
  height: 44px;
  border: none;
  border-radius: 10px;
  background: #34a853;
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  transition:
    background-color 0.2s,
    transform 0.1s;
  -webkit-tap-highlight-color: transparent;
}

.lets-go-btn:active {
  transform: scale(0.99);
  background: #2d8f47;
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition:
    transform 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.3s ease;
}

.slide-up-enter-from,
.slide-up-leave-to {
  transform: translateY(100%);
  opacity: 0;
}

/* Save Route button — small icon-text pill that lives next to the cancel /
   route count chips. Coral accent + soft fill, never claims the primary
   "Let's go" CTA's attention. */
.save-route-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 12px;
  border-radius: 14px;
  border: 1.5px solid var(--sw-brand);
  background: var(--sw-brand-soft);
  color: var(--sw-brand);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, transform 0.1s;
}

.save-route-btn:hover {
  filter: brightness(1.04);
}

.save-route-btn:active {
  transform: scale(0.96);
}

/* Save confirmation toast — floats above the bottom sheet briefly. */
.save-toast {
  position: fixed;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 28px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 1500;
  padding: 10px 18px;
  background: var(--sw-app-ink-strong);
  color: var(--sw-app-ink-inverted);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13.5px;
  font-weight: 600;
  border-radius: 999px;
  box-shadow: 0 10px 30px -10px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  white-space: nowrap;
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
</style>
