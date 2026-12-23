import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import NavigationPanel from '@/components/map/NavigationPanel.vue'
import { truncateInstruction } from '@/utils/navigation'
import { useMapStore } from '@/stores/map'

const STEP_TURN_LEFT = {
  instruction: 'Turn left onto <b>Swanston St</b>',
  maneuver: 'turn-left',
  distance_text: '200 m',
  distance_value: 200,
  end_lat: -37.813,
  end_lng: 144.963,
}

const STEP_STRAIGHT = {
  instruction: 'Head northwest toward <b>Bale Cct</b>',
  maneuver: 'straight',
  distance_text: '450 m',
  distance_value: 450,
  end_lat: -37.810,
  end_lng: 144.960,
}

describe('NavigationPanel: AC 5.1.1', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('is not rendered when not navigating', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = false
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.nav-panel').exists()).toBe(false)
  })

  it('renders when isNavigating is true', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.nav-panel').exists()).toBe(true)
  })

  it('shows the current step instruction with HTML stripped', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    mapStore.routes = [{ steps: [STEP_TURN_LEFT] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.turn-instruction').text()).toBe('Turn left onto Swanston St')
  })

  it('shows the correct maneuver icon for turn-left', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    mapStore.routes = [{ steps: [STEP_TURN_LEFT] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.turn-icon').text()).toBe('←')
  })

  it('shows a straight arrow when there is no current step', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    mapStore.routes = [{ steps: [] }]
    mapStore.selectedRouteIndex = 0
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.turn-icon').text()).toBe('↑')
    expect(wrapper.find('.turn-instruction').text()).toBe('Follow the route')
  })

  it('shows the distance to the next turn from the step', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    mapStore.routes = [{ steps: [STEP_STRAIGHT] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.turn-distance').text()).toContain('450 m')
  })

  it('shows remaining distance when the route has multiple steps', () => {
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    mapStore.routes = [{ steps: [STEP_STRAIGHT, STEP_TURN_LEFT] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    const wrapper = mount(NavigationPanel)
    expect(wrapper.find('.remaining-value').text()).toBeTruthy()
  })
})

describe('NavigationPanel: AC 5.1.3 truncation', () => {
  it('returns short text unchanged', () => {
    expect(truncateInstruction('Turn left')).toBe('Turn left')
  })

  it('truncates text longer than 50 characters and adds an ellipsis', () => {
    const long = 'Head northwest along the shared pedestrian path toward the overpass'
    const result = truncateInstruction(long)
    expect(result.length).toBeLessThanOrEqual(51)
    expect(result.endsWith('…')).toBe(true)
  })

  it('returns an empty string when given no text', () => {
    expect(truncateInstruction('')).toBe('')
    expect(truncateInstruction(null)).toBe('')
    expect(truncateInstruction(undefined)).toBe('')
  })

  it('text shown in the panel stays within the readable length limit', () => {
    setActivePinia(createPinia())
    const mapStore = useMapStore()
    mapStore.isNavigating = true
    mapStore.routes = [{
      steps: [{
        instruction: 'Head northwest along the shared pedestrian path toward the overpass on Spencer St',
        maneuver: 'straight',
        distance_text: '300 m',
        distance_value: 300,
        end_lat: -37.810,
        end_lng: 144.960,
      }],
    }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    const wrapper = mount(NavigationPanel)
    const displayed = wrapper.find('.turn-instruction').text()
    expect(displayed.length).toBeLessThanOrEqual(51)
  })
})
