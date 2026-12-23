import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import LiveTrackingView from '@/views/LiveTrackingView.vue'

vi.mock('@/services/googleMaps', () => ({
  initGoogleMaps: vi.fn().mockResolvedValue(undefined),
}))

function installGoogleMapsStub() {
  function Map() {
    return {
      fitBounds: vi.fn(),
      getZoom: vi.fn(() => 14),
      setZoom: vi.fn(),
    }
  }

  function Polyline() {
    return {
      setPath: vi.fn(),
    }
  }

  function Marker() {
    return {
      setVisible: vi.fn(),
      setPosition: vi.fn(),
    }
  }

  function LatLngBounds() {
    return {
      extend: vi.fn(),
    }
  }

  window.google = {
    maps: {
      Map,
      Polyline,
      Marker,
      LatLngBounds,
      SymbolPath: {
        CIRCLE: 'CIRCLE',
      },
    },
  }
}

async function mountWithRoute(path, fetchImpl) {
  installGoogleMapsStub()
  vi.stubGlobal('fetch', fetchImpl)

  const pinia = createPinia()
  setActivePinia(pinia)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/live/:token?', name: 'live-tracking', component: LiveTrackingView }],
  })

  await router.push(path)
  await router.isReady()

  const wrapper = mount(LiveTrackingView, {
    global: {
      plugins: [pinia, router],
    },
  })

  await flushPromises()
  return { wrapper, router }
}

describe('LiveTrackingView', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    import.meta.env.VITE_API_BASE_URL = 'https://example.test'
  })

  it('shows the walker name from alternate API fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'active',
        walker_name: 'Larry Wang',
        latest_position: {
          latitude: -37.81,
          longitude: 144.96,
        },
      }),
    })

    const { wrapper } = await mountWithRoute('/live/test-token', fetchMock)

    expect(wrapper.text()).toContain('Larry Wang')
  })

  it('reloads the walk when Load walk is tapped with the same token', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          session: {
            status: 'active',
            walker_label: 'Test Walker',
          },
          latest_position: {
            latitude: -37.81,
            longitude: 144.96,
          },
        }),
      })

    const { wrapper } = await mountWithRoute('/live/test-token', fetchMock)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await wrapper.get('.load-btn').trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
