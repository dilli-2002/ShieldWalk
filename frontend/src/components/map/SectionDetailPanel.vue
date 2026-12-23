<script setup>
/**
 * SectionDetailPanel — AC 3.4.1, 3.4.2, 3.4.3
 *
 * Opens when Mia taps a specific route section on the map.
 * Shows per-section breakdown: quietness, lighting, nearby help.
 * Each factor has a plain label and value (e.g. "Lighting: Low").
 */
import { computed, ref, watch } from 'vue'
import { usePredictionStore } from '@/stores/prediction'

const props = defineProps({
  section: { type: Object, default: null },
})

const emit = defineEmits(['close'])

const predictionStore = usePredictionStore()

// Phase 8u — distinguish two flavours of "AI" on a section:
//   1. time_predicted (all 5 dims rescored at a future T via predict-conditions)
//      → show one top-left "📊 Predicted at HH:MM" badge, hide per-row badges.
//   2. ai_predicted only (live mode + this section had no pedestrian sensor,
//      so only crowd went through LightGBM, others are still real PostGIS)
//      → keep the per-row "🤖 AI predicted" badge on the crowd row, plus the
//      explanatory note that the OTHER dims are real Melbourne data.
const isTimePredicted = computed(() => !!props.section?.time_predicted)

const predictedTimeLabel = computed(() => {
  const t = predictionStore.targetTime
  if (!t) return ''
  return t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
})

// Phase 8u — drag-to-collapse (mirrors RouteSelector). The user complained
// that this panel covered the map with no way to peek underneath; closing
// the whole thing then losing the section context was too coarse. Now the
// handle is a real drag/tap target: drag down → collapse, drag up → expand,
// tap → toggle. Reset to expanded each time a new section is selected so
// the panel doesn't re-open in collapsed state.
const collapsed = ref(false)
const dragStartY = ref(null)
const SNAP_THRESHOLD_PX = 50

watch(
  () => props.section,
  (sec) => { if (sec) collapsed.value = false },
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

function scoreLabel(score) {
  const s = Number(score)
  if (s >= 80) return 'High'
  if (s >= 50) return 'Moderate'
  if (s > 0) return 'Low'
  return 'No data'
}

function scoreColor(score) {
  const s = Number(score)
  if (s >= 80) return '#34A853'
  if (s >= 50) return '#F9AB00'
  return '#EA4335'
}

// Inverted ramp for Bar Risk: high = many nearby venues = worse comfort.
// Mirrors ScoreBreakdown.vue so the section detail and route summary agree.
function barRiskColor(score) {
  const s = Number(score)
  if (s >= 60) return '#EA4335'
  if (s >= 30) return '#F9AB00'
  return '#34A853'
}

function badgeClass(score) {
  const s = Number(score)
  if (s >= 80) return 'sdp-badge-high'
  if (s >= 50) return 'sdp-badge-mod'
  return 'sdp-badge-low'
}

const factors = computed(() => {
  if (!props.section) return []
  const sec = props.section
  const tp = !!sec.time_predicted
  const list = [
    {
      icon: '👥',
      name: 'Street Quietness',
      value: scoreLabel(sec.crowd_score),
      score: sec.crowd_score || 0,
      covered: sec.crowd_covered,
      // In time-predicted mode all dims are AI-rescored — the top-left
      // "📊 Predicted" badge speaks for the whole card, so suppress the
      // per-row source chip here. Live mode keeps showing 📡 / 🤖 to
      // differentiate this section's crowd source from neighbours.
      source: tp ? null : (sec.crowd_source || (sec.crowd_covered ? 'sensor' : 'unknown')),
      detail: sec.crowd_score >= 50 ? 'Moderate foot traffic expected' : 'Quiet streets — fewer people around',
    },
    {
      icon: '💡',
      name: 'Lighting Level',
      value: scoreLabel(sec.light_score),
      score: sec.light_score || 0,
      covered: sec.light_covered,
      // Lighting is always a PostGIS query against the street_light table
      // (count + lux within 100 m) — never an ML prediction, so there's no
      // sensor-vs-AI distinction worth surfacing here.
      source: null,
      detail: sec.light_score >= 70 ? 'Well lit streets' : sec.light_score >= 40 ? 'Partial lighting coverage' : 'Limited street lighting',
    },
    {
      icon: '🏥',
      name: 'Nearby Help',
      value: sec.amenities_score >= 50 ? '~3 min walk' : sec.amenities_score > 0 ? '~7 min walk' : '~12 min walk',
      score: sec.amenities_score || 0,
      covered: sec.amenities_covered,
      // Amenities = weighted count of toilets / fountains / services /
      // furniture within 100 m via PostGIS — pure spatial DB lookup.
      source: null,
      detail: sec.amenities_score >= 50 ? 'Help locations nearby' : 'Few help locations in this area',
    },
  ]

  // Phase 8i: surface the same 5 dims the route summary shows. Eyes / Bar
  // Risk only render when the section payload includes them — avoids empty
  // rows on legacy section data that pre-dates Phase 5b.
  if (sec.eyes_score != null) {
    list.push({
      icon: '👀',
      name: 'Eyes on street',
      value: sec.eyes_score >= 70 ? 'Lots of activity' : sec.eyes_score >= 40 ? 'Some activity' : 'Quiet area',
      score: sec.eyes_score || 0,
      covered: true,
      source: null,
      detail: sec.eyes_score >= 70
        ? 'Many homes and businesses around'
        : sec.eyes_score >= 40
          ? 'Some surrounding activity'
          : 'Few residences or businesses nearby',
    })
  }

  if (sec.bar_risk_score != null) {
    const br = sec.bar_risk_score
    list.push({
      icon: '🍺',
      name: 'Bar Pressure',
      value: br >= 60 ? 'Busy area' : br >= 30 ? 'Some bars' : 'Few bars',
      score: br || 0,
      covered: true,
      source: null,
      // Bar Risk uses an inverted ramp — pass an explicit colour so the
      // shared bar-fill template doesn't flip the meaning.
      color: barRiskColor(br || 0),
      detail: br >= 60
        ? 'Several licensed venues nearby — busier at night'
        : br >= 30
          ? 'A few bars or clubs in the area'
          : 'Quiet — few bars in this area',
    })
  }

  return list
})

function close() {
  emit('close')
}
</script>

<template>
  <Transition name="sdp-slide">
    <div
      v-if="section"
      class="sdp-panel"
      :class="{ collapsed }"
      role="dialog"
      aria-label="Route section details"
    >
      <div
        class="sdp-handle-area"
        role="button"
        tabindex="0"
        :aria-label="collapsed ? 'Expand section detail' : 'Collapse section detail'"
        :aria-expanded="!collapsed"
        @pointerdown="onHandlePointerDown"
        @pointerup="onHandlePointerUp"
        @pointercancel="dragStartY = null"
      >
        <div class="sdp-handle" aria-hidden="true"></div>
      </div>

      <div class="sdp-header-row">
        <div class="sdp-header">
          <span
            class="sdp-badge"
            :class="{ 'sdp-badge--predicted': isTimePredicted }"
          >
            <template v-if="isTimePredicted">
              📊 Predicted{{ predictedTimeLabel ? ` at ${predictedTimeLabel}` : '' }}
            </template>
            <template v-else>
              📍 Section Detail
            </template>
          </span>
          <h3 class="sdp-title">{{ section.section_description || 'Route Section' }}</h3>
        </div>
        <button class="sdp-close" aria-label="Close section detail" @click="close">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
            />
          </svg>
        </button>
      </div>

      <!-- Time-predicted: all 5 dims are forecast estimates for the picked
           time. Different note than the live AI-fallback case below. -->
      <p v-if="isTimePredicted" class="sdp-ai-note sdp-ai-note--predicted">
        All scores are predicted for {{ predictedTimeLabel || 'this time' }} based on historical patterns. Actual conditions may vary.
      </p>
      <!-- Live mode AI fallback: only the crowd dim went through LightGBM
           (no nearby pedestrian sensor); the other dims are real Melbourne
           infrastructure data via PostGIS. -->
      <p v-else-if="section.ai_predicted" class="sdp-ai-note">
        No pedestrian sensor is near this section, so the 👥 crowd score is our best estimate from time of day and the surrounding area. The other scores come straight from real Melbourne city data.
      </p>

      <!-- Overall section score -->
      <div class="sdp-score-row">
        <div class="sdp-score-badge" :class="badgeClass(section.shieldwalk_score)">
          {{ Math.round(section.shieldwalk_score || 0) }}
        </div>
        <div class="sdp-score-text">
          <span class="sdp-score-label">Section comfort score</span>
          <span class="sdp-score-range">0 – 100</span>
        </div>
      </div>

      <!-- AC 3.4.2 + 3.4.3: Each factor shown with label and value -->
      <div class="sdp-factors">
        <div v-for="(factor, idx) in factors" :key="idx" class="sdp-factor-row">
          <div class="sdp-factor-icon">{{ factor.icon }}</div>
          <div class="sdp-factor-content">
            <div class="sdp-factor-header">
              <span class="sdp-factor-name">{{ factor.name }}</span>
              <span
                v-if="factor.source === 'sensor'"
                class="sdp-factor-source sdp-factor-source--sensor"
                title="Live reading from a nearby pedestrian counter"
              >
                📡
              </span>
              <span
                v-else-if="factor.source === 'ai'"
                class="sdp-factor-ai-badge"
                title="Estimated — no pedestrian sensor in range here"
              >
                🤖 AI predicted
              </span>
              <span class="sdp-factor-value" :style="{ color: factor.color || scoreColor(factor.score) }">
                {{ factor.value }}
              </span>
            </div>
            <div class="sdp-factor-bar-track">
              <div
                class="sdp-factor-bar-fill"
                :style="{ width: `${factor.score}%`, background: factor.color || scoreColor(factor.score) }"
              ></div>
            </div>
            <span v-if="!factor.covered" class="sdp-factor-nodata">
              ⚠ No sensor data for this section
            </span>
            <span v-else class="sdp-factor-detail">{{ factor.detail }}</span>
          </div>
        </div>
      </div>

      <p class="sdp-tip">Tap another section or close to return to route overview.</p>
    </div>
  </Transition>
</template>

<style scoped>
.sdp-panel {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: var(--sw-app-surface);
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.12);
  padding: 0 16px calc(env(safe-area-inset-bottom, 8px) + 12px);
  max-height: 55vh;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  z-index: 250;
  transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
  will-change: transform;
}

/* Collapsed: slide so only the handle peeks above the bottom edge. */
.sdp-panel.collapsed {
  transform: translateY(calc(100% - 28px));
}

.sdp-handle-area {
  padding: 10px 0 4px;
  margin: 0 -16px 6px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}

.sdp-handle-area:active {
  cursor: grabbing;
}

.sdp-handle {
  width: 36px;
  height: 4px;
  background: #d1d5db;
  border-radius: 2px;
  margin: 0 auto;
}

.sdp-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 12px;
}

.sdp-header {
  flex: 1;
}

.sdp-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 8px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 600;
  background: #fef3c7;
  color: #92400e;
  margin-bottom: 6px;
}

/* Phase 8u — brand rose chip, matches the "📊 Predicted" badge in
   PredictionPanel and the "Why this score?" toggle in ScoreBreakdown.
   All forecast / AI / interactive elements share one accent so the
   panel reads as one cohesive surface instead of a colour mosaic. */
.sdp-badge--predicted {
  background: #fdf2f8;
  color: #c2185b;
  border: 1px solid #f9a8d4;
}

.sdp-factor-ai-badge {
  display: inline-flex;
  align-items: center;
  margin: 0 8px;
  padding: 2px 8px;
  border-radius: 8px;
  background: linear-gradient(135deg, #fdf2f8 0%, #fce7f3 100%);
  color: #c2185b;
  border: 1px solid #f9a8d4;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 10px;
  font-weight: 700;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: help;
  letter-spacing: 0.02em;
}

.sdp-ai-note {
  margin: 0 0 12px;
  padding: 8px 12px;
  background: #fdf2f8;
  border-left: 3px solid #c2185b;
  border-radius: 6px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  line-height: 1.4;
  color: #6b1f4a;
}

/* Phase 8u — same brand rose as the predicted badge above, so the chip
   + explanatory note read as one consistent forecast/interactive UI. */
.sdp-ai-note--predicted {
  background: #fdf2f8;
  border-left-color: #c2185b;
  color: #6b1f4a;
}

.sdp-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-app-ink);
  margin: 0;
}

.sdp-close {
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
  flex-shrink: 0;
}

/* Score */
.sdp-score-row {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 16px;
}

.sdp-score-badge {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: #fff;
  flex-shrink: 0;
}

.sdp-badge-high { background: #34a853; }
.sdp-badge-mod { background: #f9ab00; color: var(--sw-app-ink); }
.sdp-badge-low { background: #ea4335; }

.sdp-score-text {
  display: flex;
  flex-direction: column;
}

.sdp-score-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
}

.sdp-score-range {
  font-size: 11px;
  color: #94a3b8;
}

/* Factors (AC 3.4.2 + 3.4.3) */
.sdp-factors {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px;
  background: #f8fafc;
  border-radius: 14px;
  margin-bottom: 12px;
}

.sdp-factor-row {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.sdp-factor-icon {
  font-size: 20px;
  flex-shrink: 0;
  margin-top: 1px;
}

.sdp-factor-content {
  flex: 1;
  min-width: 0;
}

.sdp-factor-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 4px;
}

.sdp-factor-name {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
  flex: 1;
}

.sdp-factor-source {
  font-size: 12px;
  margin: 0 8px 0 6px;
  cursor: help;
  flex-shrink: 0;
}

.sdp-factor-source--ai {
  filter: hue-rotate(0deg);
}

.sdp-factor-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
}

.sdp-factor-bar-track {
  height: 6px;
  background: #e2e8f0;
  border-radius: 3px;
  overflow: hidden;
  margin-bottom: 3px;
}

.sdp-factor-bar-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.4s ease;
  min-width: 2px;
}

.sdp-factor-detail {
  display: block;
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.3;
}

.sdp-factor-nodata {
  display: block;
  font-size: 11px;
  color: #d97706;
  line-height: 1.3;
}

.sdp-tip {
  margin-top: 8px;
  font-size: 11px;
  color: #94a3b8;
  text-align: center;
}

/* Slide transition */
.sdp-slide-enter-active,
.sdp-slide-leave-active {
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease;
}
.sdp-slide-enter-from,
.sdp-slide-leave-to {
  transform: translateY(100%);
  opacity: 0;
}
</style>
