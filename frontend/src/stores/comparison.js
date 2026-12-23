import { ref, computed } from 'vue'
import { defineStore } from 'pinia'

// Saved-route swap banner state.
//
// MapScreen.hydrateSavedRouteIfRequested() drives this store after the
// Lambda returns. The Lambda re-scores the user's saved polyline under
// today's conditions in the same call as today's best routes, so we get
// both numbers from one request.
//
// Activation rule (decided in MapScreen, not here): the saved path and
// today's best path differ ≥20% in route overlap AND today's best has a
// higher shieldwalk_score than the saved route. Otherwise MapScreen
// falls back to the "is still today's best route" affirmation toast.
//
// While the banner is active, MapScreen sets mapStore.routes to either
// [savedRoute] (when `showing === 'saved'`) or todaysLiveRoutes (when
// `showing === 'best'`), so the carousel/preview reflects the swap.

export const useComparisonStore = defineStore('comparison', () => {
  const isActive = ref(false)
  const savedRouteId = ref(null)
  const savedRouteName = ref('')
  const savedRoute = ref(null)
  const todaysLiveRoutes = ref([])
  const showing = ref('saved')

  const bestRoute = computed(() => todaysLiveRoutes.value?.[0] ?? null)

  // Relative improvement in shieldwalk_score (0–100 scale) of today's best
  // over the saved route. Returns null when either score is missing or
  // when best is not actually better — the banner stays hidden in those
  // cases, so the user only sees "switch" when there's something to gain.
  const comfortDeltaPercent = computed(() => {
    const saved = savedRoute.value?.shieldwalk_score
    const best = bestRoute.value?.shieldwalk_score
    if (saved == null || best == null) return null
    if (saved <= 0) return null
    if (best <= saved) return null
    return Math.round(((best - saved) / saved) * 100)
  })

  const showSwapBanner = computed(
    () => isActive.value && comfortDeltaPercent.value != null,
  )

  function activate({
    savedRouteId: id,
    savedRouteName: name,
    savedRoute: saved,
    todaysLiveRoutes: live,
  }) {
    if (!saved || !Array.isArray(live) || !live.length) {
      reset()
      return
    }
    isActive.value = true
    savedRouteId.value = id || null
    savedRouteName.value = name || ''
    savedRoute.value = saved
    todaysLiveRoutes.value = live
    showing.value = 'saved'
  }

  function swapToBest() {
    if (!isActive.value || !todaysLiveRoutes.value.length) return
    showing.value = 'best'
  }

  function undoSwap() {
    if (!isActive.value || !savedRoute.value) return
    showing.value = 'saved'
  }

  function reset() {
    isActive.value = false
    savedRouteId.value = null
    savedRouteName.value = ''
    savedRoute.value = null
    todaysLiveRoutes.value = []
    showing.value = 'saved'
  }

  return {
    isActive,
    savedRouteId,
    savedRouteName,
    savedRoute,
    todaysLiveRoutes,
    showing,
    bestRoute,
    comfortDeltaPercent,
    showSwapBanner,
    activate,
    swapToBest,
    undoSwap,
    reset,
  }
})
