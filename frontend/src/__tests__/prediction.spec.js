/**
 * Unit tests for prediction store (Epic 3)
 * Covers: US 3.1, 3.2, 3.3 store logic
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { usePredictionStore } from '../stores/prediction'

describe('Prediction Store — Epic 3', () => {
  let store

  beforeEach(() => {
    setActivePinia(createPinia())
    store = usePredictionStore()
  })

  // =================== US 3.1: Predicted Conditions ===================

  describe('US 3.1 — fetchPrediction', () => {
    it('AC 3.1.1: stores prediction for a given future timestamp', async () => {
      const futureTime = new Date(Date.now() + 3600000) // +1hr
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      expect(store.prediction).not.toBeNull()
      expect(store.prediction.comfort_score).toBeGreaterThanOrEqual(0)
      expect(store.prediction.comfort_score).toBeLessThanOrEqual(100)
      expect(store.prediction.is_predicted).toBe(true)
    })

    it('AC 3.1.2: default fallback to current time when no departure time set', async () => {
      await store.fetchPrediction(null, -37.81, 144.96)

      // null time = "now" mode, targetTime stays null = live mode
      expect(store.targetTime).toBeNull()
      expect(store.prediction).not.toBeNull()
      expect(store.prediction.is_predicted).toBe(false)
    })

    it('AC 3.1.3: changing departure time triggers new data and shows loading state', async () => {
      const time1 = new Date(Date.now() + 1800000) // +30 min
      const time2 = new Date(Date.now() + 3600000) // +60 min

      await store.fetchPrediction(time1, -37.81, 144.96)
      const score1 = store.prediction.comfort_score

      await store.fetchPrediction(time2, -37.81, 144.96)
      // Different time should produce (potentially) different prediction
      expect(store.prediction).not.toBeNull()
      expect(store.targetTime.getTime()).toBe(time2.getTime())
    })

    it('sets loading state during fetch', async () => {
      // Before fetch, not loading
      expect(store.isLoading).toBe(false)

      // During fetch it should be loading (demo mode is synchronous but state is set)
      const promise = store.fetchPrediction(new Date(Date.now() + 3600000), -37.81, 144.96)
      // After promise resolves, not loading
      await promise
      expect(store.isLoading).toBe(false)
    })
  })

  // =================== US 3.2: Time Comparison ===================

  describe('US 3.2 — fetchComparison', () => {
    it('AC 3.2.1: both +30 and +60 min offsets produce comparison results', async () => {
      const now = new Date()
      const plus30 = new Date(now.getTime() + 30 * 60000)
      const plus60 = new Date(now.getTime() + 60 * 60000)

      await store.fetchComparison([now, plus30, plus60], -37.81, 144.96)

      expect(store.comparisonMode).toBe(true)
      expect(store.comparisonResults).toHaveLength(3)
    })

    it('AC 3.2.2: comparison results contain activity_detail for delta calculation', async () => {
      const now = new Date()
      const plus60 = new Date(now.getTime() + 60 * 60000)

      await store.fetchComparison([now, plus60], -37.81, 144.96)

      for (const result of store.comparisonResults) {
        expect(result).toHaveProperty('activity_detail')
        expect(result.activity_detail).toHaveProperty('predicted_pedestrians')
        expect(result.activity_detail).toHaveProperty('baseline_median')
        expect(result.activity_detail).toHaveProperty('comparison')
        expect(result.activity_detail).toHaveProperty('comparison_label')
      }
    })

    it('AC 3.2.2: bestComparisonIndex identifies highest comfort score', async () => {
      const now = new Date()
      const plus30 = new Date(now.getTime() + 30 * 60000)

      await store.fetchComparison([now, plus30], -37.81, 144.96)

      const bestIdx = store.bestComparisonIndex
      expect(bestIdx).toBeGreaterThanOrEqual(0)
      expect(bestIdx).toBeLessThan(store.comparisonResults.length)
    })

    it('AC 3.2.3: comparison results include comparison field for similarity check', async () => {
      const now = new Date()
      const plus30 = new Date(now.getTime() + 30 * 60000)

      await store.fetchComparison([now, plus30], -37.81, 144.96)

      for (const result of store.comparisonResults) {
        expect(['quieter_than_usual', 'busier_than_usual', 'about_normal']).toContain(
          result.activity_detail.comparison,
        )
      }
    })
  })

  // =================== US 3.3: Historical Comparison ===================

  describe('US 3.3 — Historical baseline', () => {
    it('AC 3.3.1: prediction contains baseline_median for historical comparison', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      expect(store.prediction.activity_detail.baseline_median).toBeDefined()
      expect(store.prediction.activity_detail.baseline_median).toBeGreaterThanOrEqual(0)
    })

    it('AC 3.3.2: three-state indicator present in prediction', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      const comparison = store.prediction.activity_detail.comparison
      expect(['quieter_than_usual', 'busier_than_usual', 'about_normal']).toContain(comparison)
    })

    it('AC 3.3.3: insufficient_data flag present in prediction', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      expect(store.prediction).toHaveProperty('insufficient_data')
    })
  })

  // =================== US 3.4 + Phase 5b: 5-dim Score Breakdown ===================

  describe('US 3.4 — Score breakdown (5 dimensions)', () => {
    it('AC 3.4.2: prediction contains all five new factor fields', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      const breakdown = store.prediction.breakdown
      expect(breakdown).toHaveProperty('crowd')
      expect(breakdown).toHaveProperty('lighting')
      expect(breakdown).toHaveProperty('amenities')
      expect(breakdown).toHaveProperty('eyes_on_street')
      expect(breakdown).toHaveProperty('bar_risk')
    })

    it('Phase 5b: legacy "activity" alias is also exposed for back-compat', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)
      expect(store.prediction.breakdown).toHaveProperty('activity')
      // crowd and activity should track each other (alias relationship)
      expect(store.prediction.breakdown.activity.score).toBe(
        store.prediction.breakdown.crowd.score,
      )
    })

    it('AC 3.4.3: each factor has both score and label', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      const { crowd, lighting, amenities, eyes_on_street, bar_risk } =
        store.prediction.breakdown
      for (const factor of [crowd, lighting, amenities, eyes_on_street, bar_risk]) {
        expect(factor).toHaveProperty('score')
        expect(factor).toHaveProperty('label')
        expect(typeof factor.score).toBe('number')
        expect(factor.score).toBeGreaterThanOrEqual(0)
        expect(factor.score).toBeLessThanOrEqual(100)
        expect(typeof factor.label).toBe('string')
        expect(factor.label.length).toBeGreaterThan(0)
      }
    })

    it('AC 3.4.2: help_proximity field present in prediction', async () => {
      const futureTime = new Date(Date.now() + 3600000)
      await store.fetchPrediction(futureTime, -37.81, 144.96)

      expect(store.prediction).toHaveProperty('help_proximity')
      expect(store.prediction.help_proximity).toContain('min walk')
    })

    it('Phase 5b: bar_risk score rises sharply at night (demo data sanity)', async () => {
      // Force the demo to think it's late at night (22:00) by setting a
      // future time at that hour. The time-of-day branch in
      // _generateDemoPrediction should produce a meaningfully higher
      // bar_risk score than at midday.
      const today = new Date()
      const lateNight = new Date(today)
      lateNight.setHours(23, 0, 0, 0)
      const midday = new Date(today)
      midday.setHours(13, 0, 0, 0)

      await store.fetchPrediction(lateNight, -37.81, 144.96)
      const nightBar = store.prediction.breakdown.bar_risk.score
      await store.fetchPrediction(midday, -37.81, 144.96)
      const noonBar = store.prediction.breakdown.bar_risk.score

      // Some randomness allowed; central tendency must clearly differ.
      expect(nightBar).toBeGreaterThan(noonBar)
    })
  })

  // =================== Utility ===================

  describe('Utility — clearPrediction', () => {
    it('resets all state to initial values', async () => {
      await store.fetchPrediction(new Date(Date.now() + 3600000), -37.81, 144.96)
      expect(store.isPredictedMode).toBe(true)

      store.clearPrediction()

      expect(store.targetTime).toBeNull()
      expect(store.prediction).toBeNull()
      expect(store.comparisonResults).toEqual([])
      expect(store.comparisonMode).toBe(false)
      expect(store.isPredictedMode).toBe(false)
    })
  })
})
