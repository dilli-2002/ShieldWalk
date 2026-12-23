import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PreferencesSheet from '@/components/map/PreferencesSheet.vue'
import { usePreferencesStore } from '@/stores/preferences'

let pinia

describe('PreferencesSheet — AC 6.2.2 auto-adjustment explanation', () => {
  beforeEach(() => {
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
  })

  it('shows what changed and why for an auto-adjusted preference', () => {
    const prefs = usePreferencesStore()
    prefs.setWeightAuto('crowd', 77, 2, { sourceTag: 'too_quiet' })

    const wrapper = mount(PreferencesSheet, {
      props: { open: true },
      global: { plugins: [pinia] },
    })

    expect(wrapper.text()).toContain('auto-adjusted')
    expect(wrapper.text()).toContain('+2 from your setting of 75')
    expect(wrapper.text()).toContain('because your last walk felt too quiet')
  })

  it('does not show an auto-adjustment explanation when nothing changed', () => {
    const wrapper = mount(PreferencesSheet, {
      props: { open: true },
      global: { plugins: [pinia] },
    })

    expect(wrapper.find('.pref-auto-note').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('auto-adjusted')
  })

  it('lets Mia reset all learned changes without resetting defaults', async () => {
    const prefs = usePreferencesStore()
    prefs.setWeight('crowd', 60)
    prefs.setWeightAuto('crowd', 65, 5, { sourceTag: 'too_quiet' })
    prefs.setWeightAuto('lighting', 87, 2, { sourceTag: 'lighting_too_dark' })

    const wrapper = mount(PreferencesSheet, {
      props: { open: true },
      global: { plugins: [pinia] },
    })

    await wrapper.get('.reset-learned-btn').trigger('click')

    expect(prefs.weights.crowd).toBe(60)
    expect(prefs.weights.lighting).toBe(85)
    expect(prefs.hasAutoAdjustments).toBe(false)
    expect(wrapper.text()).not.toContain('auto-adjusted')
  })

  it('manual slider input clears that dimension’s learned state', async () => {
    const prefs = usePreferencesStore()
    prefs.setWeightAuto('crowd', 77, 2, { sourceTag: 'too_quiet' })

    const wrapper = mount(PreferencesSheet, {
      props: { open: true },
      global: { plugins: [pinia] },
    })

    const crowdSlider = wrapper.find('input[aria-label="Crowd importance"]')
    await crowdSlider.setValue(62)

    expect(prefs.weights.crowd).toBe(62)
    expect(prefs.autoAdjustOffset.crowd).toBe(0)
    expect(prefs.autoAdjustDetails.crowd).toBeUndefined()
    expect(prefs.hasAutoAdjustments).toBe(false)
  })
})
