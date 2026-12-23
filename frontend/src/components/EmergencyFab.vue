<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  buildGoogleMapsLink,
  buildSmsUri,
  buildSosMessage,
  canProbablyPlaceCalls,
  getStoredTrustedContact,
  isValidPhoneNumber,
  openDeviceUri,
  setStoredTrustedContact,
} from '@/utils/emergency'

const FAB_SIZE = 64
const FAB_MARGIN = 14
const FAB_BOTTOM_OFFSET = 120

const isPanelOpen = ref(false)
const trustedContact = ref('')
const callNotice = ref('')
const sosNotice = ref('')
const isSendingSos = ref(false)
const fabPosition = ref({ x: FAB_MARGIN, y: FAB_MARGIN })
const shouldSuppressClick = ref(false)

let dragState = null

const hasTrustedContact = computed(() => isValidPhoneNumber(trustedContact.value))
const fabStyle = computed(() => ({
  left: `${fabPosition.value.x}px`,
  top: `${fabPosition.value.y}px`,
}))

function clampFabPosition(x, y) {
  const maxX = Math.max(FAB_MARGIN, window.innerWidth - FAB_SIZE - FAB_MARGIN)
  const maxY = Math.max(FAB_MARGIN, window.innerHeight - FAB_SIZE - FAB_MARGIN)
  return {
    x: Math.min(Math.max(FAB_MARGIN, x), maxX),
    y: Math.min(Math.max(FAB_MARGIN, y), maxY),
  }
}

function initializeFabPosition() {
  fabPosition.value = clampFabPosition(
    window.innerWidth - FAB_SIZE - FAB_MARGIN,
    window.innerHeight - FAB_SIZE - FAB_BOTTOM_OFFSET,
  )
}

function onWindowResize() {
  fabPosition.value = clampFabPosition(fabPosition.value.x, fabPosition.value.y)
}

function onPointerMove(event) {
  if (!dragState) return

  const dx = event.clientX - dragState.startX
  const dy = event.clientY - dragState.startY
  if (!dragState.dragged && Math.abs(dx) + Math.abs(dy) > 6) {
    dragState.dragged = true
  }
  if (!dragState.dragged) return

  fabPosition.value = clampFabPosition(dragState.originX + dx, dragState.originY + dy)
}

function releaseDragHandlers() {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
}

function onPointerUp() {
  if (dragState?.dragged) {
    shouldSuppressClick.value = true
  }
  dragState = null
  releaseDragHandlers()
}

function onPointerDown(event) {
  dragState = {
    startX: event.clientX,
    startY: event.clientY,
    originX: fabPosition.value.x,
    originY: fabPosition.value.y,
    dragged: false,
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
}

function togglePanel() {
  if (shouldSuppressClick.value) {
    shouldSuppressClick.value = false
    return
  }
  callNotice.value = ''
  sosNotice.value = ''
  isPanelOpen.value = !isPanelOpen.value
}

function closePanel() {
  isPanelOpen.value = false
}

function handleCallClick(event) {
  event?.preventDefault?.()
  if (!canProbablyPlaceCalls()) {
    callNotice.value = 'This device cannot make phone calls. Use a phone-capable device to call 000.'
    return
  }
  callNotice.value = ''
  openDeviceUri('tel:000')
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation?.getCurrentPosition) {
      reject(new Error('Geolocation unavailable'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(position),
      (error) => reject(error),
      { enableHighAccuracy: true, timeout: 5000, maximumAge: 10000 },
    )
  })
}

async function handleSendSos() {
  sosNotice.value = ''
  callNotice.value = ''

  if (!hasTrustedContact.value) {
    sosNotice.value = trustedContact.value.trim()
      ? 'Enter a valid trusted contact number before sending SOS.'
      : 'Set a trusted contact number in settings before sending SOS.'
    return
  }

  isSendingSos.value = true
  let locationLink = ''

  try {
    const position = await getCurrentPosition()
    const latitude = position.coords.latitude.toFixed(6)
    const longitude = position.coords.longitude.toFixed(6)
    locationLink = buildGoogleMapsLink(latitude, longitude)
  } catch {
    sosNotice.value = 'Location unavailable. SOS message will be sent without a map link.'
  }

  const message = buildSosMessage(locationLink)
  const smsUri = buildSmsUri(trustedContact.value, message)
  openDeviceUri(smsUri)
  isSendingSos.value = false
}

watch(trustedContact, (value) => {
  const normalized = setStoredTrustedContact(value)
  if (normalized !== trustedContact.value) {
    trustedContact.value = normalized
  }
})

onMounted(() => {
  trustedContact.value = getStoredTrustedContact()
  initializeFabPosition()
  window.addEventListener('resize', onWindowResize)
})

onUnmounted(() => {
  releaseDragHandlers()
  window.removeEventListener('resize', onWindowResize)
})
</script>

<template>
  <div class="emergency-root">
    <button
      data-testid="emergency-fab"
      class="emergency-fab"
      :style="fabStyle"
      type="button"
      aria-label="Open emergency options"
      @pointerdown="onPointerDown"
      @click="togglePanel"
    >
      <span class="fab-icon" aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 1L4 4.5V11c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V4.5L12 1zm0 4.8c1.4 0 2.6 1.2 2.6 2.6S13.4 11 12 11 9.4 9.8 9.4 8.4 10.6 5.8 12 5.8zm3.2 10.2H8.8v-.8c0-1.7 1.4-3 3.2-3s3.2 1.3 3.2 3v.8z"/>
        </svg>
      </span>
      <span class="fab-label">SOS</span>
    </button>

    <Transition name="emergency-panel">
      <section
        v-if="isPanelOpen"
        data-testid="emergency-panel"
        class="emergency-panel"
        role="dialog"
        aria-label="Emergency options"
      >
        <div class="panel-header">
          <div>
            <p class="panel-kicker">Emergency</p>
            <h2>Emergency options</h2>
          </div>
          <button class="close-btn" type="button" aria-label="Close emergency options" @click="closePanel">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>

        <button
          data-testid="call-000-link"
          class="action-card primary-card"
          type="button"
          @click="handleCallClick"
        >
          <span class="action-title">Call 000</span>
          <span class="action-copy">Dial emergency services immediately with no extra confirmation.</span>
        </button>

        <button
          data-testid="send-sos-button"
          class="action-card secondary-card"
          type="button"
          :disabled="isSendingSos"
          @click="handleSendSos"
        >
          <span class="action-title">{{ isSendingSos ? 'Preparing SOS...' : 'Send SOS' }}</span>
          <span class="action-copy">Open your SMS app with a pre-filled emergency message and location link.</span>
        </button>

        <label class="contact-label" for="trusted-contact-input">Trusted contact number</label>
        <input
          id="trusted-contact-input"
          v-model="trustedContact"
          data-testid="trusted-contact-input"
          class="contact-input"
          type="tel"
          inputmode="tel"
          placeholder="Store a trusted contact on this device"
          autocomplete="tel"
        />
        <p class="contact-note">Saved on this device for faster emergency access.</p>

        <p v-if="callNotice" class="feedback call-feedback">{{ callNotice }}</p>
        <p v-if="sosNotice" class="feedback sos-feedback">{{ sosNotice }}</p>
      </section>
    </Transition>
  </div>
</template>

<style scoped>
.emergency-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 1400;
}

.emergency-fab {
  position: fixed;
  width: 64px;
  height: 64px;
  border: none;
  border-radius: 50%;
  background: linear-gradient(180deg, #4285f4 0%, #1d4ed8 100%);
  color: #fff;
  box-shadow: 0 16px 36px rgba(29, 78, 216, 0.34);
  display: grid;
  place-items: center;
  gap: 0;
  pointer-events: auto;
  cursor: grab;
  touch-action: none;
}

.emergency-fab:active {
  cursor: grabbing;
}

.fab-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 6px;
}

.fab-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  margin-bottom: 8px;
}

.emergency-panel {
  position: fixed;
  right: 16px;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 98px);
  width: min(360px, calc(100vw - 24px));
  border-radius: 24px;
  padding: 18px;
  background: rgba(241, 247, 255, 0.98);
  border: 1px solid rgba(66, 133, 244, 0.16);
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.22);
  pointer-events: auto;
}

.panel-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.panel-kicker {
  color: #1d4ed8;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.panel-header h2 {
  margin-top: 4px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 22px;
  color: #0f172a;
}

.close-btn {
  width: 38px;
  height: 38px;
  border: none;
  border-radius: 50%;
  background: rgba(66, 133, 244, 0.1);
  color: #1d4ed8;
  display: flex;
  align-items: center;
  justify-content: center;
}

.action-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: none;
  border-radius: 18px;
  padding: 16px;
  text-decoration: none;
  text-align: left;
  margin-bottom: 12px;
}

.primary-card {
  background: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%);
  color: #fff;
}

.secondary-card {
  background: #e8f1ff;
  color: #0f172a;
}

.secondary-card:disabled {
  opacity: 0.7;
}

.action-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
}

.action-copy {
  font-size: 13px;
  line-height: 1.45;
  opacity: 0.92;
}

.contact-label {
  display: block;
  margin-top: 6px;
  margin-bottom: 8px;
  color: #334155;
  font-size: 13px;
  font-weight: 700;
}

.contact-input {
  width: 100%;
  height: 46px;
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.55);
  background: #fff;
  color: #0f172a;
  padding: 0 14px;
  font-size: 16px;
}

.contact-note {
  margin-top: 8px;
  color: #64748b;
  font-size: 12px;
}

.feedback {
  margin-top: 10px;
  border-radius: 14px;
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.45;
}

.call-feedback {
  background: #eff6ff;
  color: #1d4ed8;
}

.sos-feedback {
  background: #e0f2fe;
  color: #0c4a6e;
}

.emergency-panel-enter-active,
.emergency-panel-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.emergency-panel-enter-from,
.emergency-panel-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

@media (max-width: 480px) {
  .emergency-panel {
    right: 12px;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 92px);
    width: calc(100vw - 24px);
  }
}
</style>
