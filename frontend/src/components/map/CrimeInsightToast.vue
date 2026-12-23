<script setup>
import { computed } from 'vue'
import { useCrimeInsightStore } from '@/stores/crimeInsight'

const store = useCrimeInsightStore()

const insight = computed(() => store.activeToast)
const isApproximate = computed(
  () => insight.value && insight.value.match_confidence !== 'exact',
)

const CATEGORY_BADGE = {
  trend: 'Trending',
  distinctive: 'Distinctive',
  rank_high: 'High',
  rank_above: 'Above average',
  reassurance: 'Below average',
  fallback: null,
}
const categoryBadge = computed(() => {
  const c = insight.value?.headline_category
  return c ? CATEGORY_BADGE[c] : null
})

function onTap() {
  if (!insight.value) return
  store.openSheet(insight.value)
}

function onClose(e) {
  e.stopPropagation()
  store.dismissToast()
}
</script>

<template>
  <Transition name="crime-toast-fade">
    <button
      v-if="insight"
      type="button"
      class="crime-toast"
      :aria-label="`Crime insight for ${insight.suburb}. Tap for breakdown.`"
      @click="onTap"
    >
      <div class="crime-toast-row">
        <div class="crime-toast-title">
          {{ insight.suburb }}
          <span v-if="categoryBadge" class="crime-toast-badge">{{ categoryBadge }}</span>
          <span v-if="isApproximate" class="crime-toast-badge crime-toast-badge-mute">approximate</span>
        </div>
        <span class="crime-toast-close" aria-label="Dismiss" @click="onClose">×</span>
      </div>
      <div class="crime-toast-body">{{ insight.display_sentence }}</div>
      <div class="crime-toast-hint">Tap for breakdown</div>
    </button>
  </Transition>
</template>

<style scoped>
.crime-toast {
  position: fixed;
  top: max(12px, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  width: min(92vw, 420px);
  background: #1f2937;
  color: #f9fafb;
  border: none;
  border-radius: 14px;
  padding: 12px 14px;
  text-align: left;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
  z-index: 1200;
  cursor: pointer;
  font-family: inherit;
  min-height: 44px;
}
.crime-toast-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.crime-toast-title {
  font-weight: 600;
  font-size: 15px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.crime-toast-badge {
  background: #f59e0b;
  color: #1f2937;
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 999px;
  text-transform: uppercase;
}
.crime-toast-badge-mute {
  background: #6b7280;
  color: #f3f4f6;
}
.crime-toast-close {
  font-size: 22px;
  line-height: 1;
  padding: 0 4px;
  color: #d1d5db;
  cursor: pointer;
}
.crime-toast-body {
  margin-top: 6px;
  font-size: 13.5px;
  line-height: 1.4;
  color: #e5e7eb;
}
.crime-toast-hint {
  margin-top: 6px;
  font-size: 11px;
  color: #9ca3af;
}
.crime-toast-fade-enter-active,
.crime-toast-fade-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
}
.crime-toast-fade-enter-from,
.crime-toast-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}
</style>
