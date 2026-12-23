import { ref, computed, nextTick } from 'vue'
import { defineStore } from 'pinia'
import { usePreferencesStore } from '@/stores/preferences'
import { usePredictionStore } from '@/stores/prediction'
import { useComparisonStore } from '@/stores/comparison'
import { initGoogleMaps } from '@/services/googleMaps'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL
const RESCORE_DEBOUNCE_MS = 300

function weightParamString(fractions) {
  return [
    `w_lighting=${fractions.lighting.toFixed(4)}`,
    `w_crowd=${fractions.crowd.toFixed(4)}`,
    `w_distance=${fractions.distance.toFixed(4)}`,
    `w_amenities=${fractions.amenities.toFixed(4)}`,
  ].join('&')
}

export const useMapStore = defineStore('map', () => {
  const origin = ref(null)
  const destination = ref(null)
  const routes = ref([])
  const selectedRouteIndex = ref(0)
  const isSearching = ref(false)
  const error = ref(null)
  const isNavigating = ref(false)
  const badgePanelOpen = ref(false)
  const isScoreRefreshing = ref(false)
  const scoreLastUpdated = ref(null)
  const currentStepIndex = ref(0)
  const hasArrived = ref(false)
  const userPosition = ref(null) // { lat, lng }
  const isRerouting = ref(false)
  // Phase 8u: shared so the LayersSheet FAB can move out of the way when
  // the section detail bottom sheet is up. Owned here, written by MapScreen.
  const selectedSection = ref(null)
  // Phase 8u Layer 2 — when AI mode is active we keep a snapshot of the
  // "now" routes here, then overwrite mapStore.routes with time-rescored
  // copies. Restoring is just `routes.value = originalRoutes.value`.
  const originalRoutes = ref(null)
  let overlaySeq = 0
  // Phase 8u — flag set when ensureRoutesLoaded() (called from
  // FutureTimePicker before fetching predictions) auto-runs searchRoutes.
  // exitAiMode() reads it to decide whether to clear routes on AI-mode
  // exit — so the user doesn't see RouteSelector pop out from underneath
  // the prediction panel with routes they never asked for.
  const aiAutoLoadedRoutes = ref(false)

  const currentStep = computed(() => {
    const steps = selectedRoute.value?.steps
    if (!steps?.length) return null
    return steps[currentStepIndex.value] ?? steps[steps.length - 1]
  })

  const remainingDistance = computed(() => {
    const steps = selectedRoute.value?.steps
    if (!steps?.length) return null
    const remaining = steps.slice(currentStepIndex.value)
    const totalM = remaining.reduce((sum, s) => sum + (s.distance_value || 0), 0)
    if (totalM >= 1000) return `${(totalM / 1000).toFixed(1)} km`
    return `${totalM} m`
  })

  // Average walking speed used by useDeviationAlert for ETA consistency.
  const WALKING_SPEED_MS = 1.4

  const remainingTime = computed(() => {
    const steps = selectedRoute.value?.steps
    if (!steps?.length) return null
    const remaining = steps.slice(currentStepIndex.value)
    const totalM = remaining.reduce((sum, s) => sum + (s.distance_value || 0), 0)
    const minutes = Math.ceil(totalM / WALKING_SPEED_MS / 60)
    if (minutes < 1) return '< 1 min'
    return `${minutes} min`
  })

  // Phase 8u — whenever the score changes (preferences edit, AI time pick,
  // augment fallback), re-rank routes so the best one is always first +
  // selected. Skips during navigation so a walker doesn't get yanked off
  // their chosen path mid-trip. The user's mental model: "the top card is
  // always the best for what I just changed" — manual selections from before
  // a re-rank are intentionally lost, since "best" is the answer they want.
  function _resortRoutesByScore(currentRoutes) {
    if (!currentRoutes || currentRoutes.length < 2) return currentRoutes
    if (isNavigating.value) return currentRoutes
    return [...currentRoutes].sort(
      (a, b) => (b.shieldwalk_score || 0) - (a.shieldwalk_score || 0),
    )
  }

  function _haversine(lat1, lng1, lat2, lng2) {
    const R = 6371000
    const toRad = (d) => (d * Math.PI) / 180
    const dLat = toRad(lat2 - lat1)
    const dLng = toRad(lng2 - lng1)
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  }

  const distanceToNextTurn = computed(() => {
    const step = currentStep.value
    const pos = userPosition.value
    if (!step || !pos || !step.end_lat || !step.end_lng) return null
    return _haversine(pos.lat, pos.lng, step.end_lat, step.end_lng)
  })

  function updateUserPosition(lat, lng) {
    userPosition.value = { lat, lng }
  }

  // Sequence guard — discard stale rescore responses when the user is still dragging sliders.
  let rescoreSeq = 0
  let rescoreTimer = null

  const selectedRoute = computed(() => routes.value[selectedRouteIndex.value] || null)

  async function searchRoutes(originOverride = null, options = {}) {
    if (!destination.value) return null
    if (!originOverride && !origin.value) return null

    // Saved-route flow — caller passes the saved polyline so the Lambda
    // re-scores it under today's conditions in the same call as today's
    // best routes. Result fields land in the returned object below; the
    // saved-route is NOT pushed into `routes` (which stays "today's live
    // candidates only").
    const extraPolyline = options.extraPolyline || ''

    // Any non-saved-route search (manual search, AI time pick, reroute)
    // means the user has moved past the saved-route preview — clear the
    // swap banner so it doesn't linger on top of unrelated results. The
    // saved-route hydrate flow re-activates the banner after this call
    // returns.
    if (!extraPolyline) {
      useComparisonStore().reset()
    }

    isSearching.value = true
    error.value = null
    // Manual search "owns" the routes from this point — clear the AI flag.
    // FutureTimePicker.ensureRoutesLoaded re-sets it to true after this call
    // completes, so the AI auto-search path still gets tagged correctly.
    aiAutoLoadedRoutes.value = false
    if (originOverride) {
      routes.value = []
      selectedRouteIndex.value = 0
    }

    let savedRouteScored = null
    let savedVsBestMeaningfullyDifferent = false
    let savedVsBestOverlapDifference = null

    try {
      const prefs = usePreferencesStore()
      const o = originOverride || origin.value.latLng
      const d = destination.value.latLng
      const originParam = `${o.lat},${o.lng}`
      const destParam = `${d.lat},${d.lng}`
      const weightParams = weightParamString(prefs.normalizedFractions)
      let url = `${API_BASE_URL}/get-customised-routes?origin=${encodeURIComponent(originParam)}&destination=${encodeURIComponent(destParam)}&${weightParams}`
      if (extraPolyline) {
        url += `&extraPolyline=${encodeURIComponent(extraPolyline)}`
      }
      const resp = await fetch(url)
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`)
      }
      routes.value = _resortRoutesByScore(data.routes || [])
      selectedRouteIndex.value = 0
      if (!routes.value.length && data.message) {
        error.value = data.message
      }
      savedRouteScored = data.saved_route ?? null
      savedVsBestMeaningfullyDifferent = !!data.saved_vs_best_meaningfully_different
      savedVsBestOverlapDifference = data.saved_vs_best_overlap_difference ?? null

      // Phase 8d: AI fallback for sections with zero sensor coverage. Calls
      // predict-conditions per no-data section midpoint, marks sections as
      // ai_predicted, replaces routes ref so deep-watchers re-render once.
      // The saved-route is run through the SAME augmentation pass so its
      // shieldwalk_score is comparable to the live candidates' (otherwise
      // the comparison panel would compare a partly-AI score against a
      // sensor-only score and the user couldn't trust the deltas).
      const haveLive = routes.value.length > 0
      if (haveLive || savedRouteScored) {
        const inputs = haveLive ? [...routes.value] : []
        if (savedRouteScored) inputs.push(savedRouteScored)
        const augmented = await _augmentNoDataSections(inputs)
        if (augmented) {
          if (savedRouteScored) {
            // The saved route is always the LAST entry we appended so we
            // can pop it back off the augmented copy without polyline
            // matching gymnastics.
            savedRouteScored = augmented[augmented.length - 1]
            const liveAugmented = augmented.slice(0, -1)
            if (liveAugmented.length) {
              routes.value = _resortRoutesByScore(liveAugmented)
              selectedRouteIndex.value = 0
            }
          } else {
            routes.value = _resortRoutesByScore(augmented)
            selectedRouteIndex.value = 0
          }
        }
      }
    } catch (e) {
      error.value = e.message || 'Failed to find walking routes'
      routes.value = []
      savedRouteScored = null
      savedVsBestMeaningfullyDifferent = false
      savedVsBestOverlapDifference = null
    } finally {
      isSearching.value = false
    }

    return {
      savedRouteScored,
      savedVsBestMeaningfullyDifferent,
      savedVsBestOverlapDifference,
    }
  }

  async function _augmentNoDataSections(currentRoutes) {
    if (!currentRoutes || !currentRoutes.length) return null

    // Phase 8e: augment ANY section missing a sensor dim (was: only fully
    // empty sections). User-perspective fix — Section Detail no longer shows
    // "No data" while one dim is silently sensor-backed.
    const targets = []
    for (let r = 0; r < currentRoutes.length; r++) {
      const sections = currentRoutes[r].sections || []
      for (let s = 0; s < sections.length; s++) {
        const sec = sections[s]
        const missingAny =
          !sec.crowd_covered ||
          !sec.light_covered ||
          !sec.amenities_covered ||
          sec.eyes_score == null ||
          sec.bar_risk_score == null
        if (!missingAny) continue
        if (!sec.encoded_polyline) continue
        targets.push({ r, s })
      }
    }
    if (!targets.length) return null

    // Geometry library is needed to decode encoded_polyline → midpoint.
    // initGoogleMaps caches its promise so subsequent calls are free.
    await initGoogleMaps()
    const decode = window.google.maps.geometry.encoding.decodePath
    const predictionStore = usePredictionStore()

    const predictions = await Promise.all(
      targets.map(({ r, s }) => {
        const sec = currentRoutes[r].sections[s]
        const path = decode(sec.encoded_polyline)
        if (!path || path.length === 0) return Promise.resolve(null)
        const mid = path[Math.floor(path.length / 2)]
        return predictionStore.getPredictionFor(null, mid.lat(), mid.lng())
      }),
    )

    // Apply via map() so the routes ref gets a new identity → reactivity fires
    // exactly once instead of per-section (avoids redraw thrashing).
    return currentRoutes.map((route, ri) => ({
      ...route,
      sections: (route.sections || []).map((sec, si) => {
        const idx = targets.findIndex((t) => t.r === ri && t.s === si)
        if (idx === -1) return sec
        const pred = predictions[idx]
        if (!pred || pred.insufficient_data || !pred.breakdown) return sec

        // Per-dim merge: keep sensor values where covered, fill missing with AI.
        // Eyes/bar are spatial-DB only (no sensor source) — fill if currently null.
        // Phase 8g: only Crowd actually goes through the LightGBM model when
        // filled — the other "fills" (lighting / amenities / eyes / bar) are
        // pure PostGIS spatial-DB queries against static infrastructure tables
        // (street_light, public_toilet, …) at the section midpoint. Same SQL,
        // different point — they're not ML predictions and shouldn't carry
        // the "AI" label or trigger the dotted visual.
        const crowdAI = !sec.crowd_covered
        const wasFullyEmpty =
          !sec.crowd_covered && !sec.light_covered && !sec.amenities_covered

        return {
          ...sec,
          crowd_score:     sec.crowd_covered     ? sec.crowd_score     : (pred.breakdown.crowd?.score          ?? 0),
          light_score:     sec.light_covered     ? sec.light_score     : (pred.breakdown.lighting?.score       ?? 0),
          amenities_score: sec.amenities_covered ? sec.amenities_score : (pred.breakdown.amenities?.score      ?? 0),
          eyes_score:      sec.eyes_score    != null ? sec.eyes_score     : (pred.breakdown.eyes_on_street?.score ?? null),
          bar_risk_score:  sec.bar_risk_score != null ? sec.bar_risk_score : (pred.breakdown.bar_risk?.score       ?? null),
          // Only override the overall score if there was zero sensor data to
          // build it from; otherwise the existing sensor-based composition is
          // still the most trustworthy summary.
          shieldwalk_score: wasFullyEmpty ? pred.comfort_score : sec.shieldwalk_score,
          // Crowd is the only dim that meaningfully has a sensor-vs-ML choice
          // — the SectionDetailPanel surfaces this with a 📡/🤖 icon.
          crowd_source:     crowdAI ? 'ai' : 'sensor',
          // ai_predicted drives the dotted line + "🤖 AI predicted" badge.
          // True iff the LightGBM crowd predictor actually kicked in.
          ai_predicted:     crowdAI,
          // Mark dims covered so SectionDetailPanel stops showing "No data".
          crowd_covered:     true,
          light_covered:     true,
          amenities_covered: true,
        }
      }),
    }))
  }

  async function refreshRouteScores() {
    if (!isNavigating.value) return
    if (!origin.value || !destination.value || !routes.value.length) return
    if (isScoreRefreshing.value) return

    isScoreRefreshing.value = true
    try {
      const prefs = usePreferencesStore()
      const o = origin.value.latLng
      const d = destination.value.latLng
      const weightParams = weightParamString(prefs.normalizedFractions)
      const url = `${API_BASE_URL}/get-customised-routes?origin=${encodeURIComponent(`${o.lat},${o.lng}`)}&destination=${encodeURIComponent(`${d.lat},${d.lng}`)}&${weightParams}`
      const resp = await fetch(url)
      const data = await resp.json().catch(() => ({}))
      if (!resp.ok || !data.routes) return
      data.routes.forEach((freshRoute, i) => {
        if (routes.value[i]) {
          routes.value[i].shieldwalk_score = freshRoute.shieldwalk_score
          routes.value[i].sections = freshRoute.sections
        }
      })
      scoreLastUpdated.value = new Date()
    } catch {
      /* silent — do not interrupt navigation */
    } finally {
      await nextTick()
      isScoreRefreshing.value = false
    }
  }

  function requestRescore() {
    if (!routes.value.length) return
    if (rescoreTimer) clearTimeout(rescoreTimer)
    rescoreTimer = setTimeout(() => {
      rescoreTimer = null
      runRescore()
    }, RESCORE_DEBOUNCE_MS)
  }

  async function runRescore() {
    if (!routes.value.length) return
    const mySeq = ++rescoreSeq
    isScoreRefreshing.value = true
    try {
      const prefs = usePreferencesStore()
      const resp = await fetch(`${API_BASE_URL}/rescore-routes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          routes: routes.value,
          weights: prefs.normalizedFractions,
        }),
      })
      const data = await resp.json().catch(() => ({}))
      if (mySeq !== rescoreSeq) return // stale response — newer request already in flight
      if (!resp.ok || !Array.isArray(data.routes)) return
      // Phase 8u — replace the whole array (instead of in-place mutation) so
      // we can sort by new score and reset selection. User's expectation:
      // change a slider → top card is the best route under the new weights.
      const updated = routes.value.map((r, i) => ({
        ...r,
        shieldwalk_score: data.routes[i]?.shieldwalk_score ?? r.shieldwalk_score,
        sections:         data.routes[i]?.sections         ?? r.sections,
      }))
      routes.value = _resortRoutesByScore(updated)
      if (!isNavigating.value) selectedRouteIndex.value = 0
      scoreLastUpdated.value = new Date()
    } catch {
      /* silent */
    } finally {
      if (mySeq === rescoreSeq) {
        await nextTick()
        isScoreRefreshing.value = false
      }
    }
  }

  function setOrigin(place) {
    origin.value = place
    routes.value = []
    selectedRouteIndex.value = 0
  }

  function setDestination(place) {
    destination.value = place
    routes.value = []
    selectedRouteIndex.value = 0
  }

  function selectRoute(index) {
    selectedRouteIndex.value = index
  }

  // Swap the route list out from under the carousel without going through
  // the Lambda. Used by the saved-route swap banner to flip between the
  // saved preview and today's live candidates.
  function setRoutes(newRoutes) {
    routes.value = Array.isArray(newRoutes) ? [...newRoutes] : []
    selectedRouteIndex.value = 0
  }

  function startNavigation() {
    // AI predictions are a planning-stage tool — exit predicted mode when the
    // user starts walking so the chip / back-arrow / banner / panel all clear
    // alongside SearchPanel hiding. Avoids stranded UI without an exit point.
    usePredictionStore().clearPrediction()
    // Clear stale "auto-adjusted" badges from previous walks.
    usePreferencesStore().acceptCurrentAutoAdjustments()
    isNavigating.value = true
    currentStepIndex.value = 0
    hasArrived.value = false
    isRerouting.value = false
  }

  function clearAllNavigation() {
    isNavigating.value = false
    isRerouting.value = false
    routes.value = []
    selectedRouteIndex.value = 0
    currentStepIndex.value = 0
    hasArrived.value = false
    badgePanelOpen.value = false
    error.value = null
    origin.value = null
    destination.value = null
  }

  function stopNavigation() {
    isNavigating.value = false
    badgePanelOpen.value = false
    currentStepIndex.value = 0
    hasArrived.value = false
  }

  function advanceStep() {
    const steps = selectedRoute.value?.steps
    if (!steps) return
    if (currentStepIndex.value < steps.length - 1) {
      currentStepIndex.value++
    }
  }

  function setArrived() {
    hasArrived.value = true
  }

  function reset() {
    origin.value = null
    destination.value = null
    routes.value = []
    selectedRouteIndex.value = 0
    error.value = null
    isNavigating.value = false
  }

  function setSelectedSection(section) {
    selectedSection.value = section
  }

  // Phase 8u Layer 2 — re-score every section in `currentRoutes` by asking
  // predict-conditions for the section midpoint at `time`. Preserves the
  // section polylines (geometry unchanged) but replaces the 5-dim scores
  // and shieldwalk_score so the map repaints with time-adjusted colours.
  async function _rescoreRoutesForTime(currentRoutes, time) {
    if (!currentRoutes || !currentRoutes.length || !time) return null
    const targets = []
    for (let r = 0; r < currentRoutes.length; r++) {
      const sections = currentRoutes[r].sections || []
      for (let s = 0; s < sections.length; s++) {
        if (!sections[s].encoded_polyline) continue
        targets.push({ r, s })
      }
    }
    if (!targets.length) return null

    await initGoogleMaps()
    const decode = window.google.maps.geometry.encoding.decodePath
    const predictionStore = usePredictionStore()

    const predictions = await Promise.all(
      targets.map(({ r, s }) => {
        const sec = currentRoutes[r].sections[s]
        const path = decode(sec.encoded_polyline)
        if (!path || path.length === 0) return Promise.resolve(null)
        const mid = path[Math.floor(path.length / 2)]
        return predictionStore.getPredictionFor(time, mid.lat(), mid.lng())
      }),
    )

    return currentRoutes.map((route, ri) => {
      const newSections = (route.sections || []).map((sec, si) => {
        const idx = targets.findIndex((t) => t.r === ri && t.s === si)
        if (idx === -1) return sec
        const pred = predictions[idx]
        if (!pred || pred.insufficient_data || !pred.breakdown) return sec
        return {
          ...sec,
          crowd_score:     pred.breakdown.crowd?.score          ?? sec.crowd_score,
          light_score:     pred.breakdown.lighting?.score       ?? sec.light_score,
          amenities_score: pred.breakdown.amenities?.score      ?? sec.amenities_score,
          eyes_score:      pred.breakdown.eyes_on_street?.score ?? sec.eyes_score,
          bar_risk_score:  pred.breakdown.bar_risk?.score       ?? sec.bar_risk_score,
          shieldwalk_score: pred.comfort_score,
          time_predicted:    true,
          ai_predicted:      true,
          crowd_source:      'ai',
          crowd_covered:     true,
          light_covered:     true,
          amenities_covered: true,
        }
      })
      const scores = newSections.map((s) => s.shieldwalk_score || 0)
      const avg = scores.length
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : route.shieldwalk_score
      return { ...route, sections: newSections, shieldwalk_score: avg }
    })
  }

  async function applyTimeOverlay(time) {
    if (!routes.value.length || !time) return
    const mySeq = ++overlaySeq
    if (!originalRoutes.value) {
      originalRoutes.value = routes.value.map((r) => ({
        ...r,
        sections: r.sections ? r.sections.map((s) => ({ ...s })) : [],
      }))
    }
    const rescored = await _rescoreRoutesForTime(originalRoutes.value, time)
    if (mySeq !== overlaySeq) return // stale
    if (rescored) {
      // Phase 8u — at time T, the highest-scoring candidate becomes #0 +
      // selected. Without the resort the user would see "same route on top
      // for every time slot" even though scoring did differ underneath.
      routes.value = _resortRoutesByScore(rescored)
      if (!isNavigating.value) selectedRouteIndex.value = 0
    }
  }

  function removeTimeOverlay() {
    overlaySeq++
    if (originalRoutes.value) {
      routes.value = originalRoutes.value
      originalRoutes.value = null
    }
  }

  function setAiAutoLoadedRoutes(flag) {
    aiAutoLoadedRoutes.value = !!flag
  }

  // Phase 8u — full AI exit. Clears prediction (chip turns inactive), removes
  // any time-overlay, and if Layer 1 silently auto-loaded the routes (user
  // never pressed "Find safe routes"), drops them too. Without that last
  // step, RouteSelector would render after AI exit with routes the user
  // never asked for — looking like the panel "popped up from underneath".
  function exitAiMode() {
    usePredictionStore().clearPrediction()
    removeTimeOverlay()
    if (aiAutoLoadedRoutes.value) {
      routes.value = []
      selectedRouteIndex.value = 0
      aiAutoLoadedRoutes.value = false
    }
  }

  return {
    origin,
    destination,
    routes,
    selectedRoute,
    selectedRouteIndex,
    selectedSection,
    isSearching,
    error,
    isNavigating,
    isRerouting,
    badgePanelOpen,
    isScoreRefreshing,
    scoreLastUpdated,
    currentStepIndex,
    currentStep,
    remainingDistance,
    remainingTime,
    hasArrived,
    userPosition,
    distanceToNextTurn,
    updateUserPosition,
    setOrigin,
    setDestination,
    setSelectedSection,
    searchRoutes,
    selectRoute,
    setRoutes,
    startNavigation,
    stopNavigation,
    advanceStep,
    setArrived,
    reset,
    clearAllNavigation,
    refreshRouteScores,
    requestRescore,
    applyTimeOverlay,
    removeTimeOverlay,
    setAiAutoLoadedRoutes,
    exitAiMode,
  }
})
