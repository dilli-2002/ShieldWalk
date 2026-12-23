<script setup>
import { computed } from 'vue'
import { useMapStore } from '@/stores/map'
import { truncateInstruction } from '@/utils/navigation'

const mapStore = useMapStore()

const MANEUVER_ICONS = {
  'turn-left':         '←',
  'turn-slight-left':  '↖',
  'turn-sharp-left':   '⬅',
  'turn-right':        '→',
  'turn-slight-right': '↗',
  'turn-sharp-right':  '➡',
  'uturn-left':        '↩',
  'uturn-right':       '↪',
  'roundabout-left':   '↺',
  'roundabout-right':  '↻',
  'straight':          '↑',
  'ramp-left':         '↖',
  'ramp-right':        '↗',
  'merge':             '↑',
  'fork-left':         '↖',
  'fork-right':        '↗',
}

function maneuverIcon(maneuver) {
  return MANEUVER_ICONS[maneuver] || '↑'
}

function stripHtml(html) {
  return (html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

const instruction = computed(() => truncateInstruction(stripHtml(mapStore.currentStep?.instruction)))
const icon = computed(() => maneuverIcon(mapStore.currentStep?.maneuver))
const remaining = computed(() => mapStore.remainingDistance || '')
const timeRemaining = computed(() => mapStore.remainingTime || '')

const distanceToTurn = computed(() => {
  const live = mapStore.distanceToNextTurn
  if (live != null) {
    if (live >= 1000) return `${(live / 1000).toFixed(1)} km`
    return `${Math.round(live)} m`
  }
  return mapStore.currentStep?.distance_text || ''
})

const turnSoon = computed(() => {
  const live = mapStore.distanceToNextTurn
  return live != null && live <= 10
})
</script>

<template>
  <div v-if="mapStore.isNavigating && !mapStore.hasArrived" class="nav-panel" :class="{ 'turn-soon': turnSoon }">
    <template v-if="mapStore.currentStep">
      <div class="nav-turn">
        <div class="turn-icon">{{ icon }}</div>
        <div class="turn-detail">
          <div class="turn-instruction">{{ instruction }}</div>
          <div v-if="turnSoon" class="turn-distance turn-now">Turn now!</div>
          <div v-else-if="distanceToTurn" class="turn-distance">In {{ distanceToTurn }}</div>
        </div>
      </div>
      <div v-if="remaining" class="nav-remaining">
        <span class="remaining-value">{{ remaining }}</span>
        <span v-if="timeRemaining" class="remaining-time">{{ timeRemaining }}</span>
      </div>
    </template>
    <template v-else>
      <div class="nav-turn">
        <div class="turn-icon">↑</div>
        <div class="turn-detail">
          <div class="turn-instruction">Follow the route</div>
        </div>
      </div>
      <div v-if="mapStore.selectedRoute" class="nav-remaining">
        <span class="remaining-value">{{ mapStore.selectedRoute.distance_text }}</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.nav-panel {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 250;
  padding: 12px 16px;
  padding-top: calc(env(safe-area-inset-top, 0px) + 12px);
  background: #1a1a2e;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
}

.nav-turn {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.turn-icon {
  font-size: 32px;
  line-height: 1;
  flex-shrink: 0;
  color: #4fc3f7;
  width: 40px;
  text-align: center;
}

.turn-detail {
  min-width: 0;
}

.turn-instruction {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 600;
  color: #ffffff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.turn-distance {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  color: #90caf9;
  margin-top: 2px;
}

.turn-now {
  color: #ffab00;
  font-weight: 700;
  font-size: 14px;
}

.nav-panel.turn-soon {
  background: #1b5e20;
  transition: background 0.3s ease;
}

.nav-remaining {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}

.remaining-value {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.2;
}

.remaining-time {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: #90caf9;
  margin-top: 2px;
  text-align: right;
}
</style>
