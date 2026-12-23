import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import {
  computeNextWeight,
  TAG_DELTAS,
  PER_STEP_CAP,
  CUMULATIVE_CAP,
  EMA_ALPHA,
  MANUAL_FREEZE_MS,
  useWeightLearner,
} from '@/composables/useWeightLearner'
import { usePreferencesStore } from '@/stores/preferences'

// Task 6.1.1.9 and 6.1.2.1 computeNextWeight has no Pinia or DOM dependency so we drive it with synthetic state directly.

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('computeNextWeight — per-step cap (≤ 0.05 / 5 units)', () => {
  it('single reflection moves a weight by ≤ PER_STEP_CAP', () => {
    const { appliedDelta } = computeNextWeight({
      currentValue: 50,
      manualValue: 50,
      currentOffset: 0,
      targetDelta: PER_STEP_CAP,
    })
    expect(Math.abs(appliedDelta)).toBeLessThanOrEqual(PER_STEP_CAP)
    // With EMA_ALPHA=0.4 and targetDelta=5, exact expected value is 2.
    expect(appliedDelta).toBeCloseTo(EMA_ALPHA * PER_STEP_CAP, 5)
  })

  it('clamps a target delta larger than the cap', () => {
    const { appliedDelta } = computeNextWeight({
      currentValue: 50,
      manualValue: 50,
      currentOffset: 0,
      targetDelta: 999,
    })
    expect(appliedDelta).toBeLessThanOrEqual(PER_STEP_CAP)
  })
})

describe('computeNextWeight — cumulative cap (±0.20 / 20 units)', () => {
  it('10 sequential +PER_STEP_CAP reflections saturate at +CUMULATIVE_CAP', () => {
    let value = 50
    let offset = 0
    for (let i = 0; i < 10; i++) {
      const r = computeNextWeight({
        currentValue: value,
        manualValue: 50,
        currentOffset: offset,
        targetDelta: PER_STEP_CAP,
      })
      value = r.nextValue
      offset = r.nextOffset
    }
    expect(offset).toBe(CUMULATIVE_CAP)
    expect(value).toBe(50 + CUMULATIVE_CAP)
  })

  it('the 11th identical reflection adds nothing (already saturated)', () => {
    const r = computeNextWeight({
      currentValue: 50 + CUMULATIVE_CAP,
      manualValue: 50,
      currentOffset: CUMULATIVE_CAP,
      targetDelta: PER_STEP_CAP,
    })
    expect(r.appliedDelta).toBe(0)
    expect(r.nextValue).toBe(50 + CUMULATIVE_CAP)
  })

  it('saturates symmetrically in the negative direction', () => {
    let value = 50
    let offset = 0
    for (let i = 0; i < 10; i++) {
      const r = computeNextWeight({
        currentValue: value,
        manualValue: 50,
        currentOffset: offset,
        targetDelta: -PER_STEP_CAP,
      })
      value = r.nextValue
      offset = r.nextOffset
    }
    expect(offset).toBe(-CUMULATIVE_CAP)
    expect(value).toBe(50 - CUMULATIVE_CAP)
  })
})

describe('TAG_DELTAS — tag → dimension mapping', () => {
  it('all_good is a no-op (empty delta map)', () => {
    expect(TAG_DELTAS.all_good).toEqual({})
  })

  it('too_quiet pushes crowd up only', () => {
    expect(TAG_DELTAS.too_quiet).toEqual({ crowd: +PER_STEP_CAP })
  })

  it('too_crowded pushes crowd down only', () => {
    expect(TAG_DELTAS.too_crowded).toEqual({ crowd: -PER_STEP_CAP })
  })

  it('lighting_too_dark pushes lighting up only', () => {
    expect(TAG_DELTAS.lighting_too_dark).toEqual({ lighting: +PER_STEP_CAP })
  })

  it('felt_followed widens the safety bias (lighting + crowd + amenities)', () => {
    expect(TAG_DELTAS.felt_followed).toEqual({
      lighting: +PER_STEP_CAP,
      crowd: +PER_STEP_CAP,
      amenities: +PER_STEP_CAP,
    })
    expect(TAG_DELTAS.felt_followed.distance).toBeUndefined()
  })

  it('unsafe_crossing mirrors felt_followed', () => {
    expect(TAG_DELTAS.unsafe_crossing).toEqual(TAG_DELTAS.felt_followed)
  })

  it('no tag ever touches distance', () => {
    for (const [, map] of Object.entries(TAG_DELTAS)) {
      expect(map.distance).toBeUndefined()
    }
  })
})

describe('EMA smoothing across 5 reflections', () => {
  it('5 sequential +cap reflections land at offset = 5 × α × cap = 10', () => {
    let value = 50
    let offset = 0
    for (let i = 0; i < 5; i++) {
      const r = computeNextWeight({
        currentValue: value,
        manualValue: 50,
        currentOffset: offset,
        targetDelta: PER_STEP_CAP,
      })
      value = r.nextValue
      offset = r.nextOffset
    }
    expect(offset).toBeCloseTo(5 * EMA_ALPHA * PER_STEP_CAP, 5)
  })
})

describe('computeNextWeight — slider bounds', () => {
  it('does not exceed 100 even when offset would push past it', () => {
    const { nextValue } = computeNextWeight({
      currentValue: 99,
      manualValue: 99,
      currentOffset: 0,
      targetDelta: PER_STEP_CAP,
    })
    expect(nextValue).toBeLessThanOrEqual(100)
  })

  it('does not drop below 0', () => {
    const { nextValue } = computeNextWeight({
      currentValue: 1,
      manualValue: 1,
      currentOffset: 0,
      targetDelta: -PER_STEP_CAP,
    })
    expect(nextValue).toBeGreaterThanOrEqual(0)
  })
})

describe('useWeightLearner — AC 6.2.1 reflection-driven nudges', () => {
  it('too_quiet gently increases crowd only', () => {
    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    const before = { ...prefs.weights }

    learner.applyReflection({
      factor_tag: 'too_quiet',
      completed_at: '2026-05-17T01:00:00.000Z',
    })

    expect(prefs.weights.crowd).toBe(before.crowd + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.autoAdjustOffset.crowd).toBe(EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.autoAdjustDetails.crowd).toEqual({
      sourceTag: 'too_quiet',
      adjustedAt: '2026-05-17T01:00:00.000Z',
    })
    expect(prefs.weights.lighting).toBe(before.lighting)
    expect(prefs.weights.distance).toBe(before.distance)
    expect(prefs.weights.amenities).toBe(before.amenities)
  })

  it('too_crowded gently decreases crowd only', () => {
    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    const before = { ...prefs.weights }

    learner.applyReflection({ factor_tag: 'too_crowded' })

    expect(prefs.weights.crowd).toBe(before.crowd - EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.autoAdjustOffset.crowd).toBe(-EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.weights.lighting).toBe(before.lighting)
    expect(prefs.weights.distance).toBe(before.distance)
    expect(prefs.weights.amenities).toBe(before.amenities)
  })

  it('lighting_too_dark gently increases lighting only', () => {
    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    const before = { ...prefs.weights }

    learner.applyReflection({ factor_tag: 'lighting_too_dark' })

    expect(prefs.weights.lighting).toBe(before.lighting + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.autoAdjustOffset.lighting).toBe(EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.weights.crowd).toBe(before.crowd)
    expect(prefs.weights.distance).toBe(before.distance)
    expect(prefs.weights.amenities).toBe(before.amenities)
  })

  it('felt_followed increases lighting, crowd, and amenities, but not distance', () => {
    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    const before = { ...prefs.weights }

    learner.applyReflection({ factor_tag: 'felt_followed' })

    expect(prefs.weights.lighting).toBe(before.lighting + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.weights.crowd).toBe(before.crowd + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.weights.amenities).toBe(before.amenities + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.weights.distance).toBe(before.distance)
  })

  it('all_good and unknown tags do not change weights', () => {
    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    const before = { ...prefs.weights }

    learner.applyReflection({ factor_tag: 'all_good' })
    learner.applyReflection({ factor_tag: 'mystery_tag' })

    expect(prefs.weights).toEqual(before)
    expect(prefs.autoAdjustOffset).toEqual({
      lighting: 0,
      crowd: 0,
      distance: 0,
      amenities: 0,
    })
  })

  it('does not override a manually changed dimension inside the freeze window', () => {
    const baseTime = 1_700_000_000_000
    vi.useFakeTimers()
    vi.setSystemTime(baseTime)

    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    prefs.setWeight('crowd', 60)

    learner.applyReflection({ factor_tag: 'too_quiet' })

    expect(prefs.weights.crowd).toBe(60)
    expect(prefs.autoAdjustOffset.crowd).toBe(0)

    vi.setSystemTime(baseTime + MANUAL_FREEZE_MS)
    learner.applyReflection({ factor_tag: 'too_quiet' })

    expect(prefs.weights.crowd).toBe(60 + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.autoAdjustOffset.crowd).toBe(EMA_ALPHA * PER_STEP_CAP)
  })

  it('caps cumulative auto-adjustment at ±20 from the manual baseline', () => {
    const prefs = usePreferencesStore()
    const learner = useWeightLearner()
    prefs.setWeightAuto('crowd', prefs.weights.crowd + CUMULATIVE_CAP, CUMULATIVE_CAP)

    learner.applyReflection({ factor_tag: 'too_quiet' })

    expect(prefs.autoAdjustOffset.crowd).toBe(CUMULATIVE_CAP)
    expect(prefs.weights.crowd).toBe(prefs.lastManualValues.crowd + CUMULATIVE_CAP)
  })
})
