import { usePreferencesStore } from '@/stores/preferences'
import { useReflectionStore } from '@/stores/reflection'

// Per-step and cumulative caps. Spec is 0.05/0.20 in fraction-units (0-1);
// our sliders are 0-100, so multiply by 100 → 5 per step, ±20 cumulative.
export const PER_STEP_CAP = 5
export const CUMULATIVE_CAP = 20
export const MANUAL_FREEZE_MS = 24 * 60 * 60 * 1000
export const EMA_ALPHA = 0.4

// Tag → dimension delta map. Positive = nudge weight up, negative = down.
// Values are the *target* per-step delta in slider units (before EMA and
// before the per-step cap is applied).
export const TAG_DELTAS = Object.freeze({
  too_quiet: { crowd: +PER_STEP_CAP },
  too_crowded: { crowd: -PER_STEP_CAP },
  lighting_too_dark: { lighting: +PER_STEP_CAP },
  felt_followed: {
    lighting: +PER_STEP_CAP,
    crowd: +PER_STEP_CAP,
    amenities: +PER_STEP_CAP,
  },
  unsafe_crossing: {
    lighting: +PER_STEP_CAP,
    crowd: +PER_STEP_CAP,
    amenities: +PER_STEP_CAP,
  },
  all_good: {},
})

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function finiteOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

// Pure function so unit tests can drive it without Pinia setup.
// Returns the new value to write to the slider, and the delta applied
// to the cumulative offset.
export function computeNextWeight({
  currentValue,
  manualValue,
  currentOffset,
  targetDelta,
  alpha = EMA_ALPHA,
}) {
  const current = finiteOr(currentValue, 0)
  const manual = finiteOr(manualValue, current)
  const offset = finiteOr(currentOffset, current - manual)
  const boundedOffset = clamp(offset, -CUMULATIVE_CAP, CUMULATIVE_CAP)

  // EMA-style smoothing: each reflection contributes only alpha of the
  // target nudge, so repeated reflections move the preference gradually.
  const smoothed = alpha * targetDelta
  const stepClamped = clamp(smoothed, -PER_STEP_CAP, PER_STEP_CAP)

  // Cumulative cap from manual baseline.
  const nextOffset = clamp(
    boundedOffset + stepClamped,
    -CUMULATIVE_CAP,
    CUMULATIVE_CAP,
  )
  const appliedDelta = nextOffset - boundedOffset
  const nextValue = clamp(manual + nextOffset, 0, 100)
  return { nextValue, appliedDelta, nextOffset }
}

export function useWeightLearner() {
  const prefs = usePreferencesStore()
  const reflections = useReflectionStore()

  function applyReflection(reflection) {
    if (!reflection || !reflection.factor_tag) return
    const tagMap = TAG_DELTAS[reflection.factor_tag]
    if (!tagMap || Object.keys(tagMap).length === 0) return
    const detail = {
      sourceTag: reflection.factor_tag,
      adjustedAt: reflection.completed_at || new Date().toISOString(),
    }

    for (const [dim, targetDelta] of Object.entries(tagMap)) {
      // 24h manual-override freeze: a freshly-touched slider is off-limits.
      if (prefs.isManualFresh(dim, MANUAL_FREEZE_MS)) continue

      const { nextValue, appliedDelta } = computeNextWeight({
        currentValue: prefs.weights[dim],
        manualValue: prefs.lastManualValues[dim] ?? prefs.weights[dim],
        currentOffset: prefs.autoAdjustOffset[dim] || 0,
        targetDelta,
      })
      if (appliedDelta === 0) continue
      prefs.setWeightAuto(dim, nextValue, appliedDelta, detail)
    }
  }

  function applyLatestReflection() {
    const list = reflections.recentReflections
    if (!list.length) return
    applyReflection(list[list.length - 1])
  }

  return {
    applyReflection,
    applyLatestReflection,
  }
}
