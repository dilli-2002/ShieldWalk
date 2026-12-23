<script setup>
import { ref, computed, nextTick, watch } from 'vue'
import { usePredictionStore } from '@/stores/prediction'
import { useMapStore } from '@/stores/map'

const predictionStore = usePredictionStore()
const mapStore = useMapStore()
// Phase 8p — sheet opens with NO mode selected. The previous "compare
// mode toggle defaulted to ON" hid the single-time picker behind a less
// prominent label and made users feel locked into compare. Now there are
// two visually equivalent mode tabs at the top; the user must explicitly
// pick one before any action UI appears.
const sheetOpen = ref(false)
const selectedMode = ref(null) // 'compare' | 'single' | null
const selectedQuick = ref(null)
const customHour = ref(new Date().getHours())
const customMinute = ref(0)
const showLocationHint = ref(false)
let hintTimer = null

// Quick-select buttons toggled in compare mode. Hard-capped at 2 — the
// PredictionPanel compare view also reads two side-by-side and the cards
// stop fitting comfortably beyond that on mobile.
const compareSlots = ref(new Set())
const COMPARE_MAX_SLOTS = 2

// Reactive shortcuts that read more naturally in template + JS.
const isCompareMode = computed(() => selectedMode.value === 'compare')
const isSingleMode  = computed(() => selectedMode.value === 'single')

// Phase 8n: aggressively pin the sheet to scrollTop=0 every time it opens.
// On smaller viewports the content can exceed max-height, and the slide-up
// transition + browser scroll-anchoring conspire to leave the sheet scrolled
// to the bottom — hiding the header + Compare toggle. We reset 3 times:
// immediately after DOM update, on the next frame, and after the 300ms
// slide-up transition completes. Combined with overflow-anchor:none in CSS,
// this defeats every race condition we've seen.
const sheetEl = ref(null)
function pinSheetToTop() {
  if (sheetEl.value) sheetEl.value.scrollTop = 0
}
watch(sheetOpen, async (open) => {
  if (!open) return
  await nextTick()
  pinSheetToTop()
  requestAnimationFrame(pinSheetToTop)
  setTimeout(pinSheetToTop, 350)
})

// Phase 8s: PredictionPanel's X "back" action bumps predictionStore's
// pickerOpenRequest counter. We re-open the picker sheet when it changes,
// so the user sees the picker re-appear (with their previous selections
// intact) instead of the panel just vanishing.
watch(
  () => predictionStore.pickerOpenRequest,
  () => {
    if (hasRoute.value) sheetOpen.value = true
  },
)

const QUICK_OPTIONS = [
  { key: 'now', label: 'Now', offset: 0 },
  { key: '+30', label: '+30 min', offset: 30 },
  { key: '+60', label: '+60 min', offset: 60 },
  { key: '+120', label: '+2 hr', offset: 120 },
]

// Require both origin and destination before AI predictions
const hasRoute = computed(() => !!mapStore.origin && !!mapStore.destination)

const chipLabel = computed(() => {
  if (!predictionStore.isPredictedMode) return 'AI Path Plan'
  const t = predictionStore.targetTime
  if (!t) return 'AI Path Plan'
  return '🤖 ' + t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
})

const chipActive = computed(() => predictionStore.isPredictedMode)

function openSheet() {
  if (!hasRoute.value) {
    // Show hint that locations are needed
    showLocationHint.value = true
    if (hintTimer) clearTimeout(hintTimer)
    hintTimer = setTimeout(() => { showLocationHint.value = false }, 3000)
    return
  }
  sheetOpen.value = true
}

function closeSheet() {
  sheetOpen.value = false
  // If the user closes the sheet without confirming, drop any staged-but-
  // unconfirmed quick selection so re-opening doesn't show a misleading
  // highlighted chip. We keep the staged value when a prediction is
  // already live (it represents the active prediction, not a staged one).
  if (!predictionStore.isPredictedMode) {
    selectedQuick.value = null
  }
}

function resolveTime(offsetMinutes) {
  if (offsetMinutes === 0) return null // null = "now" / live
  const d = new Date()
  d.setMinutes(d.getMinutes() + offsetMinutes)
  return d
}

function resolveCustomTime() {
  const d = new Date()
  d.setHours(customHour.value, customMinute.value, 0, 0)
  // If the time is in the past, assume tomorrow
  if (d <= new Date()) {
    d.setDate(d.getDate() + 1)
  }
  return d
}

function getCenter() {
  // Use the midpoint between origin and destination
  const o = mapStore.origin?.latLng
  const d = mapStore.destination?.latLng
  if (o && d) return { lat: (o.lat + d.lat) / 2, lng: (o.lng + d.lng) / 2 }
  // Should not reach here because openSheet() gates on hasRoute
  if (o) return o
  if (d) return d
  return null
}

// Phase 8u Layer 1 — auto-search routes if the user opened AI mode without
// first pressing "Find safe routes". Layer 2's time-overlay re-scoring needs
// mapStore.routes to be populated, otherwise applyTimeOverlay() is a no-op
// and the map shows nothing for the predicted time. Awaited so by the time
// fetchPrediction sets targetTime, routes are already loaded and the
// MapScreen watcher's applyTimeOverlay has something to operate on.
//
// We tag the routes as AI-auto-loaded so exitAiMode() can drop them on AI
// exit — without the tag, exiting AI would leave the user staring at a
// RouteSelector full of routes they never explicitly searched for.
async function ensureRoutesLoaded() {
  if (mapStore.routes.length) return
  await mapStore.searchRoutes()
  mapStore.setAiAutoLoadedRoutes(true)
}

async function selectQuick(key) {
  if (isCompareMode.value) {
    // Compare mode: pure toggle, NEVER auto-trigger. The user clicks the
    // explicit "Compare these times" button when they're ready.
    if (compareSlots.value.has(key)) {
      // Force reactivity: Set mutations don't trigger Vue refs by themselves.
      const next = new Set(compareSlots.value)
      next.delete(key)
      compareSlots.value = next
      return
    }
    // Adding — enforce max-2 cap. Disabled state on the button means this
    // shouldn't fire, but defend against keyboard activation just in case.
    if (compareSlots.value.size >= COMPARE_MAX_SLOTS) return
    const next = new Set(compareSlots.value)
    next.add(key)
    compareSlots.value = next
    return
  }

  // Single mode: chip clicks STAGE the selection only — they never fetch
  // by themselves. The user reviews the highlighted choice and confirms via
  // the explicit "Show this time" button below the grid. Re-clicking the
  // already-staged chip deselects it; re-clicking it while a prediction
  // is already live is a one-tap shortcut to clear the prediction and
  // return the map to live colours (sheet stays open).
  if (selectedQuick.value === key) {
    if (predictionStore.isPredictedMode) {
      predictionStore.clearPrediction()
    }
    selectedQuick.value = null
    return
  }
  selectedQuick.value = key
}

// Confirm button for single mode — runs the actual prediction fetch and
// closes the sheet. Kept as its own function so the chip-click stays
// purely staging.
async function confirmSingleSelection() {
  if (!selectedQuick.value) return
  const opt = QUICK_OPTIONS.find((o) => o.key === selectedQuick.value)
  if (!opt) return
  const time = resolveTime(opt.offset)
  const center = getCenter()
  await ensureRoutesLoaded()
  await predictionStore.fetchPrediction(time, center.lat, center.lng)
  closeSheet()
}

async function runComparisonAndClose() {
  if (compareSlots.value.size !== COMPARE_MAX_SLOTS) return
  await runComparison()
  closeSheet()
}

async function selectCustom() {
  // Custom picker is only rendered in single mode (Phase 8q), so we don't
  // need a compare-mode branch here.
  const time = resolveCustomTime()
  const center = getCenter()
  selectedQuick.value = 'custom'
  await ensureRoutesLoaded()
  await predictionStore.fetchPrediction(time, center.lat, center.lng)
  closeSheet()
}

function getComparisonTimes() {
  return [...compareSlots.value].map((key) => {
    const opt = QUICK_OPTIONS.find((o) => o.key === key)
    return opt ? resolveTime(opt.offset) : null
  })
}

async function runComparison() {
  const times = getComparisonTimes()
  if (times.length < 2) return
  const center = getCenter()
  await ensureRoutesLoaded()
  await predictionStore.fetchComparison(times, center.lat, center.lng)
}

function resetToNow() {
  // Despite the name, this is the "exit AI mode" action — reset the local
  // sheet state to the freshly-opened defaults (no mode picked, no slots).
  // Phase 8u: routes Layer 1 silently auto-loaded should also clear here,
  // so exitAiMode() in mapStore handles both prediction + AI-flagged routes.
  mapStore.exitAiMode()
  selectedMode.value = null
  selectedQuick.value = null
  compareSlots.value = new Set()
  closeSheet()
}

function setMode(mode) {
  if (selectedMode.value === mode) return // already active
  selectedMode.value = mode
  // Switching modes wipes any selection from the previous mode so the user
  // doesn't carry over confusing state (e.g. 1 compare slot left over after
  // switching to single mode).
  compareSlots.value = new Set()
  selectedQuick.value = null
  predictionStore.clearPrediction()
}

const hours = Array.from({ length: 24 }, (_, i) => i)
const minutes = [0, 15, 30, 45]
</script>

<template>
  <!-- Time chip in search panel -->
  <div class="time-picker-chip-wrap">
    <button
      class="time-chip"
      :class="{
        'time-chip--active': chipActive,
        'time-chip--loading': predictionStore.isLoading,
        'time-chip--disabled': !hasRoute && !chipActive,
      }"
      @click="openSheet"
    >
      <svg
        class="time-chip-icon"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="currentColor"
      >
        <path
          d="M21 10.12h-6.78l2.74-2.82c-2.73-2.7-7.15-2.8-9.88-.1-2.73 2.71-2.73 7.08 0 9.79s7.15 2.71 9.88 0C18.32 15.65 19 14.08 19 12.1h2c0 1.98-.88 4.55-2.64 6.29-3.51 3.48-9.21 3.48-12.72 0-3.5-3.47-3.5-9.11 0-12.58 3.51-3.47 9.14-3.47 12.65 0L21 3v7.12zM12.5 8v4.25l3.5 2.08-.72 1.21L11 13V8h1.5z"
        />
      </svg>
      <span class="time-chip-label">{{ chipLabel }}</span>
      <span v-if="predictionStore.isLoading" class="chip-spinner"></span>
    </button>
    <button
      v-if="chipActive"
      class="time-chip-clear"
      aria-label="Back to live mode"
      @click="resetToNow"
    >
      ✕
    </button>

    <!-- Hint: set locations first -->
    <Transition name="tp-hint-fade">
      <div v-if="showLocationHint" class="tp-location-hint">
        ⚠️ Enter a start point and destination first
      </div>
    </Transition>
  </div>

  <!-- Phase 8o: Teleport backdrop + sheet to <body>. SearchPanel (which now
       hosts FutureTimePicker after Phase 8) uses backdrop-filter, which makes
       it the containing block for any position:fixed descendants. Without
       teleport, .tp-sheet's "bottom: 0" anchors to SearchPanel's bottom edge
       (~280px from viewport top) instead of the viewport — pushing the top
       of the sheet (handle, header, Compare toggle) above the visible area.
       Teleporting escapes that containing block so fixed positioning works
       relative to the viewport again. -->
  <Teleport to="body">
    <!-- Bottom sheet backdrop -->
    <Transition name="tp-backdrop">
      <div v-if="sheetOpen" class="tp-backdrop" @click="closeSheet"></div>
    </Transition>

    <!-- Time picker bottom sheet -->
    <Transition name="tp-sheet">
      <div v-if="sheetOpen" ref="sheetEl" class="tp-sheet" role="dialog" aria-label="Select time">
      <div class="tp-handle" @click="closeSheet"></div>

      <div class="tp-header">
        <span class="tp-title">When are you walking?</span>
        <button class="tp-close" aria-label="Close" @click="closeSheet">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>

      <!-- Phase 8p — two equally-prominent mode tabs replace the old
           "Compare times" toggle. No mode is active until the user picks. -->
      <div class="tp-mode-tabs" role="tablist" aria-label="Choose a mode">
        <button
          class="tp-mode-tab"
          :class="{ 'tp-mode-tab--active': isCompareMode }"
          role="tab"
          :aria-selected="isCompareMode"
          @click="setMode('compare')"
        >
          Compare 2 times
        </button>
        <button
          class="tp-mode-tab"
          :class="{ 'tp-mode-tab--active': isSingleMode }"
          role="tab"
          :aria-selected="isSingleMode"
          @click="setMode('single')"
        >
          Pick one time
        </button>
      </div>

      <!-- Empty state hint when no mode picked yet -->
      <p v-if="!selectedMode" class="tp-mode-empty">
        Pick a mode above to choose when you're walking.
      </p>

      <!-- Quick select buttons (visible in either mode) -->
      <div v-if="selectedMode" class="tp-quick-grid">
        <button
          v-for="opt in QUICK_OPTIONS"
          :key="opt.key"
          class="tp-quick-btn"
          :class="{
            'tp-quick-btn--selected':
              isCompareMode ? compareSlots.has(opt.key) : selectedQuick === opt.key,
          }"
          :disabled="
            isCompareMode &&
            compareSlots.size >= COMPARE_MAX_SLOTS &&
            !compareSlots.has(opt.key)
          "
          @click="selectQuick(opt.key)"
        >
          {{ opt.label }}
        </button>
      </div>

      <!-- Compare action button (compare mode only) -->
      <div v-if="isCompareMode" class="tp-compare-action">
        <button
          class="tp-compare-btn"
          :disabled="compareSlots.size !== COMPARE_MAX_SLOTS"
          @click="runComparisonAndClose"
        >
          {{
            compareSlots.size === 0
              ? 'Pick 2 times to compare'
              : compareSlots.size === 1
                ? 'Pick 1 more time'
                : `Compare these ${COMPARE_MAX_SLOTS} times`
          }}
        </button>
      </div>

      <!-- Single-mode confirm button — chip clicks stage only; this commits
           the staged time and runs the prediction. Disabled until a chip
           is staged so the affordance is unmistakeable. -->
      <div v-if="isSingleMode" class="tp-compare-action">
        <button
          class="tp-compare-btn"
          :disabled="!selectedQuick || selectedQuick === 'custom' || predictionStore.isLoading"
          @click="confirmSingleSelection"
        >
          {{ selectedQuick && selectedQuick !== 'custom' ? 'Show this time' : 'Pick a time first' }}
        </button>
      </div>

      <!-- Custom time picker — single mode only. Phase 8q: keeping it out
           of compare mode tightens the mental model (compare = pick 2 from
           the quick options, single = pick any time including custom). -->
      <div v-if="isSingleMode" class="tp-custom">
        <span class="tp-custom-label">Or pick a custom time</span>
        <div class="tp-custom-row">
          <select v-model.number="customHour" class="tp-select">
            <option v-for="h in hours" :key="h" :value="h">
              {{ String(h).padStart(2, '0') }}
            </option>
          </select>
          <span class="tp-colon">:</span>
          <select v-model.number="customMinute" class="tp-select">
            <option v-for="m in minutes" :key="m" :value="m">
              {{ String(m).padStart(2, '0') }}
            </option>
          </select>
          <button class="tp-custom-go" @click="selectCustom">
            Go
          </button>
        </div>
      </div>

      <!-- Predicted mode disclaimer -->
      <p class="tp-disclaimer">
        Future conditions are <strong>predicted</strong> based on historical patterns. Actual
        conditions may differ.
      </p>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.time-picker-chip-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  margin-bottom: 10px;
  position: relative;
}

.time-chip--disabled {
  opacity: 0.5;
  cursor: default;
}

.tp-location-hint {
  position: absolute;
  top: 44px;
  left: 0;
  z-index: 100;
  padding: 8px 14px;
  background: #1e293b;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 500;
  border-radius: 10px;
  white-space: nowrap;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
}

.tp-hint-fade-enter-active,
.tp-hint-fade-leave-active {
  transition: opacity 0.2s ease;
}
.tp-hint-fade-enter-from,
.tp-hint-fade-leave-to {
  opacity: 0;
}

.time-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 16px;
  border: 1.5px solid var(--sw-brand);
  border-radius: 20px;
  background: var(--sw-brand-soft);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  color: var(--sw-brand-strong);
  cursor: pointer;
  transition: all 0.25s ease;
  -webkit-tap-highlight-color: transparent;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}

.time-chip:hover {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
  transform: translateY(-1px);
}

.time-chip--active {
  background: var(--sw-brand);
  border-color: var(--sw-brand-strong);
  color: var(--sw-app-ink-on-brand);
  box-shadow: 0 3px 12px rgba(0, 0, 0, 0.2);
}

.time-chip--loading {
  opacity: 0.7;
}

.time-chip-icon {
  flex-shrink: 0;
}

.chip-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--sw-brand-soft);
  border-top-color: var(--sw-brand-strong);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.time-chip-clear {
  width: 28px;
  height: 28px;
  border: 1px solid var(--sw-app-border);
  border-radius: 50%;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink-sub);
  font-size: 13px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* Backdrop */
.tp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 400;
  background: var(--sw-app-overlay);
}

.tp-backdrop-enter-active,
.tp-backdrop-leave-active {
  transition: opacity 0.25s ease;
}
.tp-backdrop-enter-from,
.tp-backdrop-leave-to {
  opacity: 0;
}

/* Sheet */
.tp-sheet {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 410;
  background: var(--sw-app-surface);
  border-radius: 22px 22px 0 0;
  padding: 8px 20px calc(env(safe-area-inset-bottom, 0px) + 20px);
  box-shadow: 0 -6px 30px rgba(0, 0, 0, 0.14);
  max-height: 90vh;
  overflow-y: auto;
  /* Stop the browser's scroll-anchoring from "stabilising" the bottom of
     the content into view after the slide-up transition completes. Paired
     with the JS scrollTop=0 watcher in setup. */
  overflow-anchor: none;
}

.tp-sheet-enter-active,
.tp-sheet-leave-active {
  transition: transform 0.3s cubic-bezier(0.32, 0.72, 0, 1);
}
.tp-sheet-enter-from,
.tp-sheet-leave-to {
  transform: translateY(100%);
}

.tp-handle {
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: var(--sw-app-border-strong);
  margin: 8px auto 16px;
  cursor: pointer;
}

.tp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.tp-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

.tp-close {
  width: 32px;
  height: 32px;
  border: 1px solid var(--sw-app-border);
  background: var(--sw-app-surface-2);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--sw-app-ink-sub);
  cursor: pointer;
}

/* Compare toggle */
/* Phase 8q — mode tabs are two side-by-side bordered buttons in the app's
   rose theme. Inactive = white card with pink border + pink text (still
   reads as a "real" choice, not greyed-out). Active = filled solid pink.
   No more grey segmented-control track. */
.tp-mode-tabs {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
}

.tp-mode-tab {
  flex: 1;
  padding: 12px 10px;
  border: 2px solid var(--sw-brand);
  background: var(--sw-app-surface);
  border-radius: 12px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 700;
  color: var(--sw-brand-strong);
  cursor: pointer;
  transition: background-color 0.18s, color 0.18s, box-shadow 0.18s, transform 0.1s;
  -webkit-tap-highlight-color: transparent;
}

.tp-mode-tab:hover:not(.tp-mode-tab--active) {
  background: var(--sw-brand-soft);
}

.tp-mode-tab:active {
  transform: scale(0.98);
}

.tp-mode-tab--active {
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  border-color: var(--sw-brand-strong);
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.18);
}

/* Prompt under the tabs when no mode picked — bold near-black text so
   the user clearly notices the next step, but with no box/colour clash
   with the yellow disclaimer below. */
.tp-mode-empty {
  margin: 0 0 16px;
  text-align: center;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  color: var(--sw-app-ink);
  line-height: 1.4;
}

/* Quick grid */
.tp-quick-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 18px;
}

.tp-quick-btn {
  height: 44px;
  border: 1.5px solid var(--sw-app-border-strong);
  border-radius: 12px;
  background: var(--sw-app-surface-2);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  color: var(--sw-app-ink);
  cursor: pointer;
  transition:
    background-color 0.15s,
    border-color 0.15s,
    color 0.15s;
  -webkit-tap-highlight-color: transparent;
}

.tp-quick-btn--selected {
  background: var(--sw-brand-soft);
  border-color: var(--sw-brand);
  color: var(--sw-brand-strong);
}

.tp-quick-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.tp-quick-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* Compare action button — only visible in compare mode */
.tp-compare-action {
  margin-bottom: 12px;
}

.tp-compare-btn {
  width: 100%;
  height: 44px;
  border: none;
  border-radius: 12px;
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 0.15s, opacity 0.2s;
  -webkit-tap-highlight-color: transparent;
  letter-spacing: 0.02em;
}

.tp-compare-btn:hover:not(:disabled) {
  background: var(--sw-brand-strong);
}

.tp-compare-btn:active:not(:disabled) {
  transform: scale(0.99);
}

.tp-compare-btn:disabled {
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink-faint);
  cursor: not-allowed;
}

/* Custom time */
.tp-custom {
  margin-bottom: 16px;
}

.tp-custom-label {
  display: block;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
  color: var(--sw-app-ink-sub);
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-bottom: 8px;
}

.tp-custom-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tp-select {
  flex: 1;
  height: 44px;
  border: 1.5px solid var(--sw-app-border-strong);
  border-radius: 12px;
  padding: 0 12px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 600;
  color: var(--sw-app-ink);
  background: var(--sw-app-surface);
  appearance: none;
  -webkit-appearance: none;
  text-align: center;
}

.tp-colon {
  font-size: 20px;
  font-weight: 700;
  color: var(--sw-app-ink-sub);
}

.tp-custom-go {
  height: 44px;
  padding: 0 20px;
  border: none;
  border-radius: 12px;
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.tp-custom-go:active:not(:disabled) {
  opacity: 0.9;
}

.tp-custom-go:disabled {
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink-faint);
  cursor: not-allowed;
}

.tp-disclaimer {
  font-size: 11px;
  color: var(--sw-app-ink-sub);
  line-height: 1.5;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--sw-app-warning) 14%, var(--sw-app-surface));
  border-radius: 10px;
  border-left: 3px solid var(--sw-app-warning);
}

.tp-disclaimer strong {
  color: var(--sw-app-warning);
}
</style>
