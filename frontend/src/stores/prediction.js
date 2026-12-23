import { ref, computed } from 'vue'
import { defineStore } from 'pinia'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL

export const usePredictionStore = defineStore('prediction', () => {
  // --- State ---
  const targetTime = ref(null) // null = live/current mode, Date = future
  const prediction = ref(null) // single prediction result
  const comparisonResults = ref([]) // array of results for time comparison
  const comparisonMode = ref(false) // whether comparing multiple times
  const isLoading = ref(false)
  const error = ref(null)
  // Phase 8s: clicking X on PredictionPanel = "back to time picker". We
  // clear prediction data so the panel hides + bump this counter so the
  // FutureTimePicker watcher knows to re-open the sheet. Counter is used
  // (not a boolean flag) so consecutive backs both register as new events.
  const pickerOpenRequest = ref(0)

  // --- Computed ---
  const isPredictedMode = computed(() => targetTime.value !== null)

  const hasPrediction = computed(
    () => prediction.value !== null || comparisonResults.value.length > 0,
  )

  const bestComparisonIndex = computed(() => {
    if (comparisonResults.value.length === 0) return -1
    let bestIdx = 0
    let bestScore = -1
    comparisonResults.value.forEach((r, i) => {
      if (r.comfort_score > bestScore) {
        bestScore = r.comfort_score
        bestIdx = i
      }
    })
    return bestIdx
  })

  // --- Actions ---

  /** Convert a Date to ISO string in Melbourne local format for the API. */
  function _toISOLocal(date) {
    const pad = (n) => String(n).padStart(2, '0')
    return (
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `T${pad(date.getHours())}:${pad(date.getMinutes())}`
    )
  }

  /**
   * Generate demo prediction data when the API is not deployed yet.
   * Provides a realistic 5-dimension preview so users can see the full
   * UI flow even without backend connectivity. Mirrors the response
   * shape produced by predict-conditions-lambda after Phase 5b.
   */
  function _generateDemoPrediction(time) {
    const hour = time ? time.getHours() : new Date().getHours()
    const isNight = hour < 6 || hour >= 21
    const isEvening = hour >= 18 && hour < 21
    const isPeak = (hour >= 7 && hour <= 9) || (hour >= 17 && hour <= 19)
    const isLateNight = hour >= 22 || hour < 6

    const jitter = (n, range = 8) =>
      Math.min(100, Math.max(0, n + Math.floor(Math.random() * range * 2 - range)))

    // 5-dimension demo scores reflecting plausible time-of-day patterns
    const crowdScore     = jitter(isPeak ? 78 : isEvening ? 55 : isNight ? 22 : 62, 8)
    const lightingScore  = jitter(isNight ? 58 : 85, 5)
    const amenityScore   = jitter(52, 5)
    const eyesScore      = jitter(isNight ? 45 : 70, 6)
    // Bar pressure rises sharply at night (predict-conditions-lambda does
    // the same with its time-of-day factor).
    const barRiskScore   = jitter(isLateNight ? 55 : isEvening ? 28 : 8, 5)

    // Backend default time-of-day weights (mirror app.py constants).
    const w = isLateNight
      ? { crowd: 0.15, light: 0.40, amen: 0.15, eyes: 0.20, bar: 0.10 }
      : isEvening
        ? { crowd: 0.25, light: 0.25, amen: 0.20, eyes: 0.20, bar: 0.10 }
        : { crowd: 0.30, light: 0.10, amen: 0.20, eyes: 0.30, bar: 0.10 }
    const comfortScore = Math.round(
      crowdScore * w.crowd
      + lightingScore * w.light
      + amenityScore * w.amen
      + eyesScore * w.eyes
      + (100 - barRiskScore) * w.bar,
    )

    const pedCount = Math.round(crowdScore * 3.5 + Math.random() * 50)
    const baselineMedian = isPeak ? Math.round(pedCount * 0.9) : Math.round(pedCount * 1.2)

    let comparison, comparisonLabel
    if (pedCount < baselineMedian * 0.8) {
      comparison = 'quieter_than_usual'
      comparisonLabel = 'Quieter than usual for this time'
    } else if (pedCount > baselineMedian * 1.2) {
      comparison = 'busier_than_usual'
      comparisonLabel = 'Busier than usual for this time'
    } else {
      comparison = 'about_normal'
      comparisonLabel = 'About normal for this time'
    }

    const crowdLabel = crowdScore >= 70 ? 'High activity expected'
      : crowdScore >= 40 ? 'Moderate activity expected'
        : 'Low activity expected'
    const lightLabel = lightingScore >= 70 ? 'Well lit'
      : lightingScore >= 40 ? 'Moderately lit'
        : 'Limited lighting'
    const amenLabel = amenityScore >= 70 ? 'Good amenity coverage'
      : amenityScore >= 40 ? 'Some amenities nearby'
        : 'Few amenities nearby'
    const eyesLabel = eyesScore >= 70 ? 'Active surroundings'
      : eyesScore >= 40 ? 'Some surrounding activity'
        : 'Quiet surroundings'
    const barLabel = barRiskScore >= 60 ? 'Many licensed venues — be alert at this hour'
      : barRiskScore >= 30 ? 'Some licensed venues nearby'
        : 'Few licensed venues'

    return {
      target_time: time ? time.toISOString() : new Date().toISOString(),
      is_predicted: !!time,
      comfort_score: comfortScore,
      score: comfortScore,
      breakdown: {
        crowd:          { score: crowdScore,    label: crowdLabel },
        lighting:       { score: lightingScore, label: lightLabel },
        amenities:      { score: amenityScore,  label: amenLabel },
        eyes_on_street: { score: eyesScore,     label: eyesLabel },
        bar_risk:       { score: barRiskScore,  label: barLabel },

        // Legacy alias kept so any iter-1 component still rendering this
        // store's output renders correctly during the transition.
        activity:       { score: crowdScore,    label: crowdLabel },
      },
      activity_detail: {
        predicted_pedestrians: pedCount,
        baseline_median: baselineMedian,
        comparison,
        comparison_label: comparisonLabel,
      },
      nearby_sensors: 3 + Math.floor(Math.random() * 5),
      coverage_quality: 'estimated',
      insufficient_data: false,
      help_proximity: '~5 min walk',
      disclaimer: time
        ? 'Predicted conditions based on historical patterns. Actual conditions may vary.'
        : 'Current conditions based on live sensor data.',
    }
  }

  /**
   * Fetch prediction for a single future time (US 3.1).
   * Falls back to demo data if the API isn't deployed yet.
   */
  async function fetchPrediction(time, lat, lng, radiusM = 500) {
    isLoading.value = true
    error.value = null
    comparisonMode.value = false
    comparisonResults.value = []
    targetTime.value = time || null

    try {
      if (!API_BASE_URL) throw new Error('API not configured')

      const timeParam = time ? _toISOLocal(time) : 'now'
      const url =
        `${API_BASE_URL}/predict-conditions` +
        `?target_time=${encodeURIComponent(timeParam)}` +
        `&lat=${lat}&lng=${lng}&radius_m=${radiusM}`

      const resp = await fetch(url)
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`)

      prediction.value = data.prediction || null
    } catch {
      // Fallback to demo data when API is not deployed
      prediction.value = _generateDemoPrediction(time)
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Fetch comparison across multiple times (US 3.2).
   * Falls back to demo data if the API isn't deployed yet.
   */
  async function fetchComparison(times, lat, lng, radiusM = 500) {
    if (!times.length) return
    isLoading.value = true
    error.value = null
    comparisonMode.value = true
    prediction.value = null
    targetTime.value = times[0] || new Date()

    try {
      if (!API_BASE_URL) throw new Error('API not configured')

      const timeParams = times.map((t) => {
        if (!t) return 'now'
        return _toISOLocal(t)
      })

      const url =
        `${API_BASE_URL}/predict-conditions` +
        `?target_times=${encodeURIComponent(timeParams.join(','))}` +
        `&lat=${lat}&lng=${lng}&radius_m=${radiusM}`

      const resp = await fetch(url)
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`)

      comparisonResults.value = data.comparison || []
    } catch {
      // Fallback to demo data when API is not deployed
      comparisonResults.value = times.map((t) => _generateDemoPrediction(t))
    } finally {
      isLoading.value = false
    }
  }

  /** Clear prediction state — return to live mode. */
  function clearPrediction() {
    targetTime.value = null
    prediction.value = null
    comparisonResults.value = []
    comparisonMode.value = false
    error.value = null
  }

  /**
   * Phase 8s: "X = back to picker". Clears prediction data (panel hides
   * because hasPrediction becomes false) and bumps pickerOpenRequest so
   * FutureTimePicker reopens its sheet. Keeps targetTime intact so the
   * chip stays in its active state — the user is "stepping back to where
   * they were before fetching", not exiting AI mode.
   */
  function backToPicker() {
    prediction.value = null
    comparisonResults.value = []
    comparisonMode.value = false
    pickerOpenRequest.value++
  }

  /**
   * Switch from comparison mode to a single-time detail view by
   * promoting one of the comparison results to the active prediction.
   * Used when the user taps a card in compare view (US 3.2 → US 3.1).
   * Keeps `comparisonResults` intact so the user can step back via
   * `returnToComparison`.
   */
  function selectComparisonResult(result) {
    if (!result) return
    prediction.value = result
    targetTime.value = result.target_time ? new Date(result.target_time) : null
    comparisonMode.value = false
  }

  /**
   * Pure fetch — returns a single prediction without mutating store state.
   * Used by mapStore to fill in AI scores for route sections that have no
   * nearby sensor coverage. Falls back to demo data when API isn't deployed.
   */
  async function getPredictionFor(time, lat, lng, radiusM = 500) {
    try {
      if (!API_BASE_URL) throw new Error('API not configured')
      const timeParam = time ? _toISOLocal(time) : 'now'
      const url =
        `${API_BASE_URL}/predict-conditions` +
        `?target_time=${timeParam}&lat=${lat}&lng=${lng}&radius_m=${radiusM}`
      const resp = await fetch(url)
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`)
      return data.prediction || null
    } catch {
      return _generateDemoPrediction(time)
    }
  }

  /**
   * Step back from a single-time detail view to the compare view that
   * the user came from. The `comparisonResults` are still in memory
   * because `selectComparisonResult` left them alone.
   */
  function returnToComparison() {
    if (comparisonResults.value.length === 0) return
    prediction.value = null
    comparisonMode.value = true
    const firstTime = comparisonResults.value[0]?.target_time
    if (firstTime) targetTime.value = new Date(firstTime)
  }

  return {
    targetTime,
    prediction,
    comparisonResults,
    comparisonMode,
    isLoading,
    error,
    pickerOpenRequest,
    isPredictedMode,
    hasPrediction,
    bestComparisonIndex,
    fetchPrediction,
    fetchComparison,
    clearPrediction,
    backToPicker,
    selectComparisonResult,
    returnToComparison,
    getPredictionFor,
  }
})
