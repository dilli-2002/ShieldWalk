<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useMapStore } from '@/stores/map'
import { usePredictionStore } from '@/stores/prediction'
import { useOnboardingStore } from '@/stores/onboarding'
import { useDrawer } from '@/composables/useDrawer'
import LocationSearch from '@/components/map/LocationSearch.vue'
import FutureTimePicker from '@/components/map/FutureTimePicker.vue'
import ThemeToggleButton from '@/components/ThemeToggleButton.vue'

const mapStore = useMapStore()
const predictionStore = usePredictionStore()
const onboarding = useOnboardingStore()
const { open: openDrawer } = useDrawer()

const emit = defineEmits(['toggle-preferences'])

const editingSearch = ref(false)

const showFullSearch = computed(
  () => !mapStore.routes.length || editingSearch.value,
)

// Phase 8u — measure the panel's actual height so the LayersSheet FAB can
// pin itself just below us. SearchPanel's height varies a lot between full
// search mode (~300px) and route-summary collapsed mode (~180px), and a
// fixed offset clipped the FAB into the panel during full search. The
// observer publishes height as a CSS custom property on <html> so any
// component can read it without prop drilling.
const panelEl = ref(null)
let resizeObs = null

// Phase 8u — onboarding tour step 1: gear hint. The bubble is gated on the
// store's `showPrefsHint` (true on first visit) plus a small post-mount
// delay so it appears after the panel slide-in finishes. No auto-dismiss
// timer — the user must explicitly click ✕ or tap the gear, which advances
// the tour to step 2 (layers hint, in LayersSheet).
const showPrefsBubble = ref(false)

function dismissPrefsHint() {
  showPrefsBubble.value = false
  onboarding.dismissPrefsHint()
}

// The gear is a TOGGLE: tap once to open the prefs sheet, tap again to
// close it. We tried @dblclick first but it's unreliable on touch
// (`touch-action: manipulation` suppresses double-tap detection on
// mobile, and on desktop the 300ms debounce would delay every single
// click). A simple toggle is the most predictable cross-platform
// gesture — same single tap also doubles as the "close again" path
// the user asked for.
function toggleGearAndDismissHint() {
  dismissPrefsHint()
  emit('toggle-preferences')
}

// Hoisted out of onMounted so watchers below can call it directly.
// Publishes the current panel height as a CSS variable so the layers
// FAB + zoom buttons in MapView can sit just below the panel.
function publishPanelHeight() {
  if (!panelEl.value) return
  document.documentElement.style.setProperty(
    '--search-panel-height',
    `${panelEl.value.offsetHeight}px`,
  )
}

onMounted(() => {
  if (panelEl.value) {
    publishPanelHeight()
    resizeObs = new ResizeObserver(publishPanelHeight)
    resizeObs.observe(panelEl.value)
  }

  if (onboarding.showPrefsHint) {
    setTimeout(() => { showPrefsBubble.value = true }, 800)
  }
})

// ResizeObserver is supposed to fire on any layout change, but in
// practice it sometimes misses the v-if/v-else swap when the user
// flips between full-search and route-summary modes — or when AI mode
// exits and the panel content reflows. Belt + braces: any time the
// content-shaping signals change, force a publish on the next tick
// so layers FAB and zoom buttons re-anchor below the new panel
// bottom instead of overlapping the search content.
watch(
  () => [
    predictionStore.isPredictedMode,
    mapStore.routes.length,
    editingSearch.value,
  ],
  () => {
    nextTick(publishPanelHeight)
  },
)

onUnmounted(() => {
  if (resizeObs) {
    resizeObs.disconnect()
    resizeObs = null
  }
  document.documentElement.style.removeProperty('--search-panel-height')
})

const originShort = computed(() => mapStore.origin?.name?.split(',')[0] ?? '')
const destShort = computed(() => mapStore.destination?.name?.split(',')[0] ?? '')

function onOriginChange(place) {
  mapStore.setOrigin(place)
}

function onDestinationChange(place) {
  mapStore.setDestination(place)
}

function searchRoutes() {
  mapStore.searchRoutes()
  editingSearch.value = false
}

function startEditing() {
  editingSearch.value = true
}
</script>

<template>
  <div v-if="!mapStore.isNavigating" ref="panelEl" class="search-panel">
    <div class="search-header">
      <button
        v-if="!predictionStore.isPredictedMode"
        class="icon-btn hamburger-btn"
        aria-label="Open navigation menu"
        @click="openDrawer"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
          <path d="M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z" />
        </svg>
      </button>
      <button
        v-else
        class="icon-btn hamburger-btn back-btn"
        aria-label="Exit AI predicted mode and return to live"
        @click="mapStore.exitAiMode()"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
          <path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/>
        </svg>
      </button>

      <div class="search-title-wrap">
        <svg class="walk-icon" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <path d="M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM9.8 8.9L7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6l1.8-.7" />
        </svg>
        <span class="search-title">ShieldWalk</span>
      </div>

      <!-- Theme toggle sits to the LEFT of the gear so the day/night flip
           is always one tap away from the map. We tried embedding it inside
           the prefs sheet first, but a one-time onboarding hint is the only
           place it would have been discoverable, and burying a chrome
           control inside settings violates the "platform-level affordances
           live in the chrome" pattern. Compact 38×38 variant matches the
           gear button's footprint. -->
      <ThemeToggleButton variant="compact" class="theme-toggle-slot" />

      <div class="gear-wrap">
        <button
          class="icon-btn gear-btn"
          :class="{ 'gear-btn--pulse': showPrefsBubble }"
          aria-label="Toggle scoring preferences"
          @click="toggleGearAndDismissHint"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
            <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.44.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61L4.9 11.06c-.05.3-.09.63-.09.94 0 .31.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.04.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
          </svg>
        </button>
        <Transition name="prefs-hint-fade">
          <div
            v-if="showPrefsBubble"
            class="prefs-hint"
            role="tooltip"
          >
            <div class="prefs-hint-arrow" aria-hidden="true"></div>
            <span class="prefs-hint-text">
              👉 Tap <strong>⚙</strong> to set your safety preferences first.<br />
              Routes are ranked by what matters to you.
            </span>
            <button
              class="prefs-hint-close"
              aria-label="Dismiss preferences hint"
              @click.stop="dismissPrefsHint"
            >×</button>
          </div>
        </Transition>
      </div>
    </div>

    <template v-if="showFullSearch">
      <div class="search-inputs">
        <LocationSearch
          placeholder="Start point"
          :show-current-location="true"
          :model-value="mapStore.origin"
          @update:model-value="onOriginChange"
        />
        <LocationSearch
          placeholder="Destination"
          :show-current-location="false"
          :model-value="mapStore.destination"
          @update:model-value="onDestinationChange"
        />
      </div>

      <button
        class="search-btn"
        :disabled="!mapStore.origin || !mapStore.destination || mapStore.isSearching"
        @click="searchRoutes"
      >
        <span v-if="mapStore.isSearching" class="spinner"></span>
        <span v-else>Find Most Comfortable Routes</span>
      </button>
    </template>

    <button
      v-else
      class="route-summary"
      type="button"
      aria-label="Edit start point and destination"
      @click="startEditing"
    >
      <span class="summary-text">
        <strong>{{ originShort }}</strong>
        <span class="summary-arrow" aria-hidden="true">→</span>
        <strong>{{ destShort }}</strong>
      </span>
      <span class="summary-edit-icon" aria-hidden="true">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>
        </svg>
      </span>
    </button>

    <FutureTimePicker />

    <div v-if="mapStore.error" class="error-msg">{{ mapStore.error }}</div>
  </div>
</template>

<style scoped>
.search-panel {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  padding: 16px;
  padding-top: calc(env(safe-area-inset-top, 0px) + 12px);
  z-index: 100;
  /* Painted in two stops so the panel is solid up top and fades to the
     active surface tone — works in both themes via the linear-gradient
     consuming --sw-app-surface (with alpha applied via color-mix). */
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--sw-app-surface) 95%, transparent) 70%,
    color-mix(in srgb, var(--sw-app-surface) 0%, transparent)
  );
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: var(--sw-app-ink);
}

.search-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

/* Icon buttons sit on the search panel's surface. Adding a subtle
   surface-2 background gives them a discoverable button affordance —
   especially in night mode where transparent icons floated unanchored
   against the dark map. Hover deepens the surface so interaction stays
   obvious. */
.icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: 1px solid var(--sw-app-border);
  background: var(--sw-app-surface-2);
  border-radius: 12px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, border-color 0.15s, transform 0.1s;
}

.icon-btn:active {
  transform: scale(0.96);
}

.hamburger-btn {
  color: var(--sw-app-ink);
  flex-shrink: 0;
}

.hamburger-btn:hover {
  background: var(--sw-brand-soft);
  border-color: color-mix(in srgb, var(--sw-brand) 28%, transparent);
}

.gear-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

/* Header layout: [hamburger] [title] [theme-toggle] [gear].
   theme-toggle is always the 3rd child — auto-margin pushes it plus the
   gear to the right edge so the toolbar's right cluster stays anchored
   regardless of how wide the title row is. */
.search-header > .theme-toggle-slot {
  margin-left: auto;
}

.gear-btn {
  color: var(--sw-app-ink);
  flex-shrink: 0;
}

.gear-btn:hover {
  background: var(--sw-brand-soft);
  border-color: color-mix(in srgb, var(--sw-brand) 28%, transparent);
}

/* Phase 8u — pulse the gear while the hint is showing so the eye lands on
   the right target even after the user starts reading the bubble text. */
.gear-btn--pulse {
  animation: gear-pulse 1.6s ease-in-out infinite;
}

@keyframes gear-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(194, 24, 91, 0.45); }
  50%      { box-shadow: 0 0 0 8px rgba(194, 24, 91, 0); }
}

/* Hint balloon — sits below the gear with an upward arrow. Anchored to
   .gear-wrap (position: relative) so it follows the icon in case the
   header layout shifts. Right-aligned to keep the bubble fully on-screen
   on narrow phones; arrow nudged toward the gear via right offset. */
.prefs-hint {
  position: absolute;
  top: calc(100% + 12px);
  right: -8px;
  z-index: 600;
  width: 260px;
  padding: 12px 32px 12px 14px;
  background: linear-gradient(135deg, #c2185b 0%, #880e4f 100%);
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
  border-radius: 12px;
  box-shadow: 0 8px 26px rgba(194, 24, 91, 0.45), 0 0 0 4px rgba(194, 24, 91, 0.12);
}

.prefs-hint strong {
  font-weight: 800;
}

.prefs-hint-arrow {
  position: absolute;
  top: -6px;
  right: 22px;
  width: 12px;
  height: 12px;
  background: #c2185b;
  transform: rotate(45deg);
  border-radius: 2px;
}

.prefs-hint-close {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 24px;
  height: 24px;
  border: none;
  background: rgba(255, 255, 255, 0.18);
  color: #fff;
  border-radius: 50%;
  font-size: 16px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  -webkit-tap-highlight-color: transparent;
}

.prefs-hint-close:hover,
.prefs-hint-close:active {
  background: rgba(255, 255, 255, 0.32);
}

.prefs-hint-fade-enter-active,
.prefs-hint-fade-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}
.prefs-hint-fade-enter-from,
.prefs-hint-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.search-title-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

.walk-icon {
  color: var(--sw-rose, #c2185b);
}

.search-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

.search-inputs {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}

.search-btn {
  width: 100%;
  height: 48px;
  border: none;
  border-radius: 12px;
  background: var(--sw-rose, #c2185b);
  color: white;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.2s, opacity 0.2s, transform 0.1s;
  box-shadow: 0 2px 10px rgba(194, 24, 91, 0.3);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.search-btn:hover:not(:disabled) {
  background: var(--sw-rose-dk, #880e4f);
}

.search-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.search-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.spinner {
  width: 22px;
  height: 22px;
  border: 3px solid rgba(255, 255, 255, 0.3);
  border-top-color: white;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.error-msg {
  margin-top: 8px;
  padding: 10px 14px;
  background: color-mix(in srgb, var(--sw-app-danger) 14%, var(--sw-app-surface));
  color: var(--sw-app-danger);
  border-radius: 10px;
  font-size: 13px;
  text-align: center;
}

.route-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 44px;
  padding: 0 14px;
  margin-bottom: 12px;
  background: var(--sw-app-surface);
  border: 1.5px solid var(--sw-app-border);
  border-radius: 12px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  color: var(--sw-app-ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: border-color 0.2s, background-color 0.15s, transform 0.1s;
}

.route-summary:hover {
  background: var(--sw-app-surface-2);
  border-color: var(--sw-app-border-strong);
}

.route-summary:active {
  transform: scale(0.99);
}

.summary-text {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.summary-text strong {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.summary-arrow {
  color: #9ca3af;
  flex-shrink: 0;
}

.summary-edit-icon {
  flex-shrink: 0;
  margin-left: 8px;
  color: #6b7280;
  display: flex;
  align-items: center;
}
</style>
