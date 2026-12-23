import { ref } from 'vue'
import { defineStore } from 'pinia'
import { Geolocation } from '@capacitor/geolocation'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

export const usePoliceStore = defineStore('police', () => {
  const station  = ref(null)
  const isLoading = ref(false)
  const error    = ref(null)

  async function fetchNearest() {
    isLoading.value = true
    error.value     = null
    station.value   = null

    try {
      const position = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 10000,
      })
      const { latitude: lat, longitude: lng } = position.coords

      const resp = await fetch(
        `${API_BASE_URL}/nearest-police-station?lat=${lat}&lng=${lng}`,
      )
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      station.value = data
    } catch (e) {
      error.value = e.message
    } finally {
      isLoading.value = false
    }
  }

  return { station, isLoading, error, fetchNearest }
})
