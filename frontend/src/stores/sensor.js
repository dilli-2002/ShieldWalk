import { ref } from 'vue'
import { defineStore } from 'pinia'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

// (dev): Polling interval in milliseconds,currently 2 minutes.
// sensor data refreshes every 2 minutes
const POLL_INTERVAL_MS = 2 * 60 * 1000

export const useSensorStore = defineStore('sensor', () => {
  const sensors = ref([])
  const lastUpdated = ref(null)
  const isLoading = ref(false)
  const error = ref(null)

  // (dev): Controls the update notification popup.
  // Set to false or remove the toast UI in production.
  const showUpdateNotice = ref(false)

  let pollTimer = null

  async function fetchSensors() {
    isLoading.value = true
    error.value = null
    try {
      const resp = await fetch(`${API_BASE_URL}/get-sensor-data`)
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = await resp.json()
      sensors.value = data.results || []
      lastUpdated.value = new Date()

      // (dev): Show the update popup for 3 seconds after each successful fetch.
      showUpdateNotice.value = true
      setTimeout(() => {
        showUpdateNotice.value = false
      }, 3000)
    } catch (e) {
      error.value = e.message
    } finally {
      isLoading.value = false
    }
  }

  function startPolling() {
    fetchSensors()
    pollTimer = setInterval(fetchSensors, POLL_INTERVAL_MS)
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  return {
    sensors,
    lastUpdated,
    isLoading,
    error,
    showUpdateNotice,
    fetchSensors,
    startPolling,
    stopPolling,
  }
})
