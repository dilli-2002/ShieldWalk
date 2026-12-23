import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSavedRoutesStore, SAVED_ROUTES_SCHEMA_VERSION } from '@/stores/savedRoutes'

const STORAGE_KEY = 'shieldwalk.savedRoutes.v1'

const ORIGIN = {
  name: 'Flinders Street Station, Melbourne',
  latLng: { lat: -37.8183, lng: 144.9671 },
}
const DESTINATION = {
  name: 'Melbourne Central, Melbourne',
  latLng: { lat: -37.8102, lng: 144.9628 },
}

function readEnvelope() {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return null
  return JSON.parse(raw)
}

describe('savedRoutesStore — AC 7.1.1 save flow', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts empty when nothing is stored', () => {
    const store = useSavedRoutesStore()
    expect(store.routes).toEqual([])
    expect(store.isEmpty).toBe(true)
  })

  it('persists a saved route to localStorage with a versioned envelope', async () => {
    const store = useSavedRoutesStore()
    store.addRoute({
      name: 'Work → Melbourne Central',
      origin: ORIGIN,
      destination: DESTINATION,
    })
    await Promise.resolve()

    const envelope = readEnvelope()
    expect(envelope.version).toBe(SAVED_ROUTES_SCHEMA_VERSION)
    expect(envelope.routes).toHaveLength(1)
    expect(envelope.routes[0]).toMatchObject({
      name: 'Work → Melbourne Central',
      origin: { name: ORIGIN.name, latLng: ORIGIN.latLng },
      destination: { name: DESTINATION.name, latLng: DESTINATION.latLng },
    })
    expect(typeof envelope.routes[0].id).toBe('string')
    expect(typeof envelope.routes[0].lastUsed).toBe('number')
    expect(typeof envelope.routes[0].createdAt).toBe('number')
  })

  it('rejects an empty name (AC 7.1.1 validation)', () => {
    const store = useSavedRoutesStore()
    expect(() =>
      store.addRoute({ name: '   ', origin: ORIGIN, destination: DESTINATION }),
    ).toThrow(/empty/i)
    expect(store.routes).toEqual([])
  })

  it('rejects a route missing coordinates', () => {
    const store = useSavedRoutesStore()
    expect(() =>
      store.addRoute({ name: 'Bad', origin: { name: 'X' }, destination: DESTINATION }),
    ).toThrow(/coordinates/i)
  })

  it('survives an app restart by rehydrating from localStorage', async () => {
    const store = useSavedRoutesStore()
    store.addRoute({ name: 'Walk home', origin: ORIGIN, destination: DESTINATION })
    await Promise.resolve()

    // Simulate a fresh page load: a brand new pinia + brand new store.
    setActivePinia(createPinia())
    const reloaded = useSavedRoutesStore()
    expect(reloaded.routes).toHaveLength(1)
    expect(reloaded.routes[0].name).toBe('Walk home')
  })

  it('ignores garbage and unknown schema versions on load', () => {
    localStorage.setItem(STORAGE_KEY, 'not-json')
    setActivePinia(createPinia())
    expect(useSavedRoutesStore().routes).toEqual([])

    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: 999, routes: [{ id: 'x', name: 'y' }] }),
    )
    setActivePinia(createPinia())
    expect(useSavedRoutesStore().routes).toEqual([])
  })
})

describe('savedRoutesStore — AC 7.1.3 reload + AC 7.1.4 delete', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('recordUse bumps the timestamp without duplicating the entry', () => {
    const store = useSavedRoutesStore()
    const entry = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    const original = entry.lastUsed
    store.recordUse(entry.id, original + 60_000)
    expect(store.routes).toHaveLength(1)
    expect(store.routes[0].lastUsed).toBe(original + 60_000)
  })

  it('recordUse is a no-op for unknown ids', () => {
    const store = useSavedRoutesStore()
    store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    expect(() => store.recordUse('does-not-exist', 12345)).not.toThrow()
  })

  it('removeRoute deletes the matching entry and persists the change', async () => {
    const store = useSavedRoutesStore()
    const a = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    const b = store.addRoute({ name: 'b', origin: ORIGIN, destination: DESTINATION })
    await Promise.resolve()
    store.removeRoute(a.id)
    await Promise.resolve()

    expect(store.routes).toHaveLength(1)
    expect(store.routes[0].id).toBe(b.id)
    const envelope = readEnvelope()
    expect(envelope.routes).toHaveLength(1)
    expect(envelope.routes[0].id).toBe(b.id)
  })

  it('removeRoute on a non-existent id leaves the list untouched (cancel path)', () => {
    const store = useSavedRoutesStore()
    store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    store.removeRoute('does-not-exist')
    expect(store.routes).toHaveLength(1)
  })

  it('sortedRoutes places the most recently used first', () => {
    const store = useSavedRoutesStore()
    const a = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    const b = store.addRoute({ name: 'b', origin: ORIGIN, destination: DESTINATION })
    store.recordUse(a.id, Date.now() + 10_000)
    expect(store.sortedRoutes[0].id).toBe(a.id)
    expect(store.sortedRoutes[1].id).toBe(b.id)
  })

  it('rename updates the saved route name in place', () => {
    const store = useSavedRoutesStore()
    const a = store.addRoute({ name: 'old', origin: ORIGIN, destination: DESTINATION })
    store.rename(a.id, 'new name')
    expect(store.getById(a.id).name).toBe('new name')
  })

  it('rename trims whitespace and ignores empty input', () => {
    const store = useSavedRoutesStore()
    const a = store.addRoute({ name: 'keep', origin: ORIGIN, destination: DESTINATION })
    store.rename(a.id, '   ')
    expect(store.getById(a.id).name).toBe('keep')
  })
})

describe('savedRoutesStore — polyline (Plan B comparison)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('addRoute stores a polyline when one is provided', () => {
    const store = useSavedRoutesStore()
    const entry = store.addRoute({
      name: 'Walk',
      origin: ORIGIN,
      destination: DESTINATION,
      polyline: 'abc123fakePolyline',
    })
    expect(entry.polyline).toBe('abc123fakePolyline')
  })

  it('addRoute defaults polyline to "" when caller omits it (legacy callsite)', () => {
    const store = useSavedRoutesStore()
    const entry = store.addRoute({
      name: 'Walk',
      origin: ORIGIN,
      destination: DESTINATION,
    })
    expect(entry.polyline).toBe('')
  })

  it('persists the polyline across an app restart', async () => {
    const store = useSavedRoutesStore()
    store.addRoute({
      name: 'Walk',
      origin: ORIGIN,
      destination: DESTINATION,
      polyline: 'persisted-polyline',
    })
    await Promise.resolve()

    setActivePinia(createPinia())
    const reloaded = useSavedRoutesStore()
    expect(reloaded.routes[0].polyline).toBe('persisted-polyline')
  })

  it('migrates legacy stored routes without a polyline field to ""', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: SAVED_ROUTES_SCHEMA_VERSION,
        routes: [
          {
            id: 'legacy-1',
            name: 'Pre-Plan-B route',
            origin: ORIGIN,
            destination: DESTINATION,
            lastUsed: 1000,
            createdAt: 1000,
            useCount: 3,
            // no polyline field
          },
        ],
      }),
    )
    setActivePinia(createPinia())
    const store = useSavedRoutesStore()
    expect(store.routes).toHaveLength(1)
    expect(store.routes[0].polyline).toBe('')
  })
})

describe('savedRoutesStore — useCount + byFrequency (MFU)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('addRoute creates a route with useCount=0 (saved but not yet walked)', () => {
    const store = useSavedRoutesStore()
    const entry = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    expect(entry.useCount).toBe(0)
  })

  it('recordUse increments useCount and updates lastUsed in one mutation', () => {
    const store = useSavedRoutesStore()
    const entry = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    store.recordUse(entry.id)
    const after = store.getById(entry.id)
    expect(after.useCount).toBe(1)
    expect(after.lastUsed).toBeGreaterThanOrEqual(entry.lastUsed)

    store.recordUse(entry.id)
    expect(store.getById(entry.id).useCount).toBe(2)
  })

  it('byFrequency sorts routes by useCount descending', () => {
    const store = useSavedRoutesStore()
    const a = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    const b = store.addRoute({ name: 'b', origin: ORIGIN, destination: DESTINATION })
    const c = store.addRoute({ name: 'c', origin: ORIGIN, destination: DESTINATION })

    // a walked 3 times, b walked once, c never walked
    store.recordUse(a.id)
    store.recordUse(a.id)
    store.recordUse(a.id)
    store.recordUse(b.id)

    const order = store.byFrequency.map((r) => r.id)
    expect(order).toEqual([a.id, b.id, c.id])
  })

  it('byFrequency tie-breaks equal counts by most recently used', () => {
    const store = useSavedRoutesStore()
    const a = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    const b = store.addRoute({ name: 'b', origin: ORIGIN, destination: DESTINATION })

    // both walked once, but b is more recent
    store.recordUse(a.id, 1000)
    store.recordUse(b.id, 2000)

    expect(store.byFrequency[0].id).toBe(b.id)
    expect(store.byFrequency[1].id).toBe(a.id)
  })

  it('migrates legacy stored routes without useCount to useCount=0', () => {
    // Pre-populate localStorage with an older-format entry that lacks
    // the useCount field — should rehydrate cleanly with useCount=0.
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: SAVED_ROUTES_SCHEMA_VERSION,
        routes: [
          {
            id: 'old-1',
            name: 'Legacy route',
            origin: ORIGIN,
            destination: DESTINATION,
            lastUsed: 1000,
            createdAt: 1000,
            // no useCount field
          },
        ],
      }),
    )

    setActivePinia(createPinia())
    const store = useSavedRoutesStore()
    expect(store.routes).toHaveLength(1)
    expect(store.routes[0].useCount).toBe(0)
  })

  it('persists useCount across an app restart', async () => {
    const store = useSavedRoutesStore()
    const entry = store.addRoute({ name: 'a', origin: ORIGIN, destination: DESTINATION })
    store.recordUse(entry.id)
    store.recordUse(entry.id)
    await Promise.resolve()

    setActivePinia(createPinia())
    const reloaded = useSavedRoutesStore()
    expect(reloaded.routes[0].useCount).toBe(2)
  })
})
