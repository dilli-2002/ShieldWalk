import { ref, watch } from 'vue'
import { haversineM } from './useDirectionalSensors'

const MOVEMENT_THRESHOLD_M = 30

// Only propagates position updates when the user moves 30m or more, so the
// directional badges don't recalculate on every GPS tick during navigation.
export function useMovementGatedPosition(rawPosition, isActive) {
  const gatedPosition = ref(null)
  const lastCalcPosition = ref(null)

  watch(
    [rawPosition, isActive],
    ([pos, active]) => {
      if (!active || !pos) return
      if (!lastCalcPosition.value) {
        lastCalcPosition.value = pos
        gatedPosition.value = pos
        return
      }
      const dist = haversineM(
        lastCalcPosition.value.lat,
        lastCalcPosition.value.lng,
        pos.lat,
        pos.lng,
      )
      if (dist >= MOVEMENT_THRESHOLD_M) {
        lastCalcPosition.value = pos
        gatedPosition.value = pos
      }
    },
    { immediate: true },
  )

  return gatedPosition
}
