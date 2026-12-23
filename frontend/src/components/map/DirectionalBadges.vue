<script setup>
import { ref, computed } from 'vue'
import { useMapStore } from '@/stores/map'
import { useSensorStore } from '@/stores/sensor'
import { useDirectionalSensors } from '@/composables/useDirectionalSensors'
import { useMovementGatedPosition } from '@/composables/useMovementGatedPosition'
import BadgeDetailPanel from './BadgeDetailPanel.vue'

const mapStore = useMapStore()
const sensorStore = useSensorStore()

const DIRECTIONS = ['N', 'S', 'E', 'W']

const gatedPosition = useMovementGatedPosition(
  computed(() => mapStore.userPosition),
  computed(() => mapStore.isNavigating),
)
const directionalSensors = useDirectionalSensors(gatedPosition, computed(() => sensorStore.sensors))

const selectedDir = ref(null)

function openPanel(dir) {
  if (directionalSensors.value[dir]) {
    selectedDir.value = dir
    mapStore.badgePanelOpen = true
  }
}

function closePanel() {
  selectedDir.value = null
  mapStore.badgePanelOpen = false
}

const selectedSensorData = computed(() =>
  selectedDir.value ? directionalSensors.value[selectedDir.value] : null,
)
</script>

<template>
  <!-- Only shown during active navigation, once GPS position is available.
       Each compass-direction badge only renders when there's an actual
       nearby sensor for that direction — showing "None" labels in the four
       cardinal positions just clutters the map and confuses users (a
       common report when walking outside the City of Melbourne sensor
       coverage area). -->
  <div
    v-if="mapStore.isNavigating && mapStore.userPosition"
    class="dir-badges"
    aria-label="Pedestrian activity in each direction"
  >
    <template v-for="dir in DIRECTIONS" :key="dir">
      <div
        v-if="directionalSensors[dir]"
        class="dir-badge"
        :class="`dir-badge--${dir.toLowerCase()}`"
        :style="{ borderTopColor: directionalSensors[dir].color }"
        :aria-label="`${dir}: ${directionalSensors[dir].level}`"
        role="button"
        tabindex="0"
        @click="openPanel(dir)"
        @keydown.enter="openPanel(dir)"
        @keydown.space.prevent="openPanel(dir)"
      >
        <span class="dir-badge__letter">{{ dir }}</span>
        <span
          class="dir-badge__level"
          :style="{ color: directionalSensors[dir].color }"
        >{{ directionalSensors[dir].level }}</span>
      </div>
    </template>
  </div>

  <!-- Teleported to body so it stacks above NavigationBar (z-index 250) and LayersSheet (z-index 290+) -->
  <Teleport to="body">
    <Transition name="panel-slide">
      <BadgeDetailPanel
        v-if="selectedDir && selectedSensorData"
        :direction="selectedDir"
        :level="selectedSensorData.level"
        :color="selectedSensorData.color"
        :distance-m="selectedSensorData.distanceM"
        :sensor="selectedSensorData.sensor"
        @dismiss="closePanel"
      />
    </Transition>
  </Teleport>
</template>

<style scoped>
.dir-badges {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 180;
}

.dir-badge {
  position: absolute;
  pointer-events: auto;
  background: color-mix(in srgb, var(--sw-app-surface) 96%, transparent);
  color: var(--sw-app-ink);
  border-radius: 10px;
  border-top: 3px solid var(--sw-app-border-strong);
  border-bottom: 1px solid var(--sw-app-border);
  border-left: 1px solid var(--sw-app-border);
  border-right: 1px solid var(--sw-app-border);
  padding: 6px 10px;
  min-width: 52px;
  text-align: center;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  cursor: pointer;
}

.dir-badge--n {
  top: calc(env(safe-area-inset-top, 0px) + 84px);
  left: 50%;
  transform: translateX(-50%);
}

.dir-badge--s {
  bottom: calc(env(safe-area-inset-bottom, 0px) + 108px);
  left: 50%;
  transform: translateX(-50%);
}

.dir-badge--e {
  top: 50%;
  right: 16px;
  transform: translateY(-50%);
}

.dir-badge--w {
  top: 50%;
  left: 16px;
  transform: translateY(-50%);
}

.dir-badge__letter {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 700;
  color: var(--sw-app-ink-sub);
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.dir-badge__level {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
}
</style>

<!-- Panel slide-up is in global scope (not scoped) because the panel is teleported to body -->
<style>
.panel-slide-enter-active,
.panel-slide-leave-active {
  transition: transform 0.28s cubic-bezier(0.32, 0.72, 0, 1);
}

.panel-slide-enter-from,
.panel-slide-leave-to {
  transform: translateY(100%);
}
</style>
