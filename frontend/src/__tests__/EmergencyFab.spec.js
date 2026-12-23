import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import EmergencyFab from '@/components/EmergencyFab.vue'
import * as emergencyUtils from '@/utils/emergency'

function setViewport(width, height) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: height })
}

describe('EmergencyFab', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setViewport(390, 844)
    window.localStorage.clear()
    navigator.geolocation = undefined
  })

  it('renders the emergency call action with no confirmation dialog in the panel', async () => {
    const wrapper = mount(EmergencyFab)

    await wrapper.get('[data-testid="emergency-fab"]').trigger('click')

    expect(wrapper.get('[data-testid="call-000-link"]').text()).toContain('Call 000')
    expect(wrapper.find('[data-testid="emergency-confirmation"]').exists()).toBe(false)
  })

  it('renders the SOS action in the emergency panel', async () => {
    const wrapper = mount(EmergencyFab)

    await wrapper.get('[data-testid="emergency-fab"]').trigger('click')

    expect(wrapper.get('[data-testid="send-sos-button"]').text()).toContain('Send SOS')
  })

  it('builds the SMS URI with the trusted contact and location link', () => {
    const locationLink = emergencyUtils.buildGoogleMapsLink('-37.813600', '144.963100')
    const message = emergencyUtils.buildSosMessage(locationLink)
    const uri = emergencyUtils.buildSmsUri('0412345678', message)

    expect(uri).toContain('sms:0412345678')
    expect(decodeURIComponent(uri)).toContain('I feel unsafe. My current location:')
    expect(decodeURIComponent(uri)).toContain(locationLink)
  })

  it('shows a prompt when the trusted contact is missing', async () => {
    const wrapper = mount(EmergencyFab)

    await wrapper.get('[data-testid="emergency-fab"]').trigger('click')
    await wrapper.get('[data-testid="send-sos-button"]').trigger('click')

    expect(wrapper.text()).toContain('Set a trusted contact number in settings before sending SOS.')
  })

  it('falls back to an SOS message without location when geolocation is unavailable', async () => {
    const openUriSpy = vi.spyOn(emergencyUtils, 'openDeviceUri').mockImplementation(() => {})
    const wrapper = mount(EmergencyFab)

    await wrapper.get('[data-testid="emergency-fab"]').trigger('click')
    await wrapper.get('[data-testid="trusted-contact-input"]').setValue('0412345678')
    await wrapper.get('[data-testid="send-sos-button"]').trigger('click')
    await nextTick()

    expect(openUriSpy).toHaveBeenCalledOnce()
    expect(decodeURIComponent(openUriSpy.mock.calls[0][0])).toContain(
      'My current location could not be determined.',
    )
    expect(wrapper.text()).toContain('Location unavailable. SOS message will be sent without a map link.')
  })
})
