import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

export const useBoundaryStore = defineStore('boundary', () => {
  const isLoaded = ref(false)
  const isLoading = ref(false)
  const isInsideCity = ref(null)

  // Array of google.maps.LatLng[] rings built from the GeoJSON response
  const boundaryPolygons = shallowRef([])

  async function fetchBoundary() {
    if (isLoaded.value || isLoading.value) return
    isLoading.value = true
    try {
      const resp = await fetch(`${API_BASE_URL}/get-melbourne-city-polygon`)
      const data = await resp.json()
      if (!resp.ok || !data.boundary) return

      const geo = data.boundary
      const g = window.google?.maps
      if (!g) return

      const rings = []
      if (geo.type === 'Polygon') {
        for (const ring of geo.coordinates) {
          rings.push(ring.map(([lng, lat]) => new g.LatLng(lat, lng)))
        }
      } else if (geo.type === 'MultiPolygon') {
        for (const polygon of geo.coordinates) {
          for (const ring of polygon) {
            rings.push(ring.map(([lng, lat]) => new g.LatLng(lat, lng)))
          }
        }
      }
      boundaryPolygons.value = rings
      isLoaded.value = true
    } catch {
      /* silent — boundary check is non-critical */
    } finally {
      isLoading.value = false
    }
  }

  function checkPosition(lat, lng) {
    if (!isLoaded.value || !boundaryPolygons.value.length) {
      isInsideCity.value = null
      return
    }
    const g = window.google?.maps
    if (!g) return

    const point = new g.LatLng(lat, lng)
    const inside = boundaryPolygons.value.some((ring) =>
      g.geometry.poly.containsLocation(point, new g.Polygon({ paths: ring })),
    )
    isInsideCity.value = inside
  }

  function isPointInside(lat, lng) {
    if (!isLoaded.value || !boundaryPolygons.value.length) return true
    const g = window.google?.maps
    if (!g) return true

    const point = new g.LatLng(lat, lng)
    return boundaryPolygons.value.some((ring) =>
      g.geometry.poly.containsLocation(point, new g.Polygon({ paths: ring })),
    )
  }

  return {
    isLoaded,
    isLoading,
    isInsideCity,
    boundaryPolygons,
    fetchBoundary,
    checkPosition,
    isPointInside,
  }
})
