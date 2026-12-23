import { ref } from 'vue'
import { defineStore } from 'pinia'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

export const useHelpLocationsStore = defineStore('helpLocations', () => {
  const locations = ref([])
  const isLoading = ref(false)
  const error = ref(null)
  const emptyMessage = ref(null)

  async function fetchLocations(lat, lng, radiusM = 4000) {
    isLoading.value = true
    error.value = null
    emptyMessage.value = null
    try {
      const url = `${API_BASE_URL}/help-locations?lat=${lat}&lng=${lng}&radius_m=${radiusM}`
      const resp = await fetch(url)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      locations.value = data.results || []
      emptyMessage.value = data.message || null
    } catch (e) {
      error.value = e.message
      locations.value = []
    } finally {
      isLoading.value = false
    }
  }

  function clear() {
    locations.value = []
    emptyMessage.value = null
    error.value = null
  }

  return { locations, isLoading, error, emptyMessage, fetchLocations, clear }
})
