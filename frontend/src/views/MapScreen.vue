<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useMapStore } from '@/stores/map'
import { useSensorStore } from '@/stores/sensor'
import { usePredictionStore } from '@/stores/prediction'
import { useSavedRoutesStore } from '@/stores/savedRoutes'
import { useComparisonStore } from '@/stores/comparison'
import MapView from '@/components/map/MapView.vue'
import SearchPanel from '@/components/map/SearchPanel.vue'
import RouteSelector from '@/components/map/RouteSelector.vue'
import SavedRouteSwapBanner from '@/components/map/SavedRouteSwapBanner.vue'
import NavigationPanel from '@/components/map/NavigationPanel.vue'
import PreferencesSheet from '@/components/map/PreferencesSheet.vue'
import LayersSheet from '@/components/map/LayersSheet.vue'
import NavigationBar from '@/components/map/NavigationBar.vue'
import SharingDialog from '@/components/map/SharingDialog.vue'
import ArrivalDialog from '@/components/map/ArrivalDialog.vue'
import DirectionalBadges from '@/components/map/DirectionalBadges.vue'
import DeviationAlertBanner from '@/components/map/DeviationAlertBanner.vue'
import PredictionPanel from '@/components/map/PredictionPanel.vue'
import SectionDetailPanel from '@/components/map/SectionDetailPanel.vue'
import { decodeRoutePath } from '@/composables/useRouteHeading'
import { useDeviationAlert } from '@/composables/useDeviationAlert'
import { useNavigationNotifications } from '@/composables/useNavigationNotifications'
import { useCompanion } from '@/composables/useCompanion'
import { useCompanionStore } from '@/stores/companion'
import { useNavigationVoice } from '@/composables/useNavigationVoice'
import CompanionButton from '@/components/companion/CompanionButton.vue'
import CompanionModal from '@/components/companion/CompanionModal.vue'
import CompanionToast from '@/components/companion/CompanionToast.vue'
import EmergencyOverlay from '@/components/companion/EmergencyOverlay.vue'

const mapStore = useMapStore()
const sensorStore = useSensorStore()
useNavigationNotifications()
useCompanionStore()
const { briefRoute, greetIfNightTime, speakArrival } = useCompanion()
const { startNavigationVoice, stopNavigationVoice } = useNavigationVoice()
const predictionStore = usePredictionStore()
const savedRoutesStore = useSavedRoutesStore()
const comparisonStore = useComparisonStore()
const route = useRoute()
const router = useRouter()

const mapViewRef = ref(null)

// AC 3.4.1: Per-section detail panel state. Phase 8u — owned by mapStore so
// LayersSheet's FAB can react to "any bottom panel showing" without prop
// drilling. MapScreen still drives selection (via section-tap from MapView).
function onSectionTap(section) {
  mapStore.setSelectedSection(section)
}
function closeSectionDetail() {
  mapStore.setSelectedSection(null)
}

const decodedPath = computed(() => {
  const route = mapStore.routes[mapStore.selectedRouteIndex]
  if (!route) return []
  try {
    return decodeRoutePath(route).map((p) => ({ lat: p.lat(), lng: p.lng() }))
  } catch {
    return []
  }
})

const {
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
} = useDeviationAlert(
  computed(() => mapStore.userPosition),
  computed(() => mapStore.isNavigating),
  decodedPath,
)

const showRejoinToast = ref(false)

watch(rejoinConfirmed, (confirmed) => {
  showRejoinToast.value = confirmed
})

// "Saved route IS today's best" affirmation. The smart trigger in
// hydrateSavedRouteIfRequested skips the comparison view when the saved
// path and today's best path differ by < 20%, but skipping silently is
// confusing — the user clicks their saved route and just sees the
// regular preview with no acknowledgement that we actually checked. So
// when the comparison was deliberately skipped (because saved == best),
// we surface a short toast so the user knows the system reasoned about
// it and stands behind the saved choice. Auto-dismisses after 6s.
const savedIsBestToast = ref('')
let savedIsBestToastTimer = null

function showSavedIsBestToast(name) {
  if (savedIsBestToastTimer) clearTimeout(savedIsBestToastTimer)
  savedIsBestToast.value = name || 'Your saved route'
  savedIsBestToastTimer = setTimeout(() => {
    savedIsBestToast.value = ''
    savedIsBestToastTimer = null
  }, 6000)
}

// Loading toast shown while the saved-route hydrate fetches today's routes
// and re-scores the saved polyline. Delayed by 300ms so quick responses
// don't briefly flash a spinner — only shows when the request is actually
// slow enough for the user to notice the wait.
const showCheckingToast = ref(false)
let checkingShowTimer = null

function beginCheckingSavedRoute() {
  if (checkingShowTimer) clearTimeout(checkingShowTimer)
  checkingShowTimer = setTimeout(() => {
    showCheckingToast.value = true
    checkingShowTimer = null
  }, 300)
}

function endCheckingSavedRoute() {
  if (checkingShowTimer) {
    clearTimeout(checkingShowTimer)
    checkingShowTimer = null
  }
  showCheckingToast.value = false
}

onUnmounted(() => {
  if (savedIsBestToastTimer) {
    clearTimeout(savedIsBestToastTimer)
    savedIsBestToastTimer = null
  }
  if (swapConfirmToastTimer) {
    clearTimeout(swapConfirmToastTimer)
    swapConfirmToastTimer = null
  }
  if (checkingShowTimer) {
    clearTimeout(checkingShowTimer)
    checkingShowTimer = null
  }
})

// Both MapView and LayersSheet need these, so they live here.
const showSensors = ref(false)
const showPolice = ref(false)
const helpTypeFilters = ref([])

function toggleHelpType(type) {
  const idx = helpTypeFilters.value.indexOf(type)
  helpTypeFilters.value =
    idx === -1
      ? [...helpTypeFilters.value, type]
      : helpTypeFilters.value.filter((t) => t !== type)
}

// Preferences sheet open state lives here because it controls PreferencesSheet.
const preferencesOpen = ref(false)

// Ref to the SharingDialog so NavigationBar can trigger open/stop via the exposed API.
const sharingDialog = ref(null)

// Closed here when the user picks a route (see watch below).
const layerSheetOpen = ref(false)

// Close the layer sheet whenever the user selects a route.
watch(
  () => mapStore.routes.length,
  (len) => { if (len > 0) layerSheetOpen.value = false },
)

// Refresh route safety scores whenever fresh sensor data arrives during a walk.
watch(
  () => sensorStore.lastUpdated,
  () => { if (mapStore.isNavigating) mapStore.refreshRouteScores() },
)

// When the time prediction target changes, re-score every route section at
// that time so polyline colours reflect the selected hour. Watch by ms value
// so re-picking the same minute still fires (Date is a fresh object each
// pick). Clearing targetTime restores the original "now" routes.
watch(
  () => predictionStore.targetTime?.getTime() ?? null,
  async (ms) => {
    if (ms) {
      await mapStore.applyTimeOverlay(predictionStore.targetTime)
    } else {
      mapStore.removeTimeOverlay()
    }
  },
)

// Epic 8 — Auto-brief the top route once per search when results first arrive.
// Reset the flag when routes are cleared so the next search briefs again.
let _routeBriefed = false
watch(
  () => mapStore.routes,
  (routes) => {
    if (routes && routes.length > 0 && !_routeBriefed) {
      _routeBriefed = true
      briefRoute(routes[0])
    }
    if (!routes || routes.length === 0) {
      _routeBriefed = false
    }
  },
  { deep: true },
)

// Start the sensor poll on mount. MapScreen is the owner of the poll lifecycle.
onMounted(() => {
  sensorStore.startPolling()
  hydrateSavedRouteIfRequested()
  greetIfNightTime()
})
onUnmounted(() => sensorStore.stopPolling())

// When MapScreen receives `?savedRouteId=...`, replay the saved origin +
// destination through mapStore, ask the Lambda to re-score today's routes
// AND the saved polyline in one call, then decide which surface to show:
//   - saved path is essentially today's best, or saved is already scoring
//     as well as today's best  → affirmation toast, normal preview.
//   - saved path differs meaningfully AND today's best scores higher  →
//     swap banner: the carousel previews the saved route, and the banner
//     offers a one-tap switch to today's better route.
async function hydrateSavedRouteIfRequested() {
  const savedRouteId = route.query.savedRouteId
  if (!savedRouteId || typeof savedRouteId !== 'string') {
    comparisonStore.reset()
    return
  }

  const saved = savedRoutesStore.getById(savedRouteId)
  // Strip the param so a manual reload of /map doesn't re-trigger the
  // refetch loop or surface a stale "savedRouteId" if the route was
  // deleted in the meantime.
  router.replace({ path: '/map', query: {} })

  if (!saved) {
    comparisonStore.reset()
    return
  }

  mapStore.setOrigin(saved.origin)
  mapStore.setDestination(saved.destination)
  savedRoutesStore.recordUse(saved.id)

  beginCheckingSavedRoute()
  try {
    const result = await mapStore.searchRoutes(null, {
      extraPolyline: saved.polyline || '',
    })
    if (!result) {
      comparisonStore.reset()
      return
    }

    const { savedRouteScored, savedVsBestMeaningfullyDifferent } = result
    const todaysLiveRoutes = [...mapStore.routes]
    const bestRoute = todaysLiveRoutes[0] || null

    const savedScore = savedRouteScored?.shieldwalk_score ?? null
    const bestScore = bestRoute?.shieldwalk_score ?? null
    const bestIsActuallyBetter =
      savedScore != null && bestScore != null && bestScore > savedScore

    if (
      savedRouteScored &&
      bestRoute &&
      savedVsBestMeaningfullyDifferent &&
      bestIsActuallyBetter
    ) {
      // Show the saved route as the preview (carousel collapses to one card),
      // stash today's live candidates in the comparison store so the swap
      // action can promote them when the user taps Switch.
      mapStore.setRoutes([savedRouteScored])
      comparisonStore.activate({
        savedRouteId: saved.id,
        savedRouteName: saved.name,
        savedRoute: savedRouteScored,
        todaysLiveRoutes,
      })
    } else if (savedRouteScored && bestRoute) {
      // Either the path overlap was high or the saved route already scores
      // as well as today's best — either way, affirm rather than nudge.
      comparisonStore.reset()
      showSavedIsBestToast(saved.name)
    } else {
      comparisonStore.reset()
    }
  } finally {
    endCheckingSavedRoute()
  }
}

const swapConfirmToast = ref('')
let swapConfirmToastTimer = null

function showSwapConfirmToast() {
  if (swapConfirmToastTimer) clearTimeout(swapConfirmToastTimer)
  swapConfirmToast.value = "Switched to today's best route"
  swapConfirmToastTimer = setTimeout(() => {
    swapConfirmToast.value = ''
    swapConfirmToastTimer = null
  }, 4000)
}

function handleSwapToBest() {
  const live = comparisonStore.todaysLiveRoutes
  if (!live || !live.length) return
  comparisonStore.swapToBest()
  mapStore.setRoutes(live)
  showSwapConfirmToast()
}

function handleUndoSwap() {
  const savedRoute = comparisonStore.savedRoute
  if (!savedRoute) return
  comparisonStore.undoSwap()
  mapStore.setRoutes([savedRoute])
  if (swapConfirmToastTimer) {
    clearTimeout(swapConfirmToastTimer)
    swapConfirmToastTimer = null
  }
  swapConfirmToast.value = ''
}

// Once the user actually starts walking, the swap suggestion is no longer
// relevant — clear it so it doesn't reappear when they return to preview.
watch(
  () => mapStore.isNavigating,
  (isNav) => {
    if (isNav) comparisonStore.reset()
  },
)

// Epic 8 — navigation voice and arrival TTS
let _arrivalSpoken = false
watch(
  () => mapStore.isNavigating,
  (navigating) => {
    if (navigating) {
      _arrivalSpoken = false
      startNavigationVoice()
    } else {
      stopNavigationVoice()
    }
  },
)
watch(
  () => mapStore.hasArrived,
  (arrived) => {
    if (arrived && !_arrivalSpoken) {
      _arrivalSpoken = true
      speakArrival()
    }
  },
)

async function handleEndNavigation() {
  // Stop any active sharing session before ending navigation.
  await sharingDialog.value?.stopSession()
  mapStore.stopNavigation()
}

async function handleNewRoute() {
  const pos = mapStore.userPosition
  if (!pos) return
  mapStore.stopNavigation()
  mapStore.isRerouting = true
  await mapStore.searchRoutes(pos)
}
</script>

<template>
  <div class="map-screen" :data-navigating="mapStore.isNavigating || undefined">
    <MapView
      ref="mapViewRef"
      :show-sensors="showSensors"
      :show-police="showPolice"
      :help-type-filters="helpTypeFilters"
      :return-path="returnPath"
      @section-tap="onSectionTap"
    />

    <DirectionalBadges />

    <SearchPanel @toggle-preferences="preferencesOpen = !preferencesOpen" />


    <RouteSelector />

    <SavedRouteSwapBanner
      @swap="handleSwapToBest"
      @undo="handleUndoSwap"
    />

    <!-- Iteration 2: Prediction results panel (US 3.1 / 3.2 / 3.3) -->
    <PredictionPanel />

    <!-- AC 3.4.1: Per-section detail panel -->
    <SectionDetailPanel :section="mapStore.selectedSection" @close="closeSectionDetail" />

    <DeviationAlertBanner
      v-if="(isOffRoute || isReturning) && !mapStore.hasArrived"
      :distance-m="distanceFromRoute"
      :is-returning="isReturning"
      :return-eta="returnEta"
      :is-minimized="isMinimized"
      @dismiss="dismissAlert"
      @get-back-on-route="initiateReturn"
      @new-route="handleNewRoute"
      @minimize="minimizeAlert"
      @expand="expandAlert"
    />

    <NavigationPanel v-if="!isOffRoute && !isReturning" />

    <PreferencesSheet :open="preferencesOpen" @close="preferencesOpen = false" />

    <LayersSheet
      v-model:open="layerSheetOpen"
      :show-sensors="showSensors"
      :show-police="showPolice"
      :help-type-filters="helpTypeFilters"
      @update:show-sensors="showSensors = $event"
      @update:show-police="showPolice = $event"
      @toggle-help-type="toggleHelpType"
    />

    <NavigationBar
      :is-share-active="sharingDialog?.isShareActive ?? false"
      :is-stopping-share="sharingDialog?.isStoppingShare ?? false"
      @open-share="sharingDialog?.open()"
      @end-navigation="handleEndNavigation"
    />

    <SharingDialog ref="sharingDialog" />

    <ArrivalDialog />

    <CompanionButton />
    <CompanionModal />
    <CompanionToast />
    <EmergencyOverlay />

    <Transition name="toast">
      <div v-if="showRejoinToast" class="rejoin-toast" role="status" aria-live="polite">
        Back on your route
      </div>
    </Transition>

    <Transition name="toast">
      <div
        v-if="showCheckingToast"
        class="checking-toast"
        role="status"
        aria-live="polite"
      >
        <span class="checking-toast__spinner" aria-hidden="true"></span>
        <span class="checking-toast__text">Comparing with today's best route…</span>
      </div>
    </Transition>

    <Transition name="toast">
      <div v-if="savedIsBestToast" class="saved-best-toast" role="status" aria-live="polite">
        <span class="saved-best-toast__check" aria-hidden="true">✓</span>
        <span class="saved-best-toast__text">Still today's best route</span>
      </div>
    </Transition>

    <Transition name="toast">
      <div
        v-if="swapConfirmToast"
        class="swap-confirm-toast"
        role="status"
        aria-live="polite"
      >
        <span class="swap-confirm-toast__check" aria-hidden="true">✓</span>
        <span class="swap-confirm-toast__text">{{ swapConfirmToast }}</span>
      </div>
    </Transition>

  </div>
</template>

<style scoped>
.map-screen {
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
}

.rejoin-toast {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + 80px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 9999;
  padding: 10px 20px;
  background: #1b5e20;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  border-radius: 20px;
  pointer-events: none;
  white-space: nowrap;
}

/* "Your saved route IS today's best" affirmation. Sits below the search
   panel so it doesn't fight the search header for attention. Themed
   surface + brand-accent border so it reads as a friendly system note,
   not an error/warning. The check glyph inherits brand colour from the
   border to tie the two visually. White-space normal + max-width so the
   route name can wrap on narrow phones. */
.saved-best-toast {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + var(--search-panel-height, 96px) + 16px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 250;
  display: flex;
  align-items: center;
  gap: 10px;
  /* Force the toast to its natural content width so "Still today's best
     route" always renders on a single line; cap with 92vw so it can
     never overflow the viewport on narrow phones. */
  width: max-content;
  max-width: 92vw;
  padding: 12px 16px;
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-brand);
  color: var(--sw-app-ink);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13.5px;
  font-weight: 600;
  border-radius: 14px;
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.12);
  pointer-events: none;
}

.saved-best-toast__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  font-size: 13px;
  font-weight: 800;
  flex-shrink: 0;
}

.saved-best-toast__text {
  line-height: 1.4;
  color: var(--sw-app-ink);
}

/* "Comparing with today's best route…" loading toast. Shares the saved-best
   toast's position + chrome so the success state can cross-fade smoothly
   into the same spot. Spinner uses brand colour against a low-opacity ink
   ring so it adapts to both light + dark themes via the same CSS vars. */
.checking-toast {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + var(--search-panel-height, 96px) + 16px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 250;
  display: flex;
  align-items: center;
  gap: 10px;
  /* Match the affirmation toast so both states share the same footprint
     and cross-fade in place. */
  width: max-content;
  max-width: 92vw;
  padding: 10px 16px;
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-brand);
  color: var(--sw-app-ink);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13.5px;
  font-weight: 600;
  border-radius: 14px;
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.12);
  pointer-events: none;
}

.checking-toast__spinner {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border: 2.5px solid color-mix(in srgb, var(--sw-app-ink, #1f2937) 15%, transparent);
  border-top-color: var(--sw-brand);
  border-radius: 50%;
  animation: checking-spinner-rotate 0.9s linear infinite;
}

.checking-toast__text {
  line-height: 1.4;
  color: var(--sw-app-ink);
}

@keyframes checking-spinner-rotate {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .checking-toast__spinner {
    animation-duration: 2.4s;
  }
}

.swap-confirm-toast {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + 80px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 9999;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 18px;
  background: #16a34a;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  border-radius: 20px;
  pointer-events: none;
  white-space: nowrap;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
}

.swap-confirm-toast__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.25);
  font-size: 11px;
  font-weight: 800;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.35s ease, transform 0.35s ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
</style>
