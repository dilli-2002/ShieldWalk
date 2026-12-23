<script setup>
import { computed, ref, watchEffect } from 'vue'
import { useMapStore } from '@/stores/map'
import { useOnboardingStore } from '@/stores/onboarding'

const mapStore = useMapStore()
const onboarding = useOnboardingStore()

const props = defineProps({
  showSensors: { type: Boolean, default: true },
  showPolice: { type: Boolean, default: true },
  helpTypeFilters: { type: Array, default: () => ['shelter', 'hospital', 'transport'] },
})

const emit = defineEmits([
  'update:showSensors',
  'update:showPolice',
  'toggle-help-type',
])

const HELP_LAYER_TYPES = [
  { key: 'shelter', label: 'Shelters', color: '#34A853', letter: 'S' },
  { key: 'hospital', label: 'Hospitals', color: '#EA4335', letter: 'H' },
  { key: 'transport', label: 'Transport', color: '#4285F4', letter: 'T' },
]

// The FAB and sheet share one open/close state managed here.
const isOpen = defineModel('open', { type: Boolean, default: false })

// Phase 8u — onboarding tour step 2: layers hint. Surfaces automatically
// after the prefs hint is dismissed (showLayersHint becomes true in the
// onboarding store). Small reactive delay so the prefs bubble's exit
// animation has time to play before this one appears, otherwise the two
// look like a glitchy swap. Z-index 250 puts it above the FAB but below
// PreferencesSheet (300) — so if the user dismissed prefs hint by tapping
// the gear, this bubble waits behind the prefs sheet and reveals when
// the sheet closes. Clean visual hand-off either way.
const showLayersBubble = ref(false)
let layersBubbleTimer = null

watchEffect(() => {
  if (layersBubbleTimer) {
    clearTimeout(layersBubbleTimer)
    layersBubbleTimer = null
  }
  if (onboarding.showLayersHint) {
    layersBubbleTimer = setTimeout(() => { showLayersBubble.value = true }, 400)
  } else {
    showLayersBubble.value = false
  }
})

function dismissLayersHint() {
  showLayersBubble.value = false
  onboarding.dismissLayersHint()
}

function openSheetAndDismissHint() {
  dismissLayersHint()
  isOpen.value = true
}

function close() {
  isOpen.value = false
}

const legendExpanded = ref(false)
</script>

<template>
  <!-- Layers FAB, hidden when routes are being shown without navigation -->
  <Transition name="fab-pop">
    <button
      v-if="!mapStore.badgePanelOpen"
      class="layers-fab"
      :class="{
        'layers-fab--active': isOpen,
        'layers-fab--nav': mapStore.isNavigating,
        'layers-fab--pulse': showLayersBubble,
      }"
      aria-label="Map layers"
      @click="showLayersBubble ? openSheetAndDismissHint() : (isOpen = !isOpen)"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M11.99 18.54l-7.37-5.73L3 14.07l9 7 9-7-1.63-1.27-7.38 5.74zm.01-2.71l7.36-5.73L21 8.93l-9-7-9 7 1.63 1.27L12 15.83z" />
      </svg>
    </button>
  </Transition>

  <!-- Onboarding tour step 2: hint pointing at the layers FAB -->
  <Transition name="layers-hint-fade">
    <div
      v-if="showLayersBubble && !mapStore.badgePanelOpen"
      class="layers-hint"
      role="tooltip"
    >
      <div class="layers-hint-arrow" aria-hidden="true"></div>
      <span class="layers-hint-text">
        👉 Tap here to toggle <strong>map layers</strong> — pedestrian sensors, police stations, shelters, hospitals &amp; transport.
      </span>
      <button
        class="layers-hint-close"
        aria-label="Dismiss layers hint"
        @click.stop="dismissLayersHint"
      >×</button>
    </div>
  </Transition>

  <!-- Route legend: collapsed pill during navigation, full card otherwise -->
  <Transition name="legend-fade">
    <div
      v-if="mapStore.routes.length > 0 && !isOpen"
      class="route-legend"
      :class="{
        'route-legend--nav': mapStore.isNavigating && !legendExpanded,
        'route-legend--nav-expanded': mapStore.isNavigating && legendExpanded,
        'route-legend--pill': mapStore.isNavigating && !legendExpanded,
      }"
      :role="mapStore.isNavigating ? 'button' : undefined"
      :aria-label="mapStore.isNavigating && !legendExpanded ? 'Expand route comfort legend' : 'Route colour legend'"
      @click="mapStore.isNavigating && (legendExpanded = !legendExpanded)"
    >
      <!-- Minimised pill (nav mode only) -->
      <template v-if="mapStore.isNavigating && !legendExpanded">
        <div class="legend-pill">
          <span class="legend-dot" style="background:#34a853"></span>
          <span class="legend-dot" style="background:#fbbc04"></span>
          <span class="legend-dot" style="background:#ea4335"></span>
          <span class="legend-pill-label">Comfort</span>
          <svg class="legend-pill-chevron" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7 10l5 5 5-5z"/>
          </svg>
        </div>
      </template>

      <!-- Full legend -->
      <template v-else>
        <div class="legend-title-row">
          <span class="legend-title">Route comfort</span>
          <button
            v-if="mapStore.isNavigating"
            class="legend-collapse-btn"
            aria-label="Collapse legend"
            @click.stop="legendExpanded = false"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M7 14l5-5 5 5z"/>
            </svg>
          </button>
        </div>
        <div class="legend-row">
          <span class="legend-line" style="background: #34a853"></span>
          <span class="legend-label">Comfortable (≥ 80)</span>
        </div>
        <div class="legend-row">
          <span class="legend-line" style="background: #fbbc04"></span>
          <span class="legend-label">Moderate (50–79)</span>
        </div>
        <div class="legend-row">
          <span class="legend-line" style="background: #ea4335"></span>
          <span class="legend-label">Less comfortable (&lt; 50)</span>
        </div>
        <div class="legend-row">
          <span class="legend-line legend-line--dotted"></span>
          <span class="legend-label">AI predicted</span>
        </div>
        <div class="legend-row">
          <span class="legend-line legend-line--dashed"></span>
          <span class="legend-label">No data</span>
        </div>
      </template>
    </div>
  </Transition>

  <!-- Backdrop -->
  <Transition name="backdrop-fade">
    <div v-if="isOpen" class="layers-backdrop" aria-hidden="true" @click="close"></div>
  </Transition>

  <!-- Bottom sheet -->
  <Transition name="sheet-slide">
    <div
      v-if="isOpen"
      class="layers-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="Map layers"
    >
      <div class="sheet-handle" @click="close"></div>

      <div class="sheet-header">
        <span class="sheet-title">Map Layers</span>
        <button class="sheet-close" aria-label="Close" @click="close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
          </svg>
        </button>
      </div>

      <!-- Pedestrian sensors row -->
      <div class="layer-row">
        <span class="layer-marker" style="background: #34a853"></span>
        <div class="layer-info">
          <span class="layer-name">Pedestrian Sensors</span>
          <span class="layer-desc">Live crowd counts</span>
        </div>
        <button
          class="toggle-switch"
          :class="{ 'toggle-switch--on': showSensors }"
          :aria-pressed="showSensors"
          aria-label="Toggle pedestrian sensors"
          @click="emit('update:showSensors', !showSensors)"
        >
          <span class="toggle-thumb"></span>
        </button>
      </div>

      <!-- Police station row -->
      <div class="layer-row">
        <span class="layer-marker" style="background: #1a237e">P</span>
        <div class="layer-info">
          <span class="layer-name">Police Station</span>
          <span class="layer-desc">Nearest station</span>
        </div>
        <button
          class="toggle-switch"
          :class="{ 'toggle-switch--on': showPolice }"
          :aria-pressed="showPolice"
          aria-label="Toggle police station"
          @click="emit('update:showPolice', !showPolice)"
        >
          <span class="toggle-thumb"></span>
        </button>
      </div>

      <div class="sheet-section-label">Help Locations</div>

      <div v-for="t in HELP_LAYER_TYPES" :key="t.key" class="layer-row">
        <span class="layer-marker" :style="{ background: t.color }">{{ t.letter }}</span>
        <div class="layer-info">
          <span class="layer-name">{{ t.label }}</span>
        </div>
        <button
          class="toggle-switch"
          :class="{ 'toggle-switch--on': helpTypeFilters.includes(t.key) }"
          :aria-pressed="helpTypeFilters.includes(t.key)"
          :aria-label="`Toggle ${t.label}`"
          @click="emit('toggle-help-type', t.key)"
        >
          <span class="toggle-thumb"></span>
        </button>
      </div>

    </div>
  </Transition>
</template>

<style scoped>
/* Layers FAB — anchored to SearchPanel's measured bottom edge via the
   --search-panel-height variable (published by SearchPanel's
   ResizeObserver). The 24px buffer clears the panel's gradient fade
   tail; the 320px fallback matches typical full-search panel height +
   safe-area inset on notched phones, so the FAB doesn't briefly land
   ON TOP of the panel content during the first frame before
   ResizeObserver fires. */
.layers-fab {
  position: absolute;
  top: calc(var(--search-panel-height, 320px) + 24px);
  right: 16px;
  z-index: 200;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  border: none;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
  box-shadow: 0 3px 14px rgba(0, 0, 0, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.2s,
    transform 0.15s,
    top 0.25s cubic-bezier(0.4, 0, 0.2, 1);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.layers-fab--active {
  background: var(--sw-rose, #c2185b);
  color: #fff;
}

/* During navigation SearchPanel is hidden — drop FAB back to bottom-right
   above the NavigationBar. Use safe-area-aware calc so it clears the bar
   on devices with a gesture nav inset (safe-area-inset-bottom > 8px). */
.layers-fab--nav {
  top: auto;
  bottom: calc(env(safe-area-inset-bottom, 8px) + 104px);
}

/* Pulse the FAB while the onboarding hint bubble points at it. */
.layers-fab--pulse {
  animation: layers-fab-pulse 1.6s ease-in-out infinite;
}

@keyframes layers-fab-pulse {
  0%, 100% { box-shadow: 0 3px 14px rgba(0, 0, 0, 0.18), 0 0 0 0 rgba(194, 24, 91, 0.5); }
  50%      { box-shadow: 0 3px 14px rgba(0, 0, 0, 0.18), 0 0 0 10px rgba(194, 24, 91, 0); }
}

/* Onboarding tour step 2: layers hint bubble. Anchored to the same top
   coordinate as the FAB so it sits at the same vertical line, with the
   bubble extending leftward and an arrow pointing right at the FAB.
   z-index 250: above FAB (200), below PreferencesSheet/LayersSheet (300)
   so when the prefs sheet is open this bubble naturally hides under it. */
.layers-hint {
  position: absolute;
  top: calc(var(--search-panel-height, 190px) + 18px);
  right: 76px;
  z-index: 250;
  width: 240px;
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

.layers-hint strong {
  font-weight: 800;
}

.layers-hint-arrow {
  position: absolute;
  top: 14px;
  right: -6px;
  width: 12px;
  height: 12px;
  background: #c2185b;
  transform: rotate(45deg);
  border-radius: 2px;
}

.layers-hint-close {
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

.layers-hint-close:hover,
.layers-hint-close:active {
  background: rgba(255, 255, 255, 0.32);
}

.layers-hint-fade-enter-active,
.layers-hint-fade-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}
.layers-hint-fade-enter-from,
.layers-hint-fade-leave-to {
  opacity: 0;
  transform: translateX(8px);
}

.layers-fab:active {
  transform: scale(0.93);
}

.fab-pop-enter-active,
.fab-pop-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.fab-pop-enter-from,
.fab-pop-leave-to {
  opacity: 0;
  transform: scale(0.8);
}

/* Route legend chip */
.route-legend {
  position: absolute;
  bottom: 24px;
  left: 16px;
  z-index: 150;
  background: color-mix(in srgb, var(--sw-app-surface) 96%, transparent);
  color: var(--sw-app-ink);
  border: 1px solid var(--sw-app-border);
  border-radius: 12px;
  padding: 9px 12px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

/* Nav collapsed pill - sits just above the nav bar */
.route-legend--nav {
  bottom: calc(env(safe-area-inset-bottom, 8px) + 100px);
  padding: 7px 10px;
  cursor: pointer;
}

/* Nav expanded legend - raised to clear the S badge */
.route-legend--nav-expanded {
  bottom: calc(env(safe-area-inset-bottom, 0px) + 172px);
}

/* Pill layout */
.legend-pill {
  display: flex;
  align-items: center;
  gap: 5px;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.legend-pill-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 600;
  color: var(--sw-app-ink-sub);
  margin-left: 2px;
}

.legend-pill-chevron {
  color: var(--sw-app-ink-faint);
  margin-left: 1px;
}

/* Title row for expanded state with collapse button */
.legend-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}

.legend-collapse-btn {
  border: none;
  background: none;
  padding: 0;
  cursor: pointer;
  color: var(--sw-app-ink-faint);
  display: flex;
  align-items: center;
  -webkit-tap-highlight-color: transparent;
}

.legend-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 10px;
  font-weight: 700;
  color: var(--sw-app-ink-faint);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.legend-row {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 2px 0;
}

.legend-line {
  display: inline-block;
  width: 20px;
  height: 4px;
  border-radius: 2px;
  flex-shrink: 0;
}

.legend-line--dashed {
  background: repeating-linear-gradient(
    90deg, #9ca3af 0px, #9ca3af 5px, transparent 5px, transparent 9px
  ) !important;
}

/* Dotted variant - matches the on-map AI-predicted polyline style. The
   dot pattern is finer than the dashed "no data" variant so the two
   are visually distinct in the legend. */
.legend-line--dotted {
  background: repeating-linear-gradient(
    90deg,
    var(--sw-brand) 0px,
    var(--sw-brand) 2px,
    transparent 2px,
    transparent 5px
  ) !important;
}

.legend-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  color: var(--sw-app-ink-sub);
}

.legend-fade-enter-active,
.legend-fade-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
}

.legend-fade-enter-from,
.legend-fade-leave-to {
  opacity: 0;
  transform: translateX(-6px);
}

/* Backdrop */
.layers-backdrop {
  position: absolute;
  inset: 0;
  z-index: 290;
  background: rgba(0, 0, 0, 0.3);
}

.backdrop-fade-enter-active,
.backdrop-fade-leave-active {
  transition: opacity 0.25s ease;
}

.backdrop-fade-enter-from,
.backdrop-fade-leave-to {
  opacity: 0;
}

/* Bottom sheet */
.layers-sheet {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 300;
  background: var(--sw-app-surface);
  border-radius: 22px 22px 0 0;
  padding: 8px 20px calc(env(safe-area-inset-bottom, 0px) + 24px);
  box-shadow: 0 -6px 30px rgba(0, 0, 0, 0.14);
}

.sheet-slide-enter-active,
.sheet-slide-leave-active {
  transition: transform 0.3s cubic-bezier(0.32, 0.72, 0, 1);
}

.sheet-slide-enter-from,
.sheet-slide-leave-to {
  transform: translateY(100%);
}

.sheet-handle {
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: #d1d5db;
  margin: 8px auto 16px;
  cursor: pointer;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.sheet-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 17px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

.sheet-close {
  width: 32px;
  height: 32px;
  border: none;
  background: #f1f5f9;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #64748b;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.sheet-section-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 600;
  color: #9ca3af;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  margin: 14px 0 6px;
}

.layer-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 0;
  border-bottom: 1px solid #f1f5f9;
}

.layer-row:last-of-type {
  border-bottom: none;
}

.layer-marker {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  border: 2px solid rgba(255, 255, 255, 0.6);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.22);
}

.layer-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.layer-name {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 500;
  color: var(--sw-app-ink);
}

.layer-desc {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: #94a3b8;
}

/* Material Design 3 Switch */
.toggle-switch {
  width: 52px;
  height: 32px;
  border-radius: 16px;
  border: 2px solid #79747e;
  background: #e6e0e9;
  position: relative;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.2s ease, border-color 0.2s ease;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.toggle-switch--on {
  background: #34a853;
  border-color: #34a853;
}

.toggle-thumb {
  position: absolute;
  top: 6px;
  left: 6px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #79747e;
  transition: transform 0.2s ease, width 0.2s ease, height 0.2s ease, top 0.2s ease, background-color 0.2s ease;
  will-change: transform;
}

.toggle-switch--on .toggle-thumb {
  width: 24px;
  height: 24px;
  top: 2px;
  background: var(--sw-app-surface);
  transform: translateX(16px);
}

</style>
