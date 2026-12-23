import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useMapStore } from '@/stores/map'
import { useNavigationNotifications } from '@/composables/useNavigationNotifications'

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    requestPermissions: vi.fn().mockResolvedValue({ display: 'granted' }),
    schedule: vi.fn().mockResolvedValue(undefined),
  },
}))

// User placed exactly at step end → haversine distance = 0 (< 50m threshold)
const STEP_AT_USER = {
  instruction: 'Turn left onto <b>Swanston St</b>',
  maneuver: 'turn-left',
  distance_text: '10 m',
  distance_value: 10,
  end_lat: -37.813,
  end_lng: 144.963,
}

const STEP_FAR = {
  instruction: 'Head northwest toward Collins St',
  maneuver: 'straight',
  distance_text: '500 m',
  distance_value: 500,
  end_lat: -37.780,
  end_lng: 144.940,
}

const TestComp = defineComponent({
  setup() { useNavigationNotifications() },
  template: '<div />',
})

describe('useNavigationNotifications', () => {
  let mapStore

  beforeEach(() => {
    setActivePinia(createPinia())
    mapStore = useMapStore()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('fires a notification when distance drops below 50m during navigation', async () => {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    mount(TestComp)

    mapStore.routes = [{ steps: [STEP_AT_USER] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    mapStore.isNavigating = true
    mapStore.userPosition = { lat: STEP_AT_USER.end_lat, lng: STEP_AT_USER.end_lng }

    await nextTick()
    await flushPromises()

    expect(LocalNotifications.schedule).toHaveBeenCalledOnce()
    const notification = LocalNotifications.schedule.mock.calls[0][0].notifications[0]
    expect(notification.title).toContain('←')
    expect(notification.title).toContain('Turn left onto Swanston St')
  })

  it('does not fire a notification when not navigating', async () => {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    mount(TestComp)

    mapStore.routes = [{ steps: [STEP_AT_USER] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    mapStore.isNavigating = false
    mapStore.userPosition = { lat: STEP_AT_USER.end_lat, lng: STEP_AT_USER.end_lng }

    await nextTick()
    await flushPromises()

    expect(LocalNotifications.schedule).not.toHaveBeenCalled()
  })

  it('does not fire again for the same step on subsequent GPS ticks', async () => {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    mount(TestComp)

    mapStore.routes = [{ steps: [STEP_AT_USER] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    mapStore.isNavigating = true
    mapStore.userPosition = { lat: STEP_AT_USER.end_lat, lng: STEP_AT_USER.end_lng }

    await nextTick()
    await flushPromises()

    // Second GPS tick at same step
    mapStore.userPosition = { lat: STEP_AT_USER.end_lat + 0.00001, lng: STEP_AT_USER.end_lng }

    await nextTick()
    await flushPromises()

    expect(LocalNotifications.schedule).toHaveBeenCalledOnce()
  })

  it('fires again after the step index advances', async () => {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const STEP_TWO = {
      instruction: 'Turn right onto Collins St',
      maneuver: 'turn-right',
      distance_text: '10 m',
      distance_value: 10,
      end_lat: -37.813,
      end_lng: 144.963,
    }
    mount(TestComp)

    mapStore.routes = [{ steps: [STEP_AT_USER, STEP_TWO] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    mapStore.isNavigating = true
    mapStore.userPosition = { lat: STEP_AT_USER.end_lat, lng: STEP_AT_USER.end_lng }

    await nextTick()
    await flushPromises()
    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(1)

    // Step advances
    mapStore.currentStepIndex = 1
    await nextTick()
    await flushPromises()

    // GPS tick at new step end
    mapStore.userPosition = { lat: STEP_TWO.end_lat + 0.00001, lng: STEP_TWO.end_lng }
    await nextTick()
    await flushPromises()

    expect(LocalNotifications.schedule).toHaveBeenCalledTimes(2)
  })

  it('does not fire when the next turn is more than 50m away', async () => {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    mount(TestComp)

    mapStore.routes = [{ steps: [STEP_FAR] }]
    mapStore.selectedRouteIndex = 0
    mapStore.currentStepIndex = 0
    mapStore.isNavigating = true
    // User is far from step end
    mapStore.userPosition = { lat: -37.813, lng: 144.963 }

    await nextTick()
    await flushPromises()

    expect(LocalNotifications.schedule).not.toHaveBeenCalled()
  })
})
