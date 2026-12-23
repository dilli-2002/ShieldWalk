<script setup>
/**
 * ScoreBreakdown — US 3.4 explainability component
 *
 * Renders a per-dimension breakdown of a comfort score so Mia can
 * understand WHY a route or area got the rating it did. Used in both
 * PredictionPanel (predicted point scores) and RouteSelector (current
 * route averages).
 *
 * Phase 5b: extended from 3 dimensions (activity / lighting / amenities)
 * to 5 dimensions matching the new backend scoring model:
 *
 *   1. Crowd          — predicted pedestrian activity
 *   2. Lighting       — streetlight density × lux
 *   3. Amenities      — toilets, fountains, services, furniture
 *   4. Eyes-on-street — residential + business density along the section
 *   5. Bar Risk       — capacity-weighted bar density (NEGATIVE — high = worse)
 *
 * Backwards compat: the old `activity` prop is still accepted and treated
 * as a synonym for `crowd`, so any caller that hasn't been migrated yet
 * still renders correctly.
 */
import { computed, ref } from 'vue'

const props = defineProps({
  // Preferred prop names (new 5-dim model)
  crowd:        { type: Number, default: null },
  lighting:     { type: Number, default: 0 },
  amenities:    { type: Number, default: 0 },
  eyes:         { type: Number, default: null },
  barRisk:      { type: Number, default: null },

  // Legacy prop name kept for backwards compatibility — if `crowd` is not
  // supplied but `activity` is, we use `activity` for the Crowd row.
  activity:     { type: Number, default: 0 },

  // Optional human-readable labels shown below each bar
  crowdLabel:     { type: String, default: '' },
  activityLabel:  { type: String, default: '' },  // legacy alias
  lightingLabel:  { type: String, default: '' },
  amenitiesLabel: { type: String, default: '' },
  eyesLabel:      { type: String, default: '' },
  barRiskLabel:   { type: String, default: '' },

  helpProximity:  { type: String, default: '' },
  startExpanded:  { type: Boolean, default: false },
})

const expanded = ref(props.startExpanded)

// Crowd resolves from `crowd` (new) or falls back to `activity` (legacy).
const crowdScore = computed(() =>
  props.crowd !== null && props.crowd !== undefined ? props.crowd : props.activity,
)
const crowdSubLabel = computed(() => props.crowdLabel || props.activityLabel)

// Eyes / Bar Risk are optional — only render if provided
const showEyes    = computed(() => props.eyes !== null && props.eyes !== undefined)
const showBarRisk = computed(() => props.barRisk !== null && props.barRisk !== undefined)

/**
 * Standard "higher is better" colour ramp.
 * Used for Crowd / Lighting / Amenities / Eyes-on-street.
 */
function barColor(score) {
  if (score >= 70) return '#34A853' // green
  if (score >= 40) return '#F9AB00' // amber
  return '#EA4335'                  // red
}

/**
 * Inverted ramp for Bar Risk: a HIGH score means MORE nearby bar pressure
 * (= worse comfort, especially at night), so the colour goes red as the
 * number rises. Mia can read the bar visually the same way as the others
 * (full bar = bad), keeping the breakdown scannable.
 */
function barRiskColor(score) {
  if (score >= 60) return '#EA4335'
  if (score >= 30) return '#F9AB00'
  return '#34A853'
}

function toggle() {
  expanded.value = !expanded.value
}
</script>

<template>
  <div class="sb-wrap">
    <button class="sb-header" @click="toggle">
      <span class="sb-header-label">Why this score?</span>
      <svg
        class="sb-chevron"
        :class="{ 'sb-chevron--open': expanded }"
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="currentColor"
      >
        <path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z" />
      </svg>
    </button>

    <Transition name="sb-expand">
      <div v-if="expanded" class="sb-body">
        <!-- Crowd (was "Activity" in iter-1) -->
        <div class="sb-row">
          <div class="sb-icon">👥</div>
          <div class="sb-content">
            <div class="sb-label-row">
              <span class="sb-name">Crowd</span>
              <span class="sb-value">{{ crowdScore }}/100</span>
            </div>
            <div class="sb-bar-track">
              <div
                class="sb-bar-fill"
                :style="{ width: `${crowdScore}%`, background: barColor(crowdScore) }"
              ></div>
            </div>
            <span v-if="crowdSubLabel" class="sb-sublabel">{{ crowdSubLabel }}</span>
          </div>
        </div>

        <!-- Lighting -->
        <div class="sb-row">
          <div class="sb-icon">💡</div>
          <div class="sb-content">
            <div class="sb-label-row">
              <span class="sb-name">Lighting</span>
              <span class="sb-value">{{ lighting }}/100</span>
            </div>
            <div class="sb-bar-track">
              <div
                class="sb-bar-fill"
                :style="{ width: `${lighting}%`, background: barColor(lighting) }"
              ></div>
            </div>
            <span v-if="lightingLabel" class="sb-sublabel">{{ lightingLabel }}</span>
          </div>
        </div>

        <!-- Amenities -->
        <div class="sb-row">
          <div class="sb-icon">🏪</div>
          <div class="sb-content">
            <div class="sb-label-row">
              <span class="sb-name">Amenities</span>
              <span class="sb-value">{{ amenities }}/100</span>
            </div>
            <div class="sb-bar-track">
              <div
                class="sb-bar-fill"
                :style="{ width: `${amenities}%`, background: barColor(amenities) }"
              ></div>
            </div>
            <span v-if="amenitiesLabel" class="sb-sublabel">{{ amenitiesLabel }}</span>
          </div>
        </div>

        <!-- Eyes-on-street (Phase 5b) -->
        <div v-if="showEyes" class="sb-row">
          <div class="sb-icon">👀</div>
          <div class="sb-content">
            <div class="sb-label-row">
              <span class="sb-name">Eyes on street</span>
              <span class="sb-value">{{ eyes }}/100</span>
            </div>
            <div class="sb-bar-track">
              <div
                class="sb-bar-fill"
                :style="{ width: `${eyes}%`, background: barColor(eyes) }"
              ></div>
            </div>
            <span class="sb-sublabel">
              {{ eyesLabel || 'Residences and businesses around this stretch' }}
            </span>
          </div>
        </div>

        <!-- Bar Risk (Phase 5b — inverted: high = red) -->
        <div v-if="showBarRisk" class="sb-row">
          <div class="sb-icon">🍺</div>
          <div class="sb-content">
            <div class="sb-label-row">
              <span class="sb-name">Bar pressure</span>
              <span class="sb-value">{{ barRisk }}/100</span>
            </div>
            <div class="sb-bar-track">
              <div
                class="sb-bar-fill"
                :style="{ width: `${barRisk}%`, background: barRiskColor(barRisk) }"
              ></div>
            </div>
            <span class="sb-sublabel">
              {{ barRiskLabel || 'Nearby licensed venues — higher value at night reduces the score' }}
            </span>
          </div>
        </div>

        <!-- AC 3.4.2: Nearby Help -->
        <div v-if="helpProximity" class="sb-row">
          <div class="sb-icon">🏥</div>
          <div class="sb-content">
            <div class="sb-label-row">
              <span class="sb-name">Nearby Help</span>
              <span class="sb-value sb-help-value">{{ helpProximity }}</span>
            </div>
            <span class="sb-sublabel">Nearest help location</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.sb-wrap {
  border-radius: 10px;
  background: var(--sw-app-surface-2);
  overflow: hidden;
  margin-top: 8px;
  border: 1px solid var(--sw-app-border);
}

/* Brand-rose label + chevron makes the row read as a tappable toggle.
   Hover/active wash uses brand-soft so it lands on top of the surface
   tone in both day and night themes. */
.sb-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 11px 14px;
  border: none;
  background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.15s;
}

.sb-header:hover,
.sb-header:active {
  background: var(--sw-brand-soft);
}

.sb-header-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  color: var(--sw-brand-strong);
  letter-spacing: 0.01em;
}

.sb-chevron {
  color: var(--sw-brand-strong);
  transition: transform 0.2s ease;
}

.sb-chevron--open {
  transform: rotate(180deg);
}

.sb-body {
  /* Top padding gives the first dimension row breathing room from the
     "Why this score?" header divider above. */
  padding: 14px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
}

.sb-row {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.sb-icon {
  font-size: 18px;
  flex-shrink: 0;
  margin-top: 1px;
}

.sb-content {
  flex: 1;
  min-width: 0;
}

.sb-label-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 4px;
}

.sb-name {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: var(--sw-app-ink);
}

.sb-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 700;
  color: var(--sw-app-ink-sub);
}

.sb-help-value {
  color: var(--sw-brand);
  font-weight: 600;
}

.sb-bar-track {
  height: 6px;
  background: var(--sw-app-border);
  border-radius: 3px;
  overflow: hidden;
}

.sb-bar-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.4s ease;
  min-width: 2px;
}

.sb-sublabel {
  display: block;
  margin-top: 3px;
  font-size: 11px;
  color: var(--sw-app-ink-faint);
  line-height: 1.3;
}

/* Expand transition. max-height bumped to 600px because we now have up
   to 6 rows (5 dims + Nearby Help) instead of the previous 4. */
.sb-expand-enter-active,
.sb-expand-leave-active {
  transition:
    opacity 0.2s ease,
    max-height 0.25s ease;
  max-height: 600px;
  overflow: hidden;
}
.sb-expand-enter-from,
.sb-expand-leave-to {
  opacity: 0;
  max-height: 0;
}
</style>
