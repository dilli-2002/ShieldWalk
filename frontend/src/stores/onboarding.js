import { ref, computed } from 'vue'
import { defineStore } from 'pinia'

/**
 * Onboarding tour state — sequenced first-visit hints. The user dismisses
 * each in turn and the next surfaces automatically. Persisted via
 * localStorage so each hint shows at most once per device.
 *
 *   prefs hint  →  layers hint  →  done
 *
 * Each hint is gated on the previous having been seen, so a user who
 * already saw the prefs hint last session lands directly on the layers
 * hint this session. localStorage writes are guarded for private mode.
 */

const PREFS_HINT_KEY  = 'shieldwalk:prefs-hint-seen'
const LAYERS_HINT_KEY = 'shieldwalk:layers-hint-seen'

function readFlag(key) {
  try { return !!localStorage.getItem(key) } catch { return false }
}

function writeFlag(key) {
  try { localStorage.setItem(key, '1') } catch { /* private mode */ }
}

export const useOnboardingStore = defineStore('onboarding', () => {
  const prefsHintSeen  = ref(readFlag(PREFS_HINT_KEY))
  const layersHintSeen = ref(readFlag(LAYERS_HINT_KEY))

  // Hints show in sequence: prefs first, then layers once prefs is dismissed.
  const showPrefsHint  = computed(() => !prefsHintSeen.value)
  const showLayersHint = computed(
    () => prefsHintSeen.value && !layersHintSeen.value,
  )

  function dismissPrefsHint() {
    prefsHintSeen.value = true
    writeFlag(PREFS_HINT_KEY)
  }

  function dismissLayersHint() {
    layersHintSeen.value = true
    writeFlag(LAYERS_HINT_KEY)
  }

  return {
    showPrefsHint,
    showLayersHint,
    dismissPrefsHint,
    dismissLayersHint,
  }
})
