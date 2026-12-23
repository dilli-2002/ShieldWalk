<script setup>
import { useCompanionStore } from '@/stores/companion'
import { useCompanion } from '@/composables/useCompanion'

const store = useCompanionStore()
const { startListening, stopListening } = useCompanion()

function onTap() {
  if (store.isListening) {
    stopListening()
  } else if (!store.isProcessing) {
    startListening()
  }
}
</script>

<template>
  <!-- Whisper mode toggle — sits above the main mic button -->
  <button
    class="whisper-btn"
    type="button"
    :aria-label="store.isWhisperMode ? 'Whisper mode on — tap to enable audio' : 'Tap to enable whisper mode'"
    :title="store.isWhisperMode ? 'Audio off (whisper mode)' : 'Audio on'"
    @click="store.toggleWhisperMode()"
  >
    <span aria-hidden="true">{{ store.isWhisperMode ? '🔇' : '🔊' }}</span>
  </button>

  <!-- Main mic button -->
  <button
    class="companion-btn"
    :class="{
      'companion-btn--listening': store.isListening,
      'companion-btn--processing': store.isProcessing,
    }"
    type="button"
    :aria-label="store.isListening ? 'Stop listening' : 'Start voice companion'"
    :disabled="store.isProcessing"
    @click="onTap"
  >
    <!-- Animated pulse ring while listening -->
    <span v-if="store.isListening" class="companion-btn__pulse" aria-hidden="true" />

    <!-- Spinner while processing -->
    <span v-if="store.isProcessing" class="companion-btn__spinner" aria-hidden="true" />

    <!-- Waveform bars icon — animates when listening -->
    <svg
      v-else
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect class="btn-wave-bar" x="2"  y="9" width="2" height="6"  rx="1"/>
      <rect class="btn-wave-bar" x="6"  y="5" width="2" height="14" rx="1"/>
      <rect class="btn-wave-bar" x="10" y="3" width="2" height="18" rx="1"/>
      <rect class="btn-wave-bar" x="14" y="5" width="2" height="14" rx="1"/>
      <rect class="btn-wave-bar" x="18" y="9" width="2" height="6"  rx="1"/>
    </svg>
  </button>
</template>

<style scoped>
/* Whisper mode toggle — small pill above the mic button */
.whisper-btn {
  position: fixed;
  top: 315px;
  left: 19px;
  z-index: 210;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1.5px solid var(--sw-app-border, rgba(47, 42, 85, 0.12));
  background: var(--sw-app-surface, #fbf2e8);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  font-size: 17px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, box-shadow 0.15s;
}

.whisper-btn:active {
  background: var(--sw-brand-soft, #f5dedf);
}

/* Main mic button */
.companion-btn {
  position: fixed;
  top: 370px;
  left: 16px;
  z-index: 210;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  border: none;
  background: var(--sw-brand, #e2898f);
  color: #1a1a1a;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 4px 18px rgba(226, 137, 143, 0.5);
  transition:
    background-color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.15s ease;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  outline: none;
}

.companion-btn:active:not(:disabled) {
  transform: scale(0.91);
}

.companion-btn:disabled {
  cursor: default;
}

.companion-btn--listening {
  background: var(--sw-brand-strong, #c56f7a);
  box-shadow: 0 4px 22px rgba(197, 111, 122, 0.65);
}

/* Pulse ring — expands outward and fades while listening */
.companion-btn__pulse {
  position: absolute;
  inset: -6px;
  border-radius: 50%;
  border: 3px solid var(--sw-brand, #e2898f);
  animation: companion-pulse 1.5s ease-out infinite;
  pointer-events: none;
}

@keyframes companion-pulse {
  0%   { transform: scale(1);    opacity: 0.85; }
  100% { transform: scale(1.7);  opacity: 0; }
}

/* Spinner — rotating ring while processing */
.companion-btn__spinner {
  width: 26px;
  height: 26px;
  border: 3px solid rgba(255, 255, 255, 0.3);
  border-top-color: #fff;
  border-radius: 50%;
  animation: companion-spin 0.75s linear infinite;
}

@keyframes companion-spin {
  to { transform: rotate(360deg); }
}

/* Waveform bars animate when listening */
.companion-btn--listening .btn-wave-bar {
  transform-origin: bottom center;
  animation: btn-wave 0.6s ease-in-out infinite alternate;
}

.companion-btn--listening .btn-wave-bar:nth-child(1) { animation-delay: 0s; }
.companion-btn--listening .btn-wave-bar:nth-child(2) { animation-delay: 0.1s; }
.companion-btn--listening .btn-wave-bar:nth-child(3) { animation-delay: 0.2s; }
.companion-btn--listening .btn-wave-bar:nth-child(4) { animation-delay: 0.1s; }
.companion-btn--listening .btn-wave-bar:nth-child(5) { animation-delay: 0s; }

@keyframes btn-wave {
  from { transform: scaleY(0.35); opacity: 0.65; }
  to   { transform: scaleY(1);    opacity: 1; }
}
</style>
