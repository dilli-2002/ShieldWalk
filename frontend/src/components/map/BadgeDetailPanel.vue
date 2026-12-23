<script setup>
import { computed } from 'vue'
import { activitySummary } from '@/composables/useDirectionalSensors'

const props = defineProps({
  direction: { type: String, required: true },
  level: { type: String, required: true },
  color: { type: String, required: true },
  distanceM: { type: Number, default: null },
  sensor: { type: Object, required: true },
})

const emit = defineEmits(['dismiss'])

const DIRECTION_LABELS = { N: 'North', S: 'South', E: 'East', W: 'West' }

const directionLabel = computed(() => DIRECTION_LABELS[props.direction] ?? props.direction)
const summary = computed(() => activitySummary(props.level))
const locationName = computed(() => props.sensor.sensor_description || 'Nearby sensor')
const count = computed(() => props.sensor.total_of_directions ?? 0)

function formatTimestamp(dt) {
  if (!dt) return 'Not available'
  const date = new Date(dt)
  if (isNaN(date.getTime())) return 'Not available'
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000)
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin} min ago`
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

const timestamp = computed(() => formatTimestamp(props.sensor.sensing_datetime))
</script>

<template>
  <div
    class="panel-backdrop"
    data-testid="badge-panel-backdrop"
    @click.self="emit('dismiss')"
  >
    <div
      class="panel"
      role="dialog"
      aria-modal="true"
      :aria-label="`${directionLabel} sensor details`"
      data-testid="badge-detail-panel"
    >
      <div class="panel__handle" />

      <div class="panel__header" :style="{ borderTopColor: color }">
        <div class="panel__dir-chip" :style="{ background: color }" aria-hidden="true">
          {{ direction }}
        </div>
        <div class="panel__title-group">
          <span class="panel__direction">{{ directionLabel }}</span>
          <span class="panel__level" :style="{ color }">{{ level }}</span>
        </div>
        <button
          class="panel__close"
          aria-label="Dismiss panel"
          data-testid="badge-panel-close"
          @click="emit('dismiss')"
        >
          ✕
        </button>
      </div>

      <div class="panel__body">
        <div class="panel__row">
          <span class="panel__label">Location</span>
          <span class="panel__value" data-testid="panel-location">{{ locationName }}</span>
        </div>
        <div class="panel__row">
          <span class="panel__label">Pedestrians (past hour)</span>
          <span class="panel__value" data-testid="panel-count">{{ count }}</span>
        </div>
        <div class="panel__row">
          <span class="panel__label">Recorded</span>
          <span class="panel__value" data-testid="panel-timestamp">{{ timestamp }}</span>
        </div>

        <p class="panel__summary" data-testid="panel-summary">{{ summary }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.panel-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.25);
  z-index: 500;
  pointer-events: auto;
  display: flex;
  align-items: flex-end;
}

.panel {
  width: 100%;
  background: var(--sw-app-surface);
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.18);
  overflow: hidden;
  /* Slide up animation handled by parent Transition */
}

.panel__handle {
  width: 36px;
  height: 4px;
  background: #d1d5db;
  border-radius: 2px;
  margin: 10px auto 0;
}

.panel__header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px 12px;
  border-top: 3px solid transparent;
}

.panel__dir-chip {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 700;
  color: #ffffff;
  flex-shrink: 0;
}

.panel__title-group {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}

.panel__direction {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

.panel__level {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
}

.panel__close {
  background: #f3f4f6;
  border: none;
  border-radius: 50%;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: #6b7280;
  cursor: pointer;
  flex-shrink: 0;
  line-height: 1;
}

.panel__body {
  padding: 0 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.panel__row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 0;
  border-bottom: 1px solid #f3f4f6;
}

.panel__label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
  color: #9ca3af;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  flex-shrink: 0;
}

.panel__value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  color: var(--sw-app-ink);
  text-align: right;
  word-break: break-word;
}

.panel__summary {
  margin: 4px 0 0;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  line-height: 1.5;
  color: var(--sw-app-ink-sub);
  background: #f9fafb;
  border-radius: 10px;
  padding: 12px 14px;
  border: none;
}
</style>
