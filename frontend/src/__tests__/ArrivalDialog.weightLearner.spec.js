import { beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ArrivalDialog from '@/components/map/ArrivalDialog.vue'
import { EMA_ALPHA, PER_STEP_CAP } from '@/composables/useWeightLearner'
import { useMapStore } from '@/stores/map'
import { usePreferencesStore } from '@/stores/preferences'
import { useReflectionStore } from '@/stores/reflection'

let pinia

describe('ArrivalDialog reflection flow — AC 6.2.1', () => {
  beforeEach(() => {
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
  })

  it('submitting a reflection gently updates preference weights', async () => {
    const mapStore = useMapStore()
    const prefs = usePreferencesStore()
    const reflections = useReflectionStore()
    const initialCrowd = prefs.weights.crowd

    mapStore.routes = [{ id: 'r1', shieldwalk_score: 80, sections: [] }]
    mapStore.startNavigation()

    const wrapper = mount(ArrivalDialog, {
      global: {
        plugins: [pinia],
      },
    })

    mapStore.setArrived()
    await flushPromises()

    expect(wrapper.text()).toContain("You've arrived!")

    await wrapper.get('.arrival-btn').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('How did that walk feel?')

    await wrapper.get('button[aria-label="5 stars"]').trigger('click')
    const tooQuiet = wrapper
      .findAll('.tag-chip')
      .find((button) => button.text() === 'Too quiet')
    await tooQuiet.trigger('click')
    await wrapper.get('.reflection-submit').trigger('click')
    await flushPromises()

    expect(reflections.reflections).toHaveLength(1)
    expect(reflections.reflections[0].factor_tag).toBe('too_quiet')
    expect(prefs.weights.crowd).toBe(initialCrowd + EMA_ALPHA * PER_STEP_CAP)
    expect(prefs.autoAdjustOffset.crowd).toBe(EMA_ALPHA * PER_STEP_CAP)
  })
})
