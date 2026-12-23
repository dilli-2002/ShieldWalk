import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

const STORAGE_KEY = 'shieldwalk.theme.v1'

function freezeClock(hour) {
  const fixed = new Date(2026, 4, 10, hour, 0, 0)
  vi.useFakeTimers()
  vi.setSystemTime(fixed)
}

async function loadStore() {
  // Re-import per test so the module-level `loadFromStorage()` re-runs
  // and the time-based default re-evaluates against any fake clock.
  vi.resetModules()
  const mod = await import('@/stores/theme')
  return mod
}

describe('themeStore — time-based defaults', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('defaults to night when first opened during the evening', async () => {
    freezeClock(20)
    const { useThemeStore, THEME_MODES } = await loadStore()
    const store = useThemeStore()
    expect(store.mode).toBe(THEME_MODES.NIGHT)
    expect(store.isNight).toBe(true)
  })

  it('defaults to day when first opened during the day', async () => {
    freezeClock(11)
    const { useThemeStore, THEME_MODES } = await loadStore()
    const store = useThemeStore()
    expect(store.mode).toBe(THEME_MODES.DAY)
    expect(store.isDay).toBe(true)
  })

  it('treats early morning hours (before 6am) as night', async () => {
    freezeClock(3)
    const { useThemeStore, THEME_MODES } = await loadStore()
    expect(useThemeStore().mode).toBe(THEME_MODES.NIGHT)
  })

  it('honours a stored preference over the time heuristic', async () => {
    freezeClock(20) // night by clock
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: 'day' }))
    const { useThemeStore, THEME_MODES } = await loadStore()
    expect(useThemeStore().mode).toBe(THEME_MODES.DAY)
  })

  it('migrates legacy "auto" stored value back to the time heuristic', async () => {
    freezeClock(11)
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: 'auto' }))
    const { useThemeStore, THEME_MODES } = await loadStore()
    expect(useThemeStore().mode).toBe(THEME_MODES.DAY)
  })

  it('falls back to the time heuristic on garbage stored data', async () => {
    freezeClock(20)
    localStorage.setItem(STORAGE_KEY, '{not-json')
    const { useThemeStore, THEME_MODES } = await loadStore()
    expect(useThemeStore().mode).toBe(THEME_MODES.NIGHT)
  })
})

describe('themeStore — toggle + persistence', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('persists mode selection to localStorage', async () => {
    freezeClock(11)
    const { useThemeStore, THEME_MODES } = await loadStore()
    const store = useThemeStore()
    store.setMode(THEME_MODES.NIGHT)
    await Promise.resolve()
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({
      mode: THEME_MODES.NIGHT,
    })
  })

  it('toggle flips between day and night', async () => {
    freezeClock(11)
    const { useThemeStore, THEME_MODES } = await loadStore()
    const store = useThemeStore()
    expect(store.mode).toBe(THEME_MODES.DAY)
    store.toggle()
    expect(store.mode).toBe(THEME_MODES.NIGHT)
    store.toggle()
    expect(store.mode).toBe(THEME_MODES.DAY)
  })

  it('applies the data-theme attribute on the html element', async () => {
    freezeClock(11)
    const { useThemeStore, THEME_MODES } = await loadStore()
    const store = useThemeStore()
    expect(document.documentElement.getAttribute('data-theme')).toBe('day')
    store.setMode(THEME_MODES.NIGHT)
    await Promise.resolve()
    expect(document.documentElement.getAttribute('data-theme')).toBe('night')
  })

  it('rejects invalid mode values via setMode', async () => {
    freezeClock(11)
    const { useThemeStore } = await loadStore()
    const store = useThemeStore()
    const before = store.mode
    store.setMode('purple')
    expect(store.mode).toBe(before)
  })
})
