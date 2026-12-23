import { ref, computed, watch } from 'vue'
import { defineStore } from 'pinia'

const STORAGE_KEY = 'shieldwalk.theme.v1'

export const THEME_MODES = Object.freeze({
  DAY: 'day',
  NIGHT: 'night',
})

const VALID_MODES = new Set(Object.values(THEME_MODES))

// "Auto" isn't a user-facing mode — instead, on first launch (or when
// the stored preference is invalid / the legacy 'auto' value) we default
// to dark/light based on the local hour. The reasoning is eye comfort:
// a user opening ShieldWalk after dark gets the night palette by default.
// Once the user toggles the half-moon button their explicit choice
// persists, so they're not surprised by the theme changing under them.
const NIGHT_HOUR_START = 18 // 6pm
const NIGHT_HOUR_END = 6    // 6am

function computeTimeBasedMode(now = new Date()) {
  const h = now.getHours()
  return h >= NIGHT_HOUR_START || h < NIGHT_HOUR_END
    ? THEME_MODES.NIGHT
    : THEME_MODES.DAY
}

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return computeTimeBasedMode()
    const parsed = JSON.parse(raw)
    const stored = parsed?.mode
    if (VALID_MODES.has(stored)) return stored
    // Legacy 'auto' value from earlier versions — re-resolve via the time
    // heuristic and let the migration land on next persist.
    return computeTimeBasedMode()
  } catch {
    return computeTimeBasedMode()
  }
}

function applyDocumentTheme(resolved) {
  if (typeof document === 'undefined') return
  const html = document.documentElement
  html.setAttribute('data-theme', resolved)
  html.style.colorScheme = resolved === THEME_MODES.NIGHT ? 'dark' : 'light'
}

export const useThemeStore = defineStore('theme', () => {
  const mode = ref(loadFromStorage())

  // Kept as computed (rather than collapsed into mode) so external code
  // that already reads `resolvedMode` doesn't need to change.
  const resolvedMode = computed(() => mode.value)
  const isNight = computed(() => mode.value === THEME_MODES.NIGHT)
  const isDay = computed(() => mode.value === THEME_MODES.DAY)

  function setMode(next) {
    if (!VALID_MODES.has(next)) return
    mode.value = next
  }

  function toggle() {
    mode.value =
      mode.value === THEME_MODES.NIGHT ? THEME_MODES.DAY : THEME_MODES.NIGHT
  }

  watch(
    mode,
    (v) => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode: v }))
      } catch {
        /* storage unavailable — silent */
      }
    },
  )

  watch(
    resolvedMode,
    (v) => applyDocumentTheme(v),
    { immediate: true },
  )

  return {
    mode,
    resolvedMode,
    isNight,
    isDay,
    setMode,
    toggle,
  }
})
