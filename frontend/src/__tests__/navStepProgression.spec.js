import { beforeEach, describe, expect, it } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useMapStore } from '@/stores/map'

const STEPS = [
  {
    instruction: 'Head northwest toward Bale Cct',
    maneuver: 'straight',
    distance_text: '450 m',
    distance_value: 450,
    end_lat: -37.810,
    end_lng: 144.960,
  },
  {
    instruction: 'Turn left onto <b>Swanston St</b>',
    maneuver: 'turn-left',
    distance_text: '200 m',
    distance_value: 200,
    end_lat: -37.813,
    end_lng: 144.963,
  },
  {
    instruction: 'Turn right onto Collins St',
    maneuver: 'turn-right',
    distance_text: '120 m',
    distance_value: 120,
    end_lat: -37.814,
    end_lng: 144.965,
  },
]

describe('AC 5.1.2 - step progression', () => {
  let store

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useMapStore()
    store.routes = [{ steps: STEPS }]
    store.selectedRouteIndex = 0
    store.isNavigating = true
    store.currentStepIndex = 0
  })

  it('currentStep reflects the step at the current index', () => {
    expect(store.currentStep.instruction).toBe(STEPS[0].instruction)
  })

  it('advanceStep moves currentStep to the next step', () => {
    store.advanceStep()
    expect(store.currentStepIndex).toBe(1)
    expect(store.currentStep.instruction).toBe(STEPS[1].instruction)
  })

  it('advancing through all steps updates currentStep at each index', () => {
    store.advanceStep()
    expect(store.currentStep.instruction).toBe(STEPS[1].instruction)
    store.advanceStep()
    expect(store.currentStep.instruction).toBe(STEPS[2].instruction)
  })

  it('cue does not go back to a previous step after advancing', () => {
    store.advanceStep()
    const indexAfterAdvance = store.currentStepIndex
    store.advanceStep()
    expect(store.currentStepIndex).toBeGreaterThan(indexAfterAdvance)
    expect(store.currentStepIndex).not.toBe(0)
  })

  it('advanceStep clamps at the final step so GPS jitter cannot skip past the end', () => {
    store.advanceStep()
    store.advanceStep()
    const indexAtEnd = store.currentStepIndex
    store.advanceStep()
    store.advanceStep()
    expect(store.currentStepIndex).toBe(indexAtEnd)
  })

  it('currentStep stays on the last step when already at the end', () => {
    store.currentStepIndex = STEPS.length - 1
    store.advanceStep()
    expect(store.currentStep.instruction).toBe(STEPS[STEPS.length - 1].instruction)
  })
})
