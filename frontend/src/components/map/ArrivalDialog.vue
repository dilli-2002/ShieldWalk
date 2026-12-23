<script setup>
import { ref, watch } from 'vue'
import { useMapStore } from '@/stores/map'
import { useReflectionStore } from '@/stores/reflection'
import { usePreferencesStore } from '@/stores/preferences'
import { useWeightLearner } from '@/composables/useWeightLearner'
import ReflectionSheet from './ReflectionSheet.vue'

const mapStore = useMapStore()
const reflectionStore = useReflectionStore()
const prefs = usePreferencesStore()
const learner = useWeightLearner()

const visible = ref(false)
const reflectionOpen = ref(false)

// Show the dialog the moment the store marks the user as arrived.
watch(
  () => mapStore.hasArrived,
  (arrived) => {
    if (arrived) visible.value = true
  },
)

function dismiss() {
  visible.value = false
  // Chain the reflection sheet so it opens right after the user taps Done.
  reflectionOpen.value = true
}

function onReflectionSubmit(payload) {
  reflectionStore.submit({
    ...payload,
    weights_snapshot: { ...prefs.weights },
  })
  learner.applyLatestReflection()
  reflectionOpen.value = false
  mapStore.stopNavigation()
}

function onReflectionDismiss() {
  reflectionOpen.value = false
  mapStore.stopNavigation()
}
</script>

<template>
  <Transition name="dialog-fade">
    <div v-if="visible" class="arrival-overlay" @click.self="dismiss">
      <div class="arrival-dialog">
        <div class="arrival-icon" aria-hidden="true">&#x1F389;</div>
        <div class="arrival-title">You've arrived!</div>
        <div class="arrival-body">You have reached your destination.</div>
        <button class="arrival-btn" @click="dismiss">Done</button>
      </div>
    </div>
  </Transition>

  <ReflectionSheet
    :open="reflectionOpen"
    @submit="onReflectionSubmit"
    @dismiss="onReflectionDismiss"
  />
</template>

<style scoped>
.arrival-overlay {
  position: absolute;
  inset: 0;
  z-index: 1000;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.arrival-dialog {
  background: var(--sw-app-surface);
  border-radius: 20px;
  padding: 32px 28px 24px;
  max-width: 320px;
  width: 100%;
  text-align: center;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.2);
}

.arrival-icon {
  font-size: 48px;
  margin-bottom: 12px;
}

.arrival-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 22px;
  font-weight: 700;
  color: var(--sw-app-ink);
  margin-bottom: 8px;
}

.arrival-body {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  color: #555;
  margin-bottom: 24px;
}

.arrival-btn {
  width: 100%;
  height: 48px;
  border: none;
  border-radius: 12px;
  background: #34a853;
  color: #fff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.arrival-btn:active {
  opacity: 0.9;
}

.dialog-fade-enter-active,
.dialog-fade-leave-active {
  transition: opacity 0.25s ease;
}

.dialog-fade-enter-from,
.dialog-fade-leave-to {
  opacity: 0;
}

</style>
