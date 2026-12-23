import { ref, computed, watch } from 'vue'
import { defineStore } from 'pinia'

const STORAGE_KEY = 'shieldwalk.savedRoutes.v1'
export const SAVED_ROUTES_SCHEMA_VERSION = 1

function generateId() {
  // Mostly crypto.randomUUID; tests + ancient browsers fall back to a
  // timestamp + random suffix that's still unique within the device.
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    try {
      return crypto.randomUUID()
    } catch {
      /* fall through */
    }
  }
  return `route-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function isValidPlace(p) {
  return (
    p &&
    typeof p === 'object' &&
    p.latLng &&
    typeof p.latLng.lat === 'number' &&
    typeof p.latLng.lng === 'number'
  )
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // Versioned envelope: `{ version, routes }`. We only know how to read
    // version 1; future migrations will live here.
    if (!parsed || typeof parsed !== 'object') return []
    if (parsed.version !== SAVED_ROUTES_SCHEMA_VERSION) return []
    if (!Array.isArray(parsed.routes)) return []
    return parsed.routes
      .filter(
        (r) =>
          r &&
          typeof r.id === 'string' &&
          typeof r.name === 'string' &&
          isValidPlace(r.origin) &&
          isValidPlace(r.destination),
      )
      .map((r) => ({
        id: r.id,
        name: r.name,
        origin: r.origin,
        destination: r.destination,
        lastUsed: typeof r.lastUsed === 'number' ? r.lastUsed : Date.now(),
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
        // Migration: legacy routes saved before useCount existed get
        // useCount=0 (we have no record of how many times they were
        // walked). They'll start counting from the next reload.
        useCount: typeof r.useCount === 'number' && r.useCount >= 0
          ? Math.floor(r.useCount)
          : 0,
        // Encoded Google polyline of the original saved path. Required
        // by Epic 7.2 Plan B — when the user reloads a saved route we
        // POST this back as `extraPolyline` so the Lambda can re-score
        // the EXACT path the user originally saved (not just whatever
        // Google would route today). Legacy entries without a polyline
        // store an empty string; the comparison flow falls back to
        // "best route only" when no polyline is available.
        polyline: typeof r.polyline === 'string' ? r.polyline : '',
      }))
  } catch {
    return []
  }
}

function persist(routes) {
  try {
    const envelope = {
      version: SAVED_ROUTES_SCHEMA_VERSION,
      routes,
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope))
  } catch {
    /* storage unavailable — silent */
  }
}

export const useSavedRoutesStore = defineStore('savedRoutes', () => {
  const routes = ref(loadFromStorage())

  // MRU order — used by the Saved Routes list screen so the most
  // recently touched route appears at the top while browsing.
  const sortedRoutes = computed(() =>
    [...routes.value].sort((a, b) => b.lastUsed - a.lastUsed),
  )

  // MFU order — used by the home screen's "your usual walk" card to
  // surface the route the user actually walks the most. Tie-break on
  // lastUsed so when several routes share the same count, the most
  // recently used one wins (feels more relevant on first launch).
  const byFrequency = computed(() =>
    [...routes.value].sort((a, b) => {
      const countDelta = (b.useCount ?? 0) - (a.useCount ?? 0)
      if (countDelta !== 0) return countDelta
      return (b.lastUsed ?? 0) - (a.lastUsed ?? 0)
    }),
  )

  const isEmpty = computed(() => routes.value.length === 0)

  function getById(id) {
    return routes.value.find((r) => r.id === id) ?? null
  }

  function addRoute({ name, origin, destination, polyline = '' }) {
    const trimmed = (name ?? '').trim()
    if (!trimmed) {
      throw new Error('Saved route name cannot be empty.')
    }
    if (!isValidPlace(origin) || !isValidPlace(destination)) {
      throw new Error('Saved route requires origin + destination with coordinates.')
    }
    const now = Date.now()
    const entry = {
      id: generateId(),
      name: trimmed,
      origin: {
        name: origin.name ?? '',
        latLng: { lat: origin.latLng.lat, lng: origin.latLng.lng },
      },
      destination: {
        name: destination.name ?? '',
        latLng: {
          lat: destination.latLng.lat,
          lng: destination.latLng.lng,
        },
      },
      lastUsed: now,
      createdAt: now,
      // Saving doesn't count as a walk — useCount only ticks up when
      // the user actually opens the route from the saved-routes list.
      // This keeps MFU honest: a freshly saved route stays at the
      // bottom of byFrequency until it's actually been walked.
      useCount: 0,
      // Encoded polyline of the route the user picked at save time.
      // Optional so the existing addRoute({ name, origin, destination })
      // call sites still work; comparison view degrades gracefully when
      // it's empty.
      polyline: typeof polyline === 'string' ? polyline : '',
    }
    routes.value = [...routes.value, entry]
    return entry
  }

  function removeRoute(id) {
    routes.value = routes.value.filter((r) => r.id !== id)
  }

  // Records that the user just used (re-loaded) this saved route.
  // Bumps lastUsed AND useCount in one mutation so MRU + MFU stay
  // consistent. The optional `when` parameter exists for tests that
  // want to drive a specific timestamp; production always uses now.
  function recordUse(id, when = Date.now()) {
    const target = routes.value.find((r) => r.id === id)
    if (!target) return
    routes.value = routes.value.map((r) =>
      r.id === id
        ? {
            ...r,
            lastUsed: when,
            useCount: (r.useCount ?? 0) + 1,
          }
        : r,
    )
  }

  function rename(id, name) {
    const trimmed = (name ?? '').trim()
    if (!trimmed) return
    routes.value = routes.value.map((r) =>
      r.id === id ? { ...r, name: trimmed } : r,
    )
  }

  watch(
    routes,
    (next) => persist(next),
    { deep: true },
  )

  return {
    routes,
    sortedRoutes,
    byFrequency,
    isEmpty,
    getById,
    addRoute,
    removeRoute,
    recordUse,
    rename,
  }
})
