<script setup>
defineProps({
  distanceM: {
    type: Number,
    required: true,
  },
  isReturning: {
    type: Boolean,
    default: false,
  },
  returnEta: {
    type: Number,
    default: null,
  },
  isMinimized: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['dismiss', 'get-back-on-route', 'new-route', 'minimize', 'expand'])

function onBackOnRoute() {
  emit('get-back-on-route')
  emit('minimize')
}

function onNewRoute() {
  emit('new-route')
  emit('minimize')
}

function formatDistance(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`
  return `${Math.round(m)} m`
}

function formatEta(seconds) {
  if (!seconds) return ''
  const mins = Math.ceil(seconds / 60)
  return mins <= 1 ? 'less than a minute' : `${mins} min walk`
}
</script>

<template>
  <button
    v-if="isMinimized"
    class="banner-pill"
    role="alert"
    aria-live="polite"
    aria-label="Show off-route options"
    @click="emit('expand')"
  >
    <span class="pill-icon" aria-hidden="true">{{ isReturning ? '\u{1F9ED}' : '⚠' }}</span>
    <span class="pill-text">{{ isReturning ? 'Returning to route' : 'Off your route' }}</span>
    <span class="pill-chevron" aria-hidden="true">›</span>
  </button>
  <div v-else class="deviation-banner" role="alert" aria-live="assertive">
    <div class="banner-top">
      <span class="banner-icon" aria-hidden="true">{{ isReturning ? '\u{1F9ED}' : '⚠' }}</span>
      <div class="banner-text">
        <span class="banner-title">{{ isReturning ? 'Returning to route' : 'Off your route' }}</span>
        <span class="banner-subtitle">
          {{ isReturning ? (returnEta ? formatEta(returnEta) + ' to rejoin' : 'Head to the dashed line') : formatDistance(distanceM) + ' from your path' }}
        </span>
      </div>
      <button v-if="!isReturning" class="btn-dismiss" aria-label="Dismiss" @click="emit('dismiss')">&#x2715;</button>
    </div>
    <div class="banner-actions">
      <button v-if="!isReturning" class="btn-primary" @click="onBackOnRoute">Back on route</button>
      <button class="btn-secondary" @click="onNewRoute">New route</button>
    </div>
  </div>
</template>

<style scoped>
.deviation-banner {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 260;
  padding: 10px 12px 12px;
  padding-top: calc(env(safe-area-inset-top, 0px) + 10px);
  background: #7c2d12;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
}

.banner-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.banner-icon {
  font-size: 22px;
  line-height: 1;
  flex-shrink: 0;
  color: #fbbf24;
}

.banner-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.banner-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 700;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.banner-subtitle {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: #fca5a5;
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.banner-actions {
  display: flex;
  align-items: stretch;
  gap: 8px;
}

.btn-primary {
  flex: 1;
  height: 38px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: var(--sw-app-surface);
  color: #7c2d12;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
  -webkit-tap-highlight-color: transparent;
}

.btn-primary:active {
  opacity: 0.85;
}

.btn-secondary {
  flex: 1;
  height: 38px;
  padding: 0 12px;
  border: 1.5px solid rgba(255, 255, 255, 0.5);
  border-radius: 8px;
  background: transparent;
  color: #ffffff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  -webkit-tap-highlight-color: transparent;
}

.btn-secondary:active {
  opacity: 0.85;
}

.btn-dismiss {
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.15);
  color: #ffffff;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  -webkit-tap-highlight-color: transparent;
}

.btn-dismiss:active {
  opacity: 0.8;
}

.banner-pill {
  position: absolute;
  top: calc(env(safe-area-inset-top, 0px) + 10px);
  left: 50%;
  transform: translateX(-50%);
  z-index: 260;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 14px;
  border: none;
  border-radius: 18px;
  background: #7c2d12;
  color: #ffffff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.banner-pill:active {
  opacity: 0.9;
}

.pill-icon {
  font-size: 15px;
  line-height: 1;
  color: #fbbf24;
}

.pill-text {
  font-family: 'Plus Jakarta Sans', sans-serif;
}

.pill-chevron {
  font-size: 18px;
  line-height: 1;
  font-weight: 700;
  color: rgba(255, 255, 255, 0.7);
  margin-left: 2px;
}
</style>
