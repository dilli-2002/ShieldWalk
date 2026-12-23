<script setup>
import { computed, ref, onUnmounted, watch } from 'vue'
import { Capacitor } from '@capacitor/core'
import { useCompanionStore } from '@/stores/companion'
import { useCompanion } from '@/composables/useCompanion'

const isNative = Capacitor.isNativePlatform()

const store = useCompanionStore()
const { stopListening, executeIntent } = useCompanion()

const isVisible = computed(() => store.isListening || store.lastIntent === 'unknown')

function dismiss() {
  if (store.isListening) stopListening()
  if (store.lastIntent === 'unknown') store.setIntent(null)
  store.setError(null)
}

const QUICK_ACTIONS = [
  { emoji: '👤', label: 'Track a Friend',   intent: 'track_friend', speech: 'Opening friend tracker.' },
  { emoji: '🏥', label: 'Find Nearby Help', intent: 'nearby_help',  speech: 'Showing nearby help locations.' },
]

async function handleQuickAction(action) {
  store.setSpeechResponse(action.speech)
  store.setIntent(action.intent)
  dismiss()
  await executeIntent(action.intent, {})
}

// ── Web Audio API voice detection ─────────────────────────────────────────────
// Max pixel heights per bar position (symmetric, centre tallest)
const BAR_MAX_HEIGHTS = [20, 32, 44, 32, 20]
// Frequency bin indices for each bar (from a 32-bin FFT result)
const BAR_BINS = [1, 3, 5, 3, 1]

// Reactive bar height ratios (0.15 = minimum/silent, 1.0 = full voice)
const barHeights = ref([0.15, 0.15, 0.15, 0.15, 0.15])

let _audioCtx = null
let _analyser = null
let _micStream = null
let _animFrame = null

// Native RAF decay loop — runs while isListening is true on Android
function _startNativeBarLoop() {
  if (_animFrame) return
  function tick() {
    barHeights.value = barHeights.value.map((h) => {
      const decayed = h + (0.15 - h) * 0.08
      return decayed < 0.16 ? 0.15 : decayed
    })
    _animFrame = requestAnimationFrame(tick)
  }
  _animFrame = requestAnimationFrame(tick)
}
function _stopNativeBarLoop() {
  if (_animFrame) { cancelAnimationFrame(_animFrame); _animFrame = null }
  barHeights.value = [0.15, 0.15, 0.15, 0.15, 0.15]
}

async function startAudioAnalyser() {
  // On native (Capacitor/Android) the speech plugin already holds the mic.
  // Opening a second getUserMedia stream causes conflicts and degraded recognition.
  // Native globe bars fall back to the CSS-only animation defined in the template.
  if (isNative) return
  try {
    _micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
    _audioCtx = new AudioContext()
    _analyser = _audioCtx.createAnalyser()
    _analyser.fftSize = 32
    _audioCtx.createMediaStreamSource(_micStream).connect(_analyser)
    _tickBars()
  } catch {
    // Permission denied or not supported — bars stay at minimum static height
  }
}

function _tickBars() {
  if (!_analyser) return
  const data = new Uint8Array(_analyser.frequencyBinCount)
  _analyser.getByteFrequencyData(data)
  barHeights.value = BAR_BINS.map((bin) => Math.max(0.15, data[bin] / 255))
  _animFrame = requestAnimationFrame(_tickBars)
}

function stopAudioAnalyser() {
  if (_animFrame) { cancelAnimationFrame(_animFrame); _animFrame = null }
  if (_micStream) { _micStream.getTracks().forEach((t) => t.stop()); _micStream = null }
  if (_audioCtx)  { _audioCtx.close(); _audioCtx = null }
  _analyser = null
  barHeights.value = [0.15, 0.15, 0.15, 0.15, 0.15]
}

watch(
  () => store.isListening,
  (listening) => {
    if (isNative) {
      if (listening) _startNativeBarLoop(); else _stopNativeBarLoop()
    } else {
      if (listening) startAudioAnalyser(); else stopAudioAnalyser()
    }
  },
  { immediate: true },
)

// On native: spike bars on each new partial-results word
watch(
  () => store.lastTranscript,
  (newVal, oldVal) => {
    if (!isNative) return
    if (!newVal || newVal === oldVal) return
    barHeights.value = barHeights.value.map(() => 0.4 + Math.random() * 0.6)
  }
)

onUnmounted(() => {
  stopAudioAnalyser()
  _stopNativeBarLoop()
})
</script>

<template>
  <Transition name="companion-backdrop-fade">
    <div
      v-if="isVisible"
      class="companion-backdrop"
      aria-hidden="true"
      @click="dismiss"
    />
  </Transition>

  <Transition name="companion-sheet-slide">
    <div
      v-if="isVisible"
      class="companion-sheet"
      role="dialog"
      :aria-label="store.isListening ? 'Voice companion listening' : 'Voice companion options'"
      aria-modal="true"
    >
      <!-- Drag handle -->
      <div class="companion-sheet__handle" @click="dismiss" />

      <!-- ── LISTENING STATE ── -->
      <template v-if="store.isListening">
        <div class="companion-sheet__header">
          <span class="companion-sheet__icon" aria-hidden="true">🎙️</span>
          <span class="companion-sheet__title">Listening…</span>
        </div>

        <!-- Premium globe listening indicator -->
        <div class="globe-wrap" aria-hidden="true">
          <div class="globe-glow-ring" />
          <div class="globe">
            <svg class="globe-lines" viewBox="0 0 180 180" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="cg-h" x1="0" y1="90" x2="180" y2="90" gradientUnits="userSpaceOnUse">
                  <stop offset="0%"   stop-color="#E85D7A" stop-opacity="0"/>
                  <stop offset="22%"  stop-color="#E85D7A" stop-opacity="0.9"/>
                  <stop offset="78%"  stop-color="#9B59B6" stop-opacity="0.9"/>
                  <stop offset="100%" stop-color="#9B59B6" stop-opacity="0"/>
                </linearGradient>
                <linearGradient id="cg-v" x1="90" y1="0" x2="90" y2="180" gradientUnits="userSpaceOnUse">
                  <stop offset="0%"   stop-color="#9B59B6" stop-opacity="0"/>
                  <stop offset="22%"  stop-color="#9B59B6" stop-opacity="0.9"/>
                  <stop offset="78%"  stop-color="#E85D7A" stop-opacity="0.9"/>
                  <stop offset="100%" stop-color="#E85D7A" stop-opacity="0"/>
                </linearGradient>
                <radialGradient id="cg-ring" cx="50%" cy="50%" r="50%">
                  <stop offset="0%"   stop-color="#E85D7A"/>
                  <stop offset="100%" stop-color="#9B59B6"/>
                </radialGradient>
              </defs>
              <!-- Sphere outline -->
              <circle cx="90" cy="90" r="87" stroke="url(#cg-ring)" stroke-width="1.5" opacity="0.9"/>
              <!-- Latitude rings -->
              <ellipse cx="90" cy="90"  rx="87" ry="22" stroke="url(#cg-h)" stroke-width="1"   opacity="0.55"/>
              <ellipse cx="90" cy="60"  rx="72" ry="15" stroke="url(#cg-h)" stroke-width="0.8" opacity="0.38"/>
              <ellipse cx="90" cy="120" rx="72" ry="15" stroke="url(#cg-h)" stroke-width="0.8" opacity="0.38"/>
              <!-- Longitude rings -->
              <ellipse cx="90" cy="90" rx="24" ry="87" stroke="url(#cg-v)" stroke-width="1"   opacity="0.5"/>
              <ellipse cx="90" cy="90" rx="58" ry="87" stroke="url(#cg-v)" stroke-width="0.8" opacity="0.32"/>
              <!-- Node dots at poles and intersections -->
              <circle cx="90"  cy="3"   r="2.5" fill="#9B59B6" opacity="0.85"/>
              <circle cx="90"  cy="177" r="2.5" fill="#E85D7A" opacity="0.85"/>
              <circle cx="3"   cy="90"  r="2"   fill="#E85D7A" opacity="0.6"/>
              <circle cx="177" cy="90"  r="2"   fill="#9B59B6" opacity="0.6"/>
              <circle cx="66"  cy="90"  r="1.8" fill="#C86BAA" opacity="0.6"/>
              <circle cx="114" cy="90"  r="1.8" fill="#C86BAA" opacity="0.6"/>
              <circle cx="90"  cy="68"  r="1.8" fill="#C86BAA" opacity="0.5"/>
              <circle cx="90"  cy="112" r="1.8" fill="#C86BAA" opacity="0.5"/>
            </svg>
            <!-- Waveform bars driven by real microphone data -->
            <div class="globe-bars">
              <span class="globe-bar" :style="{ height: (barHeights[0] * BAR_MAX_HEIGHTS[0]) + 'px' }" />
              <span class="globe-bar" :style="{ height: (barHeights[1] * BAR_MAX_HEIGHTS[1]) + 'px' }" />
              <span class="globe-bar" :style="{ height: (barHeights[2] * BAR_MAX_HEIGHTS[2]) + 'px' }" />
              <span class="globe-bar" :style="{ height: (barHeights[3] * BAR_MAX_HEIGHTS[3]) + 'px' }" />
              <span class="globe-bar" :style="{ height: (barHeights[4] * BAR_MAX_HEIGHTS[4]) + 'px' }" />
            </div>
          </div>
        </div>

        <p v-if="store.lastTranscript" class="companion-sheet__transcript">
          "{{ store.lastTranscript }}"
        </p>
        <p v-else class="companion-sheet__hint">Speak now — tap anywhere to stop</p>

        <button class="companion-sheet__stop-btn" type="button" @click="dismiss">
          Stop listening
        </button>
      </template>

      <!-- ── UNKNOWN INTENT STATE ── -->
      <template v-else-if="store.lastIntent === 'unknown'">
        <div class="companion-sheet__header">
          <span class="companion-sheet__icon" aria-hidden="true">🤔</span>
          <span class="companion-sheet__title">What would you like to do?</span>
        </div>

        <div class="companion-actions">
          <button
            v-for="action in QUICK_ACTIONS"
            :key="action.intent"
            class="companion-action-btn"
            type="button"
            @click="handleQuickAction(action)"
          >
            <span class="companion-action-btn__emoji" aria-hidden="true">{{ action.emoji }}</span>
            <span class="companion-action-btn__label">{{ action.label }}</span>
          </button>
        </div>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
/* Backdrop */
.companion-backdrop {
  position: absolute;
  inset: 0;
  z-index: 295;
  background: rgba(0, 0, 0, 0.28);
}

.companion-backdrop-fade-enter-active,
.companion-backdrop-fade-leave-active {
  transition: opacity 0.25s ease;
}
.companion-backdrop-fade-enter-from,
.companion-backdrop-fade-leave-to {
  opacity: 0;
}

/* Bottom sheet */
.companion-sheet {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 310;
  background: var(--sw-app-surface, #fbf2e8);
  border-radius: 22px 22px 0 0;
  padding: 8px 20px calc(env(safe-area-inset-bottom, 0px) + 28px);
  box-shadow: 0 -6px 30px rgba(0, 0, 0, 0.13);
}

.companion-sheet-slide-enter-active,
.companion-sheet-slide-leave-active {
  transition: transform 0.3s cubic-bezier(0.32, 0.72, 0, 1);
}
.companion-sheet-slide-enter-from,
.companion-sheet-slide-leave-to {
  transform: translateY(100%);
}

/* Handle */
.companion-sheet__handle {
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: var(--sw-app-border-strong, rgba(47, 42, 85, 0.18));
  margin: 8px auto 20px;
  cursor: pointer;
}

/* Header row */
.companion-sheet__header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 20px;
}

.companion-sheet__icon {
  font-size: 24px;
  line-height: 1;
}

.companion-sheet__title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: var(--sw-app-ink, #2f2a55);
}

/* Globe listening indicator */
.globe-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 188px;
  margin-bottom: 16px;
}

.globe-glow-ring {
  position: absolute;
  width: 220px;
  height: 220px;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    rgba(232, 93, 122, 0.16) 0%,
    rgba(155, 89, 182, 0.10) 45%,
    transparent 70%
  );
  animation: globe-pulse 2.6s ease-in-out infinite;
  pointer-events: none;
}

.globe {
  position: relative;
  width: 160px;
  height: 160px;
  border-radius: 50%;
  background: radial-gradient(
    circle at 36% 32%,
    #2e1265 0%,
    #1a0840 28%,
    #0c0520 62%,
    #050208 100%
  );
  box-shadow:
    0 0 0 1px rgba(232, 93, 122, 0.28),
    0 0 22px rgba(232, 93, 122, 0.50),
    0 0 48px rgba(155, 89, 182, 0.32),
    0 0 80px rgba(155, 89, 182, 0.14),
    inset 0 0 28px rgba(0, 0, 0, 0.65);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.globe-lines {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.globe-bars {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 4px;
}

.globe-bar {
  display: block;
  width: 4px;
  min-height: 3px;
  border-radius: 2px;
  background: linear-gradient(to top, #E85D7A, #C065A8, #9B59B6);
  box-shadow: 0 0 8px rgba(232, 93, 122, 0.75), 0 0 18px rgba(155, 89, 182, 0.45);
  /* Height is driven by JS — smooth interpolation between frames */
  transition: height 0.08s ease-out;
}

@keyframes globe-pulse {
  0%, 100% { transform: scale(1);    opacity: 1; }
  50%       { transform: scale(1.07); opacity: 0.5; }
}

/* Transcript */
.companion-sheet__transcript {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-style: italic;
  color: var(--sw-app-ink-sub, rgba(47, 42, 85, 0.66));
  text-align: center;
  margin-bottom: 20px;
  line-height: 1.5;
}

.companion-sheet__hint {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  color: var(--sw-app-ink-faint, rgba(47, 42, 85, 0.42));
  text-align: center;
  margin-bottom: 20px;
}

.companion-sheet__stop-btn {
  display: block;
  width: 100%;
  padding: 14px;
  border: 1.5px solid var(--sw-brand, #e2898f);
  border-radius: 14px;
  background: transparent;
  color: var(--sw-brand, #e2898f);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s;
}

.companion-sheet__stop-btn:active {
  background: var(--sw-brand-soft, #f5dedf);
}

/* Quick-action grid */
.companion-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.companion-action-btn {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 15px 16px;
  border: 1px solid var(--sw-app-border, rgba(47, 42, 85, 0.1));
  border-radius: 16px;
  background: var(--sw-app-surface-2, #f4e6d6);
  color: var(--sw-app-ink, #2f2a55);
  font-family: 'Plus Jakarta Sans', sans-serif;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, border-color 0.15s;
  text-align: left;
}

.companion-action-btn:active {
  background: var(--sw-brand-soft, #f5dedf);
  border-color: var(--sw-brand, #e2898f);
}

.companion-action-btn__emoji {
  font-size: 22px;
  line-height: 1;
  flex-shrink: 0;
}

.companion-action-btn__label {
  font-size: 15px;
  font-weight: 600;
}
</style>
