<script setup>
import { useCompanionStore } from '@/stores/companion'

const companionStore = useCompanionStore()

function dismiss() {
  companionStore.setShowEmergency(false)
}
</script>

<template>
  <Transition name="emergency-fade">
    <div
      v-if="companionStore.showEmergency"
      class="emergency-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-label="Emergency information"
    >
      <!-- Dismiss button -->
      <button
        class="emergency-overlay__close"
        type="button"
        aria-label="Dismiss emergency screen"
        @click="dismiss"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
        </svg>
      </button>

      <!-- Centred content -->
      <div class="emergency-overlay__body">
        <span class="emergency-overlay__icon" aria-hidden="true">🚨</span>

        <p class="emergency-overlay__heading">EMERGENCY</p>

        <p class="emergency-overlay__sub">If you are in danger, call:</p>

        <p class="emergency-overlay__number" aria-label="Triple zero">000</p>

        <p class="emergency-overlay__reassurance">Stay calm. Help is available.</p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.emergency-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: #e53e3e;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.emergency-overlay__close {
  position: absolute;
  top: max(16px, env(safe-area-inset-top, 16px));
  right: 16px;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s;
}

.emergency-overlay__close:active {
  background: rgba(255, 255, 255, 0.35);
}

.emergency-overlay__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  text-align: center;
  max-width: 340px;
  width: 100%;
}

.emergency-overlay__icon {
  font-size: 72px;
  line-height: 1;
}

.emergency-overlay__heading {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 38px;
  font-weight: 800;
  color: #fff;
  letter-spacing: 0.06em;
  line-height: 1;
  margin: 0;
}

.emergency-overlay__sub {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.92);
  margin: 0;
}

.emergency-overlay__number {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 80px;
  font-weight: 800;
  color: #fff;
  letter-spacing: 0.08em;
  line-height: 1;
  margin: 0;
  /* Not a link — purely display */
}

.emergency-overlay__reassurance {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.85);
  margin: 0;
}

/* Fade-in */
.emergency-fade-enter-active {
  transition: opacity 0.25s ease;
}
.emergency-fade-leave-active {
  transition: opacity 0.2s ease;
}
.emergency-fade-enter-from,
.emergency-fade-leave-to {
  opacity: 0;
}
</style>
