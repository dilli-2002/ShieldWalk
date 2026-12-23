import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { usePreferencesStore } from '@/stores/preferences'

// Covers the 24h manual-override freeze portion of Tasks 6.1.1.9 and 6.1.2.1
// 6.1.1.9 The freeze itself is a property of the preferences store (isManualFresh + lastManualSet stamping), so we drive it via the store API directly rather than the learner.

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('preferences store — isManualFresh / 24h freeze window', () => {
  it('returns false when a dimension has never been manually set', () => {
    const prefs = usePreferencesStore()
    expect(prefs.isManualFresh('crowd')).toBe(false)
  })

  it('returns true immediately after a manual setWeight', () => {
    const prefs = usePreferencesStore()
    prefs.setWeight('crowd', 70)
    expect(prefs.isManualFresh('crowd')).toBe(true)
  })

  it('returns true at 23h 59m 59s, false at 24h 00m exactly', () => {
    const baseTime = 1_700_000_000_000
    vi.useFakeTimers()
    vi.setSystemTime(baseTime)

    const prefs = usePreferencesStore()
    prefs.setWeight('crowd', 70)

    vi.setSystemTime(baseTime + 24 * 60 * 60 * 1000 - 1)
    expect(prefs.isManualFresh('crowd')).toBe(true)

    // Strict `<` on the boundary — exactly 24h means freeze has lifted.
    vi.setSystemTime(baseTime + 24 * 60 * 60 * 1000)
    expect(prefs.isManualFresh('crowd')).toBe(false)
  })

  it('only freezes the touched dimension, not siblings', () => {
    const prefs = usePreferencesStore()
    prefs.setWeight('crowd', 70)
    expect(prefs.isManualFresh('crowd')).toBe(true)
    expect(prefs.isManualFresh('lighting')).toBe(false)
    expect(prefs.isManualFresh('amenities')).toBe(false)
    expect(prefs.isManualFresh('distance')).toBe(false)
  })
})

describe('preferences store — manual edit side-effects', () => {
  it('zeroes the auto-adjust offset on manual edit', () => {
    const prefs = usePreferencesStore()
    // Simulate a prior auto-adjustment.
    prefs.setWeightAuto('crowd', 78, 3, { sourceTag: 'too_quiet' })
    expect(prefs.autoAdjustOffset.crowd).toBe(3)
    expect(prefs.autoAdjustDetails.crowd.sourceTag).toBe('too_quiet')

    // Manual touch resets the baseline.
    prefs.setWeight('crowd', 60)
    expect(prefs.autoAdjustOffset.crowd).toBe(0)
    expect(prefs.autoAdjustDetails.crowd).toBeUndefined()
    expect(prefs.lastManualValues.crowd).toBe(60)
  })

  it('resetDimensionToManual restores the last manual value and clears the offset', () => {
    const prefs = usePreferencesStore()
    prefs.setWeight('crowd', 60) // manual baseline
    prefs.setWeightAuto('crowd', 65, 5, { sourceTag: 'too_quiet' }) // simulated auto-nudge

    prefs.resetDimensionToManual('crowd')
    expect(prefs.weights.crowd).toBe(60)
    expect(prefs.autoAdjustOffset.crowd).toBe(0)
    expect(prefs.autoAdjustDetails.crowd).toBeUndefined()
  })

  it('resetAllAutoAdjustments restores every auto-adjusted value to the last manual settings', () => {
    const prefs = usePreferencesStore()
    prefs.setWeight('crowd', 60)
    prefs.setWeight('lighting', 80)
    prefs.setWeightAuto('crowd', 65, 5, { sourceTag: 'too_quiet' })
    prefs.setWeightAuto('lighting', 82, 2, { sourceTag: 'lighting_too_dark' })

    expect(prefs.hasAutoAdjustments).toBe(true)

    prefs.resetAllAutoAdjustments()

    expect(prefs.weights.crowd).toBe(60)
    expect(prefs.weights.lighting).toBe(80)
    expect(prefs.autoAdjustOffset.crowd).toBe(0)
    expect(prefs.autoAdjustOffset.lighting).toBe(0)
    expect(prefs.autoAdjustDetails).toEqual({})
    expect(prefs.hasAutoAdjustments).toBe(false)
  })

  it('summarizes auto-adjustments with previous value, current value, delta, and source tag', () => {
    const prefs = usePreferencesStore()
    prefs.setWeightAuto('crowd', 77, 2, {
      sourceTag: 'too_quiet',
      adjustedAt: '2026-05-17T01:00:00.000Z',
    })

    expect(prefs.autoAdjustmentSummary('crowd')).toEqual({
      key: 'crowd',
      current: 77,
      manual: 75,
      delta: 2,
      sourceTag: 'too_quiet',
      adjustedAt: '2026-05-17T01:00:00.000Z',
    })
    expect(prefs.autoAdjustmentSummary('lighting')).toBeNull()
  })

  it('clears auto-adjustment details when defaults are restored', () => {
    const prefs = usePreferencesStore()
    prefs.setWeightAuto('crowd', 77, 2, { sourceTag: 'too_quiet' })

    prefs.resetToDefaults()

    expect(prefs.autoAdjustOffset.crowd).toBe(0)
    expect(prefs.autoAdjustDetails).toEqual({})
  })
})
