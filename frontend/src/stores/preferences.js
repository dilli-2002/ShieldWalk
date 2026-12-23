import { ref, computed, watch } from 'vue'
import { defineStore } from 'pinia'

const STORAGE_KEY = 'shieldwalk.preferences.v1'
const MANUAL_KEY = 'shieldwalk.preferences.manual.v1'
const OFFSET_KEY = 'shieldwalk.preferences.autooffset.v1'
const DETAIL_KEY = 'shieldwalk.preferences.autodetails.v1'

// Defaults sit in the upper-mid range because the slider is shown as a
// raw 0-100 importance score (not a percent of total). 35/25/20/20 read
// as "I barely care about lighting" when someone first opens the sheet,
// even though those are sensible *relative* weights. These bump the
// baseline so every dimension looks meaningfully on without flattening
// the relative ordering: lighting still leads, distance still trails.
export const DEFAULT_WEIGHTS = Object.freeze({
  lighting: 85,
  crowd: 75,
  distance: 60,
  amenities: 65,
})

export const DIMENSIONS = Object.freeze(['lighting', 'crowd', 'distance', 'amenities'])

function loadWeights() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_WEIGHTS }
    const parsed = JSON.parse(raw)
    const out = { ...DEFAULT_WEIGHTS }
    for (const k of Object.keys(DEFAULT_WEIGHTS)) {
      const v = Number(parsed?.[k])
      if (Number.isFinite(v) && v >= 0) out[k] = v
    }
    return out
  } catch {
    return { ...DEFAULT_WEIGHTS }
  }
}

function loadManualSnapshot(weights) {
  try {
    const raw = localStorage.getItem(MANUAL_KEY)
    if (!raw) return { values: { ...weights }, timestamps: {} }
    const parsed = JSON.parse(raw)
    const values = { ...weights }
    const timestamps = {}
    for (const k of DIMENSIONS) {
      const v = Number(parsed?.values?.[k])
      if (Number.isFinite(v)) values[k] = v
      const t = Number(parsed?.timestamps?.[k])
      if (Number.isFinite(t)) timestamps[k] = t
    }
    return { values, timestamps }
  } catch {
    return { values: { ...weights }, timestamps: {} }
  }
}

function loadOffsets() {
  try {
    const raw = localStorage.getItem(OFFSET_KEY)
    if (!raw) return { lighting: 0, crowd: 0, distance: 0, amenities: 0 }
    const parsed = JSON.parse(raw)
    const out = { lighting: 0, crowd: 0, distance: 0, amenities: 0 }
    for (const k of DIMENSIONS) {
      const v = Number(parsed?.[k])
      if (Number.isFinite(v)) out[k] = v
    }
    return out
  } catch {
    return { lighting: 0, crowd: 0, distance: 0, amenities: 0 }
  }
}

function loadAutoDetails() {
  try {
    const raw = localStorage.getItem(DETAIL_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    const out = {}
    for (const k of DIMENSIONS) {
      const sourceTag = parsed?.[k]?.sourceTag
      const adjustedAt = parsed?.[k]?.adjustedAt
      if (typeof sourceTag === 'string') {
        out[k] = {
          sourceTag,
          adjustedAt: typeof adjustedAt === 'string' ? adjustedAt : null,
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

export const usePreferencesStore = defineStore('preferences', () => {
  const weights = ref(loadWeights())
  const initialManual = loadManualSnapshot(weights.value)
  const lastManualValues = ref(initialManual.values)
  const lastManualSet = ref(initialManual.timestamps)
  // Cumulative auto-adjustment since last manual set; capped at ±20 by the learner.
  const autoAdjustOffset = ref(loadOffsets())
  const autoAdjustDetails = ref(loadAutoDetails())

  const weightSum = computed(() =>
    Object.values(weights.value).reduce((a, b) => a + Number(b || 0), 0),
  )

  const hasAutoAdjustments = computed(() =>
    DIMENSIONS.some((key) => Math.abs(autoAdjustOffset.value[key] || 0) > 0.5),
  )

  // Fractions are what the backend actually consumes — keep the 0–100 slider
  // values in weights for the UI and derive the normalized form here.
  const normalizedFractions = computed(() => {
    const total = weightSum.value
    if (total <= 0) {
      return {
        lighting: DEFAULT_WEIGHTS.lighting / 100,
        crowd: DEFAULT_WEIGHTS.crowd / 100,
        distance: DEFAULT_WEIGHTS.distance / 100,
        amenities: DEFAULT_WEIGHTS.amenities / 100,
      }
    }
    return {
      lighting: weights.value.lighting / total,
      crowd: weights.value.crowd / total,
      distance: weights.value.distance / total,
      amenities: weights.value.amenities / total,
    }
  })

  function setWeight(key, value) {
    if (!(key in weights.value)) return
    const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
    weights.value = { ...weights.value, [key]: v }
    lastManualValues.value = { ...lastManualValues.value, [key]: v }
    lastManualSet.value = { ...lastManualSet.value, [key]: Date.now() }
    autoAdjustOffset.value = { ...autoAdjustOffset.value, [key]: 0 }
    const { [key]: _cleared, ...rest } = autoAdjustDetails.value
    autoAdjustDetails.value = rest
  }

  // Bypasses lastManualSet stamping so an auto-nudge doesn't look like a manual edit.
  function setWeightAuto(key, value, offsetDelta, detail = null) {
    if (!(key in weights.value)) return
    const v = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
    weights.value = { ...weights.value, [key]: v }
    autoAdjustOffset.value = {
      ...autoAdjustOffset.value,
      [key]: (autoAdjustOffset.value[key] || 0) + offsetDelta,
    }
    if (detail?.sourceTag) {
      autoAdjustDetails.value = {
        ...autoAdjustDetails.value,
        [key]: {
          sourceTag: detail.sourceTag,
          adjustedAt: detail.adjustedAt || new Date().toISOString(),
        },
      }
    }
  }

  function resetDimensionToManual(key) {
    if (!(key in weights.value)) return
    const manual = lastManualValues.value[key]
    if (!Number.isFinite(manual)) return
    weights.value = { ...weights.value, [key]: manual }
    autoAdjustOffset.value = { ...autoAdjustOffset.value, [key]: 0 }
    const { [key]: _cleared, ...rest } = autoAdjustDetails.value
    autoAdjustDetails.value = rest
  }

  function resetAllAutoAdjustments() {
    const nextWeights = { ...weights.value }
    const nextOffsets = { ...autoAdjustOffset.value }
    const nextDetails = { ...autoAdjustDetails.value }
    let changed = false

    for (const key of DIMENSIONS) {
      if (!isAutoAdjusted(key)) continue
      const manual = lastManualValues.value[key]
      if (!Number.isFinite(manual)) continue
      nextWeights[key] = manual
      nextOffsets[key] = 0
      delete nextDetails[key]
      changed = true
    }

    if (!changed) return
    weights.value = nextWeights
    autoAdjustOffset.value = nextOffsets
    autoAdjustDetails.value = nextDetails
  }

  // On navigation start, rebase auto-adjusted dimensions the user left
  // untouched — they've implicitly accepted the learner's nudge. Keeps
  // lastManualSet intact so the 24h freeze still protects recent edits.
  function acceptCurrentAutoAdjustments() {
    const nextValues = { ...lastManualValues.value }
    const nextOffsets = { ...autoAdjustOffset.value }
    const nextDetails = { ...autoAdjustDetails.value }
    for (const k of DIMENSIONS) {
      if (Math.abs(autoAdjustOffset.value[k] || 0) > 0) {
        nextValues[k] = weights.value[k]
        nextOffsets[k] = 0
        delete nextDetails[k]
      }
    }
    lastManualValues.value = nextValues
    autoAdjustOffset.value = nextOffsets
    autoAdjustDetails.value = nextDetails
  }

  function resetToDefaults() {
    weights.value = { ...DEFAULT_WEIGHTS }
    lastManualValues.value = { ...DEFAULT_WEIGHTS }
    const now = Date.now()
    lastManualSet.value = DIMENSIONS.reduce((acc, k) => {
      acc[k] = now
      return acc
    }, {})
    autoAdjustOffset.value = { lighting: 0, crowd: 0, distance: 0, amenities: 0 }
    autoAdjustDetails.value = {}
  }

  function isManualFresh(key, windowMs = 24 * 60 * 60 * 1000) {
    const t = lastManualSet.value[key]
    if (!Number.isFinite(t)) return false
    return Date.now() - t < windowMs
  }

  function isAutoAdjusted(key) {
    return Math.abs(autoAdjustOffset.value[key] || 0) > 0.5
  }

  function autoAdjustmentSummary(key) {
    if (!isAutoAdjusted(key)) return null
    const current = Number(weights.value[key])
    const manual = Number(lastManualValues.value[key])
    const delta = current - manual
    if (!Number.isFinite(current) || !Number.isFinite(manual)) return null
    return {
      key,
      current,
      manual,
      delta,
      sourceTag: autoAdjustDetails.value[key]?.sourceTag || null,
      adjustedAt: autoAdjustDetails.value[key]?.adjustedAt || null,
    }
  }

  watch(
    weights,
    (w) => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(w))
      } catch {
        /* storage unavailable — silent */
      }
    },
    { deep: true },
  )

  watch(
    [lastManualValues, lastManualSet],
    () => {
      try {
        localStorage.setItem(
          MANUAL_KEY,
          JSON.stringify({
            values: lastManualValues.value,
            timestamps: lastManualSet.value,
          }),
        )
      } catch {
        /* storage unavailable — silent */
      }
    },
    { deep: true },
  )

  watch(
    autoAdjustOffset,
    (o) => {
      try {
        localStorage.setItem(OFFSET_KEY, JSON.stringify(o))
      } catch {
        /* storage unavailable — silent */
      }
    },
    { deep: true },
  )

  watch(
    autoAdjustDetails,
    (details) => {
      try {
        localStorage.setItem(DETAIL_KEY, JSON.stringify(details))
      } catch {
        /* storage unavailable — silent */
      }
    },
    { deep: true },
  )

  return {
    weights,
    weightSum,
    hasAutoAdjustments,
    normalizedFractions,
    lastManualValues,
    lastManualSet,
    autoAdjustOffset,
    autoAdjustDetails,
    setWeight,
    setWeightAuto,
    resetDimensionToManual,
    resetAllAutoAdjustments,
    resetToDefaults,
    acceptCurrentAutoAdjustments,
    isManualFresh,
    isAutoAdjusted,
    autoAdjustmentSummary,
  }
})
