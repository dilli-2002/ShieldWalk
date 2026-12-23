import { ref, computed, watch } from 'vue'
import { defineStore } from 'pinia'

const STORAGE_KEY = 'shieldwalk.reflections.v1'
const MAX_HISTORY = 50
const RECENT_WINDOW = 5

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export const useReflectionStore = defineStore('reflection', () => {
  const reflections = ref(loadFromStorage())

  const recentReflections = computed(() =>
    reflections.value.slice(-RECENT_WINDOW),
  )

  function submit(reflection) {
    const entry = {
      rating: reflection.rating,
      worst_segment_idx: reflection.worst_segment_idx ?? null,
      factor_tag: reflection.factor_tag,
      weights_snapshot: reflection.weights_snapshot ?? null,
      completed_at: reflection.completed_at || new Date().toISOString(),
    }
    const next = [...reflections.value, entry]
    if (next.length > MAX_HISTORY) next.splice(0, next.length - MAX_HISTORY)
    reflections.value = next
    return entry
  }

  function clearAll() {
    reflections.value = []
  }

  watch(
    reflections,
    (list) => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
      } catch {
        /* storage unavailable — silent */
      }
    },
    { deep: true },
  )

  return {
    reflections,
    recentReflections,
    submit,
    clearAll,
  }
})
