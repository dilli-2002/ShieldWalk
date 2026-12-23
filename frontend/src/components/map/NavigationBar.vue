<script setup>
import { useMapStore } from '@/stores/map'

const mapStore = useMapStore()

// Parent (MapScreen) handles the share session and ending navigation
// because those actions need to coordinate with the sharing dialog.
const emit = defineEmits(['open-share', 'end-navigation'])

defineProps({
  // Whether the sharing session is currently active (colours the Share button)
  isShareActive: { type: Boolean, default: false },
  // Whether the stop-share API call is in flight (disables the End button)
  isStoppingShare: { type: Boolean, default: false },
})

function scoreColor(score) {
  const s = Number(score)
  if (s >= 80) return '#34A853'
  if (s >= 50) return '#FBBC04'
  return '#EA4335'
}
</script>

<template>
  <div v-if="mapStore.isNavigating && !mapStore.badgePanelOpen" class="nav-bar">
    <div class="nav-bar-inner">
      <div class="nav-status">
        <span class="nav-dot"></span>
        <span class="nav-label">Walking navigation</span>
      </div>

      <div class="nav-score">
        <span v-if="mapStore.isScoreRefreshing" class="score-spinner"></span>
        <template v-else-if="mapStore.selectedRoute">
          <span
            class="score-badge"
            :style="{ background: scoreColor(mapStore.selectedRoute.shieldwalk_score) }"
          >
            {{ Math.round(mapStore.selectedRoute.shieldwalk_score) }}
          </span>
        </template>
      </div>

      <button
        type="button"
        class="nav-share-btn"
        :class="{ 'is-active': isShareActive }"
        @click="emit('open-share')"
      >
        {{ isShareActive ? 'Sharing' : 'Share' }}
      </button>

      <button
        type="button"
        class="nav-end-btn"
        :disabled="isStoppingShare"
        @click="emit('end-navigation')"
      >
        End
      </button>
    </div>
  </div>
</template>

<style scoped>
.nav-bar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 250;
  padding: 12px 16px calc(env(safe-area-inset-bottom, 8px) + 12px);
  background: linear-gradient(to top, rgba(255, 255, 255, 0.98) 80%, rgba(255, 255, 255, 0));
  pointer-events: none;
}

.nav-bar-inner {
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  background: var(--sw-app-surface);
  border-radius: 16px;
  border: 1px solid var(--sw-app-border);
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.18);
  color: var(--sw-app-ink);
}

.nav-status {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.nav-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #34a853;
  flex-shrink: 0;
  animation: pulse 1.5s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
}

.nav-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--sw-app-ink);
}

.nav-score {
  display: flex;
  align-items: center;
  margin-left: auto;
  margin-right: 10px;
  min-width: 36px;
  justify-content: center;
}

.score-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 36px;
  height: 28px;
  padding: 0 8px;
  border-radius: 8px;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.3px;
}

.score-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid rgba(194, 24, 91, 0.15);
  border-top-color: var(--sw-rose, #c2185b);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.nav-share-btn {
  flex-shrink: 0;
  height: 40px;
  padding: 0 16px;
  border: 1px solid var(--sw-app-border-strong);
  border-radius: 10px;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.nav-share-btn.is-active {
  background: color-mix(in srgb, var(--sw-app-success) 18%, var(--sw-app-surface));
  border-color: var(--sw-app-success);
  color: var(--sw-app-success);
}

.nav-end-btn {
  flex-shrink: 0;
  height: 40px;
  padding: 0 18px;
  border: none;
  border-radius: 10px;
  background: #ea4335;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.nav-end-btn:active {
  opacity: 0.92;
}

.nav-end-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
