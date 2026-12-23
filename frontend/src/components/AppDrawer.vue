<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useDrawer } from '@/composables/useDrawer'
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

const router = useRouter()
const route = useRoute()
const { isOpen, close } = useDrawer()

const navItems = [
  { label: 'Home', path: '/', icon: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z' },
  { label: 'Plan a Walk', path: '/map', icon: 'M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM9.8 8.9L7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6l1.8-.7' },
  { label: 'Saved Routes', path: '/saved-routes', icon: 'M17 3H5a2 2 0 0 0-2 2v16l9-3.86 9 3.86V5a2 2 0 0 0-2-2zM5 18.97V5h12v13.97L12 16.81 5 18.97z' },
  { label: 'Track a Friend', path: '/live', icon: 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z' },
  { label: 'Nearby Help', path: '/data', icon: 'M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z' },
]

function navigate(path) {
  close()
  router.push(path)
}

function isActive(path) {
  if (path === '/') return route.path === '/'
  return route.path === path || route.path.startsWith(`${path}/`)
}

// Emergency section
const trustedContact = ref('')
const callNotice = ref('')
const sosNotice = ref('')
const isSendingSos = ref(false)

const hasTrustedContact = computed(() => isValidPhoneNumber(trustedContact.value))

watch(trustedContact, (value) => {
  const normalized = setStoredTrustedContact(value)
  if (normalized !== trustedContact.value) {
    trustedContact.value = normalized
  }
})

onMounted(() => {
  trustedContact.value = getStoredTrustedContact()
})

function handleCallClick(event) {
  event?.preventDefault?.()
  if (!canProbablyPlaceCalls()) {
    callNotice.value = 'This device cannot make phone calls. Use a phone to call 000.'
    return
  }
  callNotice.value = ''
  openDeviceUri('tel:000')
}

function handleTextTrustedContact() {
  handleSendSos()
}

function handleTrustedContactCallClick(event) {
  event?.preventDefault?.()
  callNotice.value = ''
  sosNotice.value = ''
  if (!trustedContact.value.trim()) {
    callNotice.value = 'Add a trusted contact number below before calling them.'
    return
  }
  if (!hasTrustedContact.value) {
    callNotice.value = 'Enter a valid trusted contact number before calling them.'
    return
  }
  if (!canProbablyPlaceCalls()) {
    callNotice.value =
      'This device cannot make phone calls. Use a phone-capable device to call your trusted contact.'
    return
  }
  openDeviceUri(`tel:${trustedContact.value}`)
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation?.getCurrentPosition) {
      reject(new Error('Geolocation unavailable'))
      return
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 5000,
      maximumAge: 10000,
    })
  })
}

async function handleSendSos() {
  sosNotice.value = ''
  callNotice.value = ''
  if (!trustedContact.value.trim()) {
    sosNotice.value = 'Add a trusted contact number below before sending SOS.'
    return
  }
  if (!hasTrustedContact.value) {
    sosNotice.value = 'Enter a valid trusted contact number before sending SOS.'
    return
  }
  isSendingSos.value = true
  let locationLink = ''
  try {
    const position = await getCurrentPosition()
    locationLink = buildGoogleMapsLink(
      position.coords.latitude.toFixed(6),
      position.coords.longitude.toFixed(6),
    )
  } catch {
    sosNotice.value = 'Location unavailable. SOS will be sent without a map link.'
  }
  openDeviceUri(buildSmsUri(trustedContact.value, buildSosMessage(locationLink)))
  isSendingSos.value = false
}
</script>

<template>
  <Transition name="drawer">
    <div v-if="isOpen" class="drawer-root" role="dialog" aria-modal="true" aria-label="Navigation menu">
      <div class="drawer-overlay" @click="close" />

      <nav class="drawer-panel">
        <div class="drawer-header">
          <div class="drawer-logo">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="var(--sw-brand)" aria-hidden="true">
              <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
            </svg>
            <span class="drawer-brand">ShieldWalk</span>
          </div>
          <button class="close-btn" aria-label="Close menu" @click="close">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>

        <ul class="nav-list" role="list">
          <li v-for="item in navItems" :key="item.path" role="listitem">
            <button
              class="nav-item"
              :class="{ active: isActive(item.path) }"
              :aria-current="isActive(item.path) ? 'page' : undefined"
              @click="navigate(item.path)"
            >
              <svg class="nav-icon" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path :d="item.icon" />
              </svg>
              <span>{{ item.label }}</span>
            </button>
          </li>
        </ul>

        <div class="emergency-section">
          <p class="section-label">Emergency</p>

          <button class="emergency-call-btn" type="button" @click="handleCallClick">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/>
            </svg>
            Call 000
          </button>

          <button
            class="emergency-sos-btn"
            type="button"
            :disabled="isSendingSos"
            @click="handleSendSos"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/>
            </svg>
            {{ isSendingSos ? 'Preparing...' : 'Send SOS' }}
          </button>

          <label class="trusted-contact-label" for="drawer-trusted-contact">Trusted contact number</label>
          <input
            id="drawer-trusted-contact"
            v-model="trustedContact"
            class="trusted-contact-input"
            type="tel"
            placeholder="e.g. 0412 345 678"
            autocomplete="tel"
          />

          <div class="trusted-contact-actions">
            <button
              class="trusted-contact-btn"
              :class="{ 'trusted-contact-btn--disabled': !hasTrustedContact }"
              type="button"
              @click="handleTrustedContactCallClick"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24c1.12.37 2.33.57 3.57.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/>
              </svg>
              Call trusted contact
            </button>

            <button
              class="trusted-contact-btn"
              :class="{ 'trusted-contact-btn--disabled': !hasTrustedContact }"
              type="button"
              :disabled="isSendingSos"
              @click="handleTextTrustedContact"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/>
              </svg>
              Text trusted contact
            </button>
          </div>

          <p class="trusted-contact-note">Saved on this device for faster emergency access.</p>
          <p v-if="callNotice" class="emergency-notice">{{ callNotice }}</p>
          <p v-if="sosNotice" class="emergency-notice">{{ sosNotice }}</p>

        </div>
      </nav>
    </div>
  </Transition>
</template>

<style scoped>
.drawer-root {
  position: fixed;
  inset: 0;
  z-index: 1000;
}

.drawer-overlay {
  position: absolute;
  inset: 0;
  background: var(--sw-app-drawer-overlay);
}

.drawer-panel {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 280px;
  background: var(--sw-app-drawer-bg);
  color: var(--sw-app-drawer-ink);
  display: flex;
  flex-direction: column;
  padding-top: env(safe-area-inset-top, 0px);
  overflow-y: auto;
  border-right: 1px solid var(--sw-app-border);
  transition: background-color 0.25s ease, color 0.25s ease;
}

.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20px 16px 16px;
  border-bottom: 1px solid var(--sw-app-border);
}

.drawer-logo {
  display: flex;
  align-items: center;
  gap: 10px;
}

.drawer-brand {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  color: var(--sw-app-drawer-ink);
}

.close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: none;
  background: transparent;
  border-radius: 50%;
  cursor: pointer;
  color: var(--sw-app-ink-sub);
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, color 0.15s;
}

.close-btn:hover,
.close-btn:active {
  background: var(--sw-app-border);
  color: var(--sw-app-ink);
}

.nav-list {
  list-style: none;
  padding: 12px 8px;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border: none;
  border-radius: 12px;
  background: transparent;
  color: var(--sw-app-ink-sub);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.15s, color 0.15s;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.nav-item:hover {
  background: var(--sw-app-border);
  color: var(--sw-app-ink);
}

.nav-item.active {
  background: var(--sw-brand-soft);
  color: var(--sw-brand);
  font-weight: 600;
}

.nav-icon {
  flex-shrink: 0;
}

/* Section label shared between Appearance and Emergency */
.section-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11px;
  font-weight: 700;
  color: var(--sw-app-ink-faint);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  margin-bottom: 10px;
}

/* Emergency section */
.emergency-section {
  margin-top: auto;
  padding: 16px 12px calc(env(safe-area-inset-bottom, 0px) + 20px);
  border-top: 1px solid var(--sw-app-border);
}

.emergency-call-btn,
.emergency-sos-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 13px 16px;
  border-radius: 12px;
  border: none;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  margin-bottom: 8px;
}

.emergency-call-btn {
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
}

.emergency-call-btn:active {
  opacity: 0.88;
}

.emergency-sos-btn {
  background: var(--sw-brand-soft);
  color: var(--sw-brand);
}

.emergency-sos-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.emergency-sos-btn:not(:disabled):active {
  opacity: 0.8;
}

.emergency-notice {
  font-size: 12px;
  color: var(--sw-app-danger);
  margin-bottom: 8px;
  line-height: 1.4;
}

.trusted-contact-label {
  display: block;
  margin-top: 12px;
  margin-bottom: 6px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 700;
  color: var(--sw-app-ink-sub);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.trusted-contact-input {
  width: 100%;
  height: 44px;
  border-radius: 12px;
  border: 1px solid var(--sw-app-border);
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink);
  padding: 0 14px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  margin-bottom: 10px;
  box-sizing: border-box;
}

.trusted-contact-input:focus {
  outline: none;
  border-color: var(--sw-brand);
}

.trusted-contact-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 8px;
}

.trusted-contact-btn {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid var(--sw-app-border);
  background: var(--sw-app-surface-2);
  color: var(--sw-app-ink);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.trusted-contact-btn:disabled,
.trusted-contact-btn--disabled {
  opacity: 0.55;
}

.trusted-contact-note {
  margin: 8px 4px 10px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--sw-app-ink-faint);
}

/* Transitions */
.drawer-enter-active,
.drawer-leave-active {
  transition: opacity 0.25s ease;
}

.drawer-enter-active .drawer-panel,
.drawer-leave-active .drawer-panel {
  transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
}

.drawer-enter-from .drawer-panel,
.drawer-leave-to .drawer-panel {
  transform: translateX(-100%);
}
</style>
