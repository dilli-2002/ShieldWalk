<script setup>
/**
 * PredictionPanel — US 3.1, 3.2, 3.3 display
 *
 * Shows predicted walking conditions for a future time, or a side-by-side
 * comparison of multiple time slots. Includes baseline comparison labels
 * and links to ScoreBreakdown for explainability (US 3.4).
 */
import { computed, ref, watch } from 'vue'
import { usePredictionStore } from '@/stores/prediction'
import ScoreBreakdown from './ScoreBreakdown.vue'

const predictionStore = usePredictionStore()

// Phase 8u — handle is drag-to-collapse, not drag-to-close. The X button
// still does the hierarchical "back" (compare → picker, single → compare).
// Drag down → collapse, drag up → expand, tap → toggle. New prediction or
// switching between compare ↔ single resets to expanded so the user actually
// sees the fresh content instead of a tucked-away handle.
const collapsed = ref(false)
const dragStartY = ref(null)
const SNAP_THRESHOLD_PX = 50

watch(
  () => [predictionStore.prediction, predictionStore.comparisonMode],
  () => { collapsed.value = false },
)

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
  else collapsed.value = !collapsed.value
}

// A: tapping a comparison card promotes it to the single-time detail view.
function selectCompareResult(result) {
  predictionStore.selectComparisonResult(result)
}

// C: bar_risk uses an inverted ramp — high score means more nearby venues
// (= worse comfort), so colour goes red as the number rises. Mirrors the
// logic in ScoreBreakdown.vue so single-view and compare-view agree.
function barRiskColor(score) {
  const s = Number(score)
  if (s >= 60) return '#EA4335'
  if (s >= 30) return '#F9AB00'
  return '#34A853'
}

const showPanel = computed(
  () => predictionStore.hasPrediction && !predictionStore.isLoading,
)

// AC 3.3.3: Insufficient data flag
const hasInsufficientData = computed(() => {
  return predictionStore.prediction?.insufficient_data === true
})

function scoreColor(score) {
  const s = Number(score)
  if (s >= 80) return '#34A853'
  if (s >= 50) return '#FBBC04'
  return '#EA4335'
}

function badgeClass(score) {
  const s = Number(score)
  if (s >= 80) return 'pp-badge-high'
  if (s >= 50) return 'pp-badge-mod'
  return 'pp-badge-low'
}

// Icons describe the COMPARISON to the historical pattern at this time,
// NOT the absolute comfort. Quieter/busier/normal are descriptive — a
// route can be "about normal for this time" yet still have a low
// comfort score. So the "about normal" icon is a neutral equals sign
// rather than the previous green dot, which mis-implied "this is
// comfortable".
function comparisonIcon(key) {
  if (key === 'quieter_than_usual') return '↓'
  if (key === 'busier_than_usual') return '↑'
  return '≈'
}

function formatTime(isoStr) {
  try {
    const d = new Date(isoStr)
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return isoStr
  }
}

// Hierarchical close (Phase 8s — "X = back one step"):
//   1. Single view drilled from compare cards → step back to the compare
//      cards (don't lose the comparison the user just set up).
//   2. Anything else (compare cards or single view from picker) → step
//      back to the time picker sheet. Panel hides + picker re-opens with
//      previous selections preserved. Chip stays active (AI mode survives).
//      To fully exit AI mode, use back-arrow ← in SearchPanel or chip ✕.
function close() {
  const inSingleViewFromCompare =
    !predictionStore.comparisonMode &&
    predictionStore.prediction &&
    predictionStore.comparisonResults.length > 0
  if (inSingleViewFromCompare) {
    predictionStore.returnToComparison()
  } else {
    predictionStore.backToPicker()
  }
}
</script>

<template>
  <Transition name="pp-slide">
    <div
      v-if="showPanel"
      class="pp-panel"
      :class="{ collapsed }"
      role="region"
      aria-label="Predicted conditions"
    >
      <div
        class="pp-handle-area"
        role="button"
        tabindex="0"
        :aria-label="collapsed ? 'Expand predicted conditions panel' : 'Collapse predicted conditions panel'"
        :aria-expanded="!collapsed"
        @pointerdown="onHandlePointerDown"
        @pointerup="onHandlePointerUp"
        @pointercancel="dragStartY = null"
      >
        <div class="pp-handle" aria-hidden="true"></div>
      </div>

      <!-- Error state -->
      <div v-if="predictionStore.error" class="pp-error">
        {{ predictionStore.error }}
      </div>

      <!-- Single prediction (US 3.1 + 3.3) -->
      <template v-else-if="!predictionStore.comparisonMode && predictionStore.prediction">
        <div class="pp-header-row">
          <div class="pp-header">
            <span class="pp-predicted-badge">
              {{ predictionStore.prediction.is_predicted ? '📊 Predicted' : '📡 Live' }}
            </span>
            <h3 class="pp-title">
              Walking conditions at
              {{ formatTime(predictionStore.prediction.target_time) }}
            </h3>
          </div>
          <button class="pp-close" aria-label="Close" @click="close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              />
            </svg>
          </button>
        </div>

        <!-- Comfort score -->
        <div class="pp-score-row">
          <div
            class="pp-score-badge"
            :class="badgeClass(predictionStore.prediction.comfort_score)"
          >
            {{ predictionStore.prediction.comfort_score }}
          </div>
          <div class="pp-score-text">
            <span class="pp-score-label">Comfort score</span>
            <span class="pp-score-range">0 – 100</span>
          </div>
        </div>

        <!-- Baseline comparison (US 3.3) -->
        <div
          v-if="predictionStore.prediction.activity_detail"
          class="pp-comparison-chip"
          :class="`pp-comp-${predictionStore.prediction.activity_detail.comparison}`"
        >
          <span class="pp-comp-icon">
            {{ comparisonIcon(predictionStore.prediction.activity_detail.comparison) }}
          </span>
          <span class="pp-comp-text">
            {{ predictionStore.prediction.activity_detail.comparison_label }}
          </span>
        </div>

<!-- AC 3.3.3: Insufficient data fallback -->
        <div v-if="hasInsufficientData" class="pp-insufficient-data">
          📋 Limited historical data available for this time slot. Predictions may be less accurate.
        </div>

        <!-- Activity detail -->
        <div v-if="predictionStore.prediction.activity_detail" class="pp-activity-detail">
          <div class="pp-detail-row">
            <span class="pp-detail-label">Expected pedestrians</span>
            <span class="pp-detail-value">
              {{ predictionStore.prediction.activity_detail.predicted_pedestrians }}
            </span>
          </div>
          <div class="pp-detail-row">
            <span class="pp-detail-label">Usual for this time</span>
            <span class="pp-detail-value pp-detail-muted">
              {{ predictionStore.prediction.activity_detail.baseline_median }}
            </span>
          </div>
          <div class="pp-detail-row">
            <span class="pp-detail-label">Nearby sensors</span>
            <span class="pp-detail-value pp-detail-muted">
              {{ predictionStore.prediction.nearby_sensors }}
            </span>
          </div>
          <div class="pp-detail-row">
            <span class="pp-detail-label">Nearest help location</span>
            <span class="pp-detail-value pp-detail-muted">
              {{ predictionStore.prediction.help_proximity || '~5 min walk' }}
            </span>
          </div>
        </div>

        <!-- Score breakdown (US 3.4 + Phase 5b 5-dim model)
             Reads `breakdown.crowd` first (new lambda), falls back to
             `breakdown.activity` (legacy iter-1 lambda payload). -->
        <ScoreBreakdown
          v-if="predictionStore.prediction.breakdown"
          :crowd="
            predictionStore.prediction.breakdown.crowd?.score
              ?? predictionStore.prediction.breakdown.activity?.score
              ?? 0
          "
          :lighting="predictionStore.prediction.breakdown.lighting?.score || 0"
          :amenities="predictionStore.prediction.breakdown.amenities?.score || 0"
          :eyes="predictionStore.prediction.breakdown.eyes_on_street?.score ?? null"
          :bar-risk="predictionStore.prediction.breakdown.bar_risk?.score ?? null"
          :crowd-label="
            predictionStore.prediction.breakdown.crowd?.label
              || predictionStore.prediction.breakdown.activity?.label
              || ''
          "
          :lighting-label="predictionStore.prediction.breakdown.lighting?.label || ''"
          :amenities-label="predictionStore.prediction.breakdown.amenities?.label || ''"
          :eyes-label="predictionStore.prediction.breakdown.eyes_on_street?.label || ''"
          :bar-risk-label="predictionStore.prediction.breakdown.bar_risk?.label || ''"
          :help-proximity="predictionStore.prediction.help_proximity || '~5 min walk'"
          :start-expanded="false"
        />

        <!-- Disclaimer -->
        <p v-if="predictionStore.prediction.disclaimer" class="pp-disclaimer">
          ⚠️ {{ predictionStore.prediction.disclaimer }}
        </p>
      </template>

      <!-- Comparison mode (US 3.2) -->
      <template v-else-if="predictionStore.comparisonMode && predictionStore.comparisonResults.length">
        <div class="pp-header-row">
          <h3 class="pp-title">Compare walking conditions</h3>
          <button class="pp-close" aria-label="Close" @click="close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              />
            </svg>
          </button>
        </div>

        <div class="pp-comparison-scroll">
          <div
            v-for="(result, idx) in predictionStore.comparisonResults"
            :key="idx"
            class="pp-compare-card"
            :class="{ 'pp-compare-card--best': idx === predictionStore.bestComparisonIndex }"
            role="button"
            tabindex="0"
            :aria-label="`View detailed conditions at ${formatTime(result.target_time)}`"
            @click="selectCompareResult(result)"
            @keydown.enter="selectCompareResult(result)"
            @keydown.space.prevent="selectCompareResult(result)"
          >
            <div v-if="idx === predictionStore.bestComparisonIndex" class="pp-best-tag">
              ⭐ Best
            </div>
            <div class="pp-card-time">{{ formatTime(result.target_time) }}</div>
            <div
              class="pp-card-score"
              :style="{ background: scoreColor(result.comfort_score) }"
            >
              {{ result.comfort_score }}
            </div>
            <div class="pp-card-comp">
              <span class="pp-comp-icon">
                {{ comparisonIcon(result.activity_detail?.comparison) }}
              </span>
              <span class="pp-card-comp-text">
                {{ result.activity_detail?.comparison_label || 'N/A' }}
              </span>
            </div>
            <div class="pp-card-peds">
              👥 {{ result.activity_detail?.predicted_pedestrians || 0 }} expected
            </div>
            <div class="pp-card-breakdown">
              <div class="pp-mini-bar">
                <span class="pp-mini-label">Crowd</span>
                <div class="pp-mini-track">
                  <div
                    class="pp-mini-fill"
                    :style="{
                      width: `${(result.breakdown?.crowd?.score ?? result.breakdown?.activity?.score) || 0}%`,
                      background: scoreColor((result.breakdown?.crowd?.score ?? result.breakdown?.activity?.score) || 0),
                    }"
                  ></div>
                </div>
              </div>
              <div class="pp-mini-bar">
                <span class="pp-mini-label">Lighting</span>
                <div class="pp-mini-track">
                  <div
                    class="pp-mini-fill"
                    :style="{
                      width: `${result.breakdown?.lighting?.score || 0}%`,
                      background: scoreColor(result.breakdown?.lighting?.score || 0),
                    }"
                  ></div>
                </div>
              </div>
              <div class="pp-mini-bar">
                <span class="pp-mini-label">Amenities</span>
                <div class="pp-mini-track">
                  <div
                    class="pp-mini-fill"
                    :style="{
                      width: `${result.breakdown?.amenities?.score || 0}%`,
                      background: scoreColor(result.breakdown?.amenities?.score || 0),
                    }"
                  ></div>
                </div>
              </div>
              <div v-if="result.breakdown?.eyes_on_street" class="pp-mini-bar">
                <span class="pp-mini-label">Eyes</span>
                <div class="pp-mini-track">
                  <div
                    class="pp-mini-fill"
                    :style="{
                      width: `${result.breakdown.eyes_on_street.score || 0}%`,
                      background: scoreColor(result.breakdown.eyes_on_street.score || 0),
                    }"
                  ></div>
                </div>
              </div>
              <div v-if="result.breakdown?.bar_risk" class="pp-mini-bar">
                <span class="pp-mini-label">Bar risk</span>
                <div class="pp-mini-track">
                  <div
                    class="pp-mini-fill"
                    :style="{
                      width: `${result.breakdown.bar_risk.score || 0}%`,
                      background: barRiskColor(result.breakdown.bar_risk.score || 0),
                    }"
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <p class="pp-disclaimer">
          ⚠️ Predicted conditions based on historical patterns. Actual conditions may vary.
        </p>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
.pp-panel {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--sw-app-surface);
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.1);
  padding: 0 16px calc(env(safe-area-inset-bottom, 8px) + 12px);
  max-height: 55vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  z-index: 200;
  transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
  will-change: transform;
}

/* Collapsed: slide so only the handle peeks above the bottom edge. */
.pp-panel.collapsed {
  transform: translateY(calc(100% - 28px));
}

.pp-handle-area {
  padding: 10px 0 4px;
  margin: 0 -16px 8px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}

.pp-handle-area:active {
  cursor: grabbing;
}

.pp-handle {
  width: 36px;
  height: 4px;
  background: var(--sw-app-border-strong);
  border-radius: 2px;
  margin: 0 auto;
}

.pp-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 12px;
}

.pp-header {
  flex: 1;
}

/* Phase 8u — was indigo; switched to brand rose so the "forecast / AI /
   interactive" elements (this badge + 'Why this score?' toggle) share
   one accent. Functional colours (score circle, comparison chip,
   breakdown bars) stay as they encode data meaning. */
.pp-predicted-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 8px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 700;
  background: var(--sw-brand-soft);
  color: var(--sw-brand-strong);
  border: 1px solid var(--sw-brand);
  margin-bottom: 6px;
}

.pp-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 17px;
  font-weight: 700;
  color: var(--sw-app-ink);
  margin: 0;
}

.pp-close {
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
  flex-shrink: 0;
}

/* Score row */
.pp-score-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 14px;
}

.pp-score-badge {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  flex-shrink: 0;
}

.pp-badge-high {
  background: #34a853;
}
.pp-badge-mod {
  background: #f9ab00;
  color: var(--sw-app-ink);
}
.pp-badge-low {
  background: #ea4335;
}

.pp-score-text {
  display: flex;
  flex-direction: column;
}

.pp-score-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--sw-app-ink);
}

.pp-score-range {
  font-size: 12px;
  color: var(--sw-app-ink-faint);
}

/* Comparison chip (US 3.3) */
.pp-comparison-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 12px;
  margin-bottom: 14px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 500;
}

/* These chips compare the predicted activity to the historical
   pattern at this time. The colour conveys WHICH WAY it deviates,
   NOT how comfortable the route is. "About normal" used to be green,
   which mis-implied "this is a comfortable walk" even when the
   actual comfort score was low. Now it's a neutral surface tone so
   users read "the activity is as expected for this hour" without a
   safety claim. Quieter/busier are kept tinted as low-key info — a
   meaningful deviation from the norm worth flagging, but still
   informational, not alarm-coded. */
.pp-comp-quieter_than_usual {
  background: color-mix(in srgb, #4F46E5 12%, var(--sw-app-surface));
  color: var(--sw-app-ink);
  border: 1px solid color-mix(in srgb, #4F46E5 28%, transparent);
}
.pp-comp-busier_than_usual {
  background: color-mix(in srgb, var(--sw-app-warning) 14%, var(--sw-app-surface));
  color: var(--sw-app-ink);
  border: 1px solid color-mix(in srgb, var(--sw-app-warning) 32%, transparent);
}
/* Chocolate-brown family — warm, neutral-but-distinct from the rest of
   the panel text. Day uses a deep cocoa that reads cleanly on cream;
   night gets a lighter caramel tan so it stays readable on dark navy.
   Subtle warm-tinted bg + matching border anchor the chip as its own
   element instead of fading into the panel surface. */
.pp-comp-about_normal {
  background: color-mix(in srgb, #7C4D2C 8%, var(--sw-app-surface));
  color: #6F4222;
  border: 1px solid color-mix(in srgb, #7C4D2C 26%, transparent);
  font-weight: 600;
}

[data-theme='night'] .pp-comp-about_normal {
  background: color-mix(in srgb, #D9A06B 10%, var(--sw-app-surface));
  color: #ECC18C;
  border-color: color-mix(in srgb, #D9A06B 32%, transparent);
}

.pp-comp-icon {
  font-size: 16px;
}

/* AC 3.3.3: Insufficient data */
.pp-insufficient-data {
  padding: 10px 12px;
  background: var(--sw-app-surface-2);
  border-radius: 10px;
  border-left: 3px solid var(--sw-brand);
  font-size: 12px;
  color: var(--sw-app-ink-sub);
  line-height: 1.5;
  margin-bottom: 12px;
}

/* Activity detail */
.pp-activity-detail {
  padding: 10px 14px;
  background: var(--sw-app-surface-2);
  border-radius: 12px;
  margin-bottom: 12px;
}

.pp-detail-row {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
}

.pp-detail-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  color: var(--sw-app-ink-sub);
}

.pp-detail-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

/* Phase 8u — was 500 (semi-light), bumped to 700 so the whole detail
   row reads as solid weight per user request. Colour stays muted to
   preserve hierarchy between primary/secondary metrics. */
.pp-detail-muted {
  font-weight: 700;
  color: var(--sw-app-ink-faint);
}

/* Disclaimer */
.pp-disclaimer {
  margin-top: 12px;
  padding: 10px 12px;
  background: color-mix(in srgb, var(--sw-app-warning) 14%, var(--sw-app-surface));
  border-radius: 10px;
  border-left: 3px solid var(--sw-app-warning);
  font-size: 11px;
  color: var(--sw-app-warning);
  line-height: 1.5;
}

/* Error */
.pp-error {
  padding: 14px;
  background: color-mix(in srgb, var(--sw-app-danger) 14%, var(--sw-app-surface));
  color: var(--sw-app-danger);
  border-radius: 12px;
  font-size: 13px;
  text-align: center;
}

/* Comparison cards (US 3.2) */
.pp-comparison-scroll {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  overflow-y: hidden;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-x;
  scroll-snap-type: x mandatory;
  padding-bottom: 4px;
  margin-bottom: 12px;
}

.pp-compare-card {
  flex-shrink: 0;
  width: 165px;
  padding: 14px;
  border-radius: 14px;
  background: var(--sw-app-surface-2);
  border: 2px solid transparent;
  position: relative;
  cursor: pointer;
  scroll-snap-align: start;
  -webkit-tap-highlight-color: transparent;
  transition: transform 0.12s ease, box-shadow 0.18s ease, border-color 0.18s ease;
}

.pp-compare-card:hover {
  border-color: #cbd5e1;
  box-shadow: 0 3px 12px rgba(15, 23, 42, 0.08);
}

.pp-compare-card:active {
  transform: scale(0.98);
}

.pp-compare-card:focus-visible {
  outline: 2px solid #c2185b;
  outline-offset: 2px;
}

.pp-compare-card--best {
  border-color: #34a853;
  background: #f0fdf4;
}

.pp-compare-card--best:hover {
  border-color: #2d8e47;
}

.pp-best-tag {
  position: absolute;
  top: -1px;
  right: 10px;
  padding: 2px 8px;
  border-radius: 0 0 8px 8px;
  background: #34a853;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 10px;
  font-weight: 700;
}

.pp-card-time {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-app-ink);
  margin-bottom: 8px;
}

.pp-card-score {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: #fff;
  margin-bottom: 8px;
}

.pp-card-comp {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 6px;
}

.pp-card-comp-text {
  font-size: 11px;
  color: var(--sw-app-ink-sub);
  line-height: 1.3;
}

.pp-card-peds {
  font-size: 11px;
  color: var(--sw-app-ink-sub);
  margin-bottom: 8px;
}

/* Mini breakdown bars in comparison cards */
.pp-card-breakdown {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pp-mini-bar {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pp-mini-label {
  font-size: 10px;
  color: var(--sw-app-ink-faint);
  width: 52px;
  flex-shrink: 0;
}

.pp-mini-track {
  flex: 1;
  height: 4px;
  background: var(--sw-app-border);
  border-radius: 2px;
  overflow: hidden;
}

.pp-mini-fill {
  height: 100%;
  border-radius: 2px;
  transition: width 0.4s ease;
  min-width: 1px;
}

/* Slide transition */
.pp-slide-enter-active,
.pp-slide-leave-active {
  transition:
    transform 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.3s ease;
}

.pp-slide-enter-from,
.pp-slide-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
</style>
