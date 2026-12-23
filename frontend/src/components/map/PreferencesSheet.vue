<script setup>
import { watch } from 'vue'
import { usePreferencesStore } from '@/stores/preferences'
import { useMapStore } from '@/stores/map'

const props = defineProps({
  open: { type: Boolean, required: true },
})
const emit = defineEmits(['close'])

const prefs = usePreferencesStore()
const mapStore = useMapStore()

const dimensions = [
  { key: 'lighting', label: 'Lighting', hint: 'Street-light density near the route' },
  { key: 'crowd', label: 'Crowd', hint: 'Live pedestrian activity nearby' },
  { key: 'distance', label: 'Distance', hint: 'How much shorter routes are preferred' },
  { key: 'amenities', label: 'Amenities', hint: 'Open services, toilets, seating' },
]

const reflectionReasons = {
  too_quiet: 'your last walk felt too quiet',
  too_crowded: 'your last walk felt too crowded',
  lighting_too_dark: 'your last walk felt too dark',
  felt_followed: 'you noted that you felt followed',
  unsafe_crossing: 'you flagged an unsafe crossing',
}

watch(
  () => ({ ...prefs.weights }),
  () => {
    if (!props.open) return
    mapStore.requestRescore()
  },
  { deep: true },
)

// Sliders are now independent 0-100 importance levels — adjusting one
// no longer touches the others. The routing Lambda gets a normalised
// fraction (each weight ÷ total) via prefs.normalizedFractions, so the
// math still works out: setting Lighting=100 and Crowd=100 means the
// two factors are equally maxed, and distance/amenities at lower
// values weigh in less. We display the raw 0-100 number (not %) so
// the UI doesn't lie about "percent of total" — it's an importance
// dial, not a budget.
function onSliderInput(key, event) {
  const v = Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0)))
  prefs.setWeight(key, v)
}

function onReset() {
  prefs.resetToDefaults()
}

function onResetDimension(key) {
  prefs.resetDimensionToManual(key)
}

function onResetLearned() {
  prefs.resetAllAutoAdjustments()
}

function adjustmentFor(key) {
  return prefs.autoAdjustmentSummary(key)
}

function formatDelta(delta) {
  const rounded = Math.round(delta)
  return rounded > 0 ? `+${rounded}` : `${rounded}`
}

function reasonFor(summary) {
  if (!summary?.sourceTag) return 'your recent walk reflection'
  return reflectionReasons[summary.sourceTag] || 'your recent walk reflection'
}

function onClose() {
  emit('close')
}
</script>

<template>
  <Transition name="pref-slide">
    <div v-if="open" class="pref-sheet" role="dialog" aria-label="Route scoring preferences">
      <div class="handle" aria-hidden="true"></div>
      <div class="pref-header">
        <h3 class="font-heading">Scoring preferences</h3>
        <button type="button" class="close-btn" aria-label="Close preferences" @click="onClose">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
          </svg>
        </button>
      </div>

      <p class="pref-caption">
        Drag each slider to set how much that factor matters. Higher = more weight in your score.
      </p>

      <div class="pref-list">
        <div v-for="dim in dimensions" :key="dim.key" class="pref-row">
          <div class="pref-row-head">
            <span class="pref-label">
              {{ dim.label }}
              <span
                v-if="prefs.isAutoAdjusted(dim.key)"
                class="pref-badge tone-mild"
                :title="`Auto-adjusted from ${prefs.lastManualValues[dim.key]} to ${prefs.weights[dim.key]}`"
              >auto-adjusted</span>
            </span>
            <span class="pref-value">{{ prefs.weights[dim.key] }}</span>
          </div>
          <input
            type="range"
            class="pref-slider"
            min="0"
            max="100"
            step="1"
            :value="prefs.weights[dim.key]"
            :style="{ '--filled': prefs.weights[dim.key] + '%' }"
            :aria-label="`${dim.label} importance`"
            @input="(e) => onSliderInput(dim.key, e)"
          />
          <div class="pref-row-foot">
            <div class="pref-hint">{{ dim.hint }}</div>
            <button
              v-if="prefs.isAutoAdjusted(dim.key)"
              type="button"
              class="reset-dim-btn"
              @click="onResetDimension(dim.key)"
            >Reset to my setting</button>
          </div>
          <div
            v-if="adjustmentFor(dim.key)"
            class="pref-auto-note"
            role="note"
          >
            <strong>{{ formatDelta(adjustmentFor(dim.key).delta) }}</strong>
            from your setting of {{ adjustmentFor(dim.key).manual }}
            because {{ reasonFor(adjustmentFor(dim.key)) }}.
          </div>
        </div>
      </div>

      <div class="pref-actions">
        <button
          v-if="prefs.hasAutoAdjustments"
          type="button"
          class="reset-learned-btn"
          @click="onResetLearned"
        >Reset learned changes</button>
        <button type="button" class="reset-btn" @click="onReset">Reset to defaults</button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.pref-sheet {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--sw-app-surface);
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.12);
  padding: 8px 20px calc(env(safe-area-inset-bottom, 12px) + 16px);
  z-index: 300;
  max-height: 70vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.handle {
  width: 36px;
  height: 4px;
  background: var(--sw-app-border-strong);
  border-radius: 2px;
  margin: 0 auto 10px;
}

.pref-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.pref-header h3 {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: var(--sw-app-ink);
  margin: 0;
}

.close-btn {
  width: 34px;
  height: 34px;
  border: 1px solid var(--sw-app-border);
  border-radius: 10px;
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink-sub);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.15s, color 0.15s, transform 0.1s;
}

.close-btn:hover {
  color: var(--sw-app-ink);
}

.close-btn:active {
  background: var(--sw-app-border);
  transform: scale(0.96);
}

.pref-caption {
  margin: 6px 0 12px;
  font-size: 13px;
  color: var(--sw-app-ink-sub);
}

.pref-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pref-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pref-row-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}

.pref-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--sw-app-ink);
}

.pref-value {
  font-size: 14px;
  font-weight: 700;
  /* Same hex as the slider track fill so the number on the right
     visually ties to the colour of the bar below. */
  color: #DD8088;
  font-variant-numeric: tabular-nums;
}

/* Fully themed slider — the native accent-color leaves the unfilled
   portion of the track at the browser default (a hard dark grey) which
   clashes badly with the soft cream day palette. We restyle the track
   ourselves on both engines so it reads as soft surface tone + filled
   brand colour. WebKit doesn't have ::progress so we use a CSS custom
   property `--filled` (set inline from the bound value) inside a linear
   gradient on the track. Firefox has ::-moz-range-progress so we use
   that natively. */
.pref-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 24px;
  background: transparent;
  cursor: pointer;
  outline: none;
  margin: 4px 0 2px;
  --filled: 0%;
}

/* WebKit / Blink track. Slider fill uses a slightly warmer / deeper
   rose than --sw-brand so the 6px-thin band reads as obviously pink
   (the lighter dusty brand was perceived as cool blue-grey at this
   size), but stays a touch lighter than --sw-brand-strong which felt
   too saturated. Lives as a local literal (not a global token) since
   it's tuned for THIS slider's specific size — promoting it would
   override unrelated UI. */
.pref-slider::-webkit-slider-runnable-track {
  -webkit-appearance: none;
  appearance: none;
  height: 6px;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    #DD8088 0%,
    #DD8088 var(--filled),
    var(--sw-app-surface-2) var(--filled),
    var(--sw-app-surface-2) 100%
  );
  border: 1px solid var(--sw-app-border);
}

.pref-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--sw-brand);
  border: 2px solid var(--sw-app-surface);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  margin-top: -7px;
  cursor: grab;
  transition: transform 0.1s ease;
}

.pref-slider::-webkit-slider-thumb:active {
  transform: scale(1.12);
  cursor: grabbing;
}

/* Firefox track + filled progress + thumb */
.pref-slider::-moz-range-track {
  height: 6px;
  border-radius: 999px;
  background: var(--sw-app-surface-2);
  border: 1px solid var(--sw-app-border);
}

.pref-slider::-moz-range-progress {
  height: 6px;
  border-radius: 999px;
  background: #DD8088;
}

.pref-slider::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--sw-brand);
  border: 2px solid var(--sw-app-surface);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  cursor: grab;
  transition: transform 0.1s ease;
}

.pref-slider::-moz-range-thumb:active {
  transform: scale(1.12);
  cursor: grabbing;
}

.pref-slider:focus-visible::-webkit-slider-thumb {
  outline: 2px solid var(--sw-brand);
  outline-offset: 3px;
}

.pref-slider:focus-visible::-moz-range-thumb {
  outline: 2px solid var(--sw-brand);
  outline-offset: 3px;
}

.pref-hint {
  font-size: 12px;
  color: var(--sw-app-ink-faint);
}

.pref-row-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}

.pref-auto-note {
  margin-top: 6px;
  padding: 8px 10px;
  border: 1px solid #bfdbfe;
  border-radius: 8px;
  background: #eff6ff;
  color: #1e3a8a;
  font-size: 12px;
  line-height: 1.35;
}

.pref-auto-note strong {
  font-weight: 800;
}

.pref-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 999px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-left: 6px;
  vertical-align: middle;
}
.pref-badge.tone-mild { background: #dbeafe; color: #1e3a8a; }
.pref-badge.tone-warn { background: #fef3c7; color: #92400e; }
.pref-badge.tone-mute { background: #e5e7eb; color: var(--sw-app-ink-sub); }

.reset-dim-btn {
  background: transparent;
  border: 1px solid var(--sw-app-border);
  color: var(--sw-app-ink-sub);
  font-size: 12px;
  font-weight: 600;
  padding: 6px 10px;
  border-radius: 8px;
  cursor: pointer;
  min-height: 30px;
  -webkit-tap-highlight-color: transparent;
}
.reset-dim-btn:active {
  background: var(--sw-app-surface-2);
}

.pref-actions {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}

.reset-btn,
.reset-learned-btn {
  height: 38px;
  padding: 0 16px;
  border: 1px solid var(--sw-app-border-strong);
  background: var(--sw-app-surface);
  color: var(--sw-app-ink-sub);
  border-radius: 10px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.reset-learned-btn {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1e3a8a;
}

.reset-btn:active,
.reset-learned-btn:active {
  background: var(--sw-app-surface-2);
}

.pref-slide-enter-active,
.pref-slide-leave-active {
  transition:
    transform 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.3s ease;
}

.pref-slide-enter-from,
.pref-slide-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
</style>
