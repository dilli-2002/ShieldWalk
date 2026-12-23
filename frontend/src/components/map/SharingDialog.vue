<script setup>
import { computed, ref, watch } from 'vue'
import { useMapStore } from '@/stores/map'

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
const SHARE_LOCATION_INTERVAL_MS = 5000

const mapStore = useMapStore()

const emit = defineEmits(['stop-session'])

const isOpen = ref(false)
const walkerLabel = ref('')
const isCreatingShare = ref(false)
const isStoppingShare = ref(false)
const shareSession = ref(null)
const shareError = ref('')
const shareNotice = ref('')
const lastSharedLocationAt = ref(0)

const shareLink = computed(() => {
  const token = shareSession.value?.share_token
  if (!token) return ''
  return `https://fit5120-te10-shieldwalk.pages.dev/#/live/${token}`
})

const isShareActive = computed(() => shareSession.value?.status === 'active')

// Expose open/stop methods so the parent can trigger them without prop drilling.
function open() {
  shareError.value = ''
  shareNotice.value = ''
  if (!walkerLabel.value.trim()) walkerLabel.value = 'Walker'
  isOpen.value = true
}

async function stopSession() {
  if (!isShareActive.value || !API_BASE_URL) return
  isStoppingShare.value = true
  try {
    const response = await fetch(`${API_BASE_URL}/location-sharing/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: shareSession.value.share_token }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || payload.message || `HTTP ${response.status}`)
    shareSession.value = payload.session || { ...shareSession.value, status: 'ended' }
  } catch (err) {
    shareError.value = err.message || 'Unable to end the live sharing session.'
  } finally {
    isStoppingShare.value = false
  }
}

defineExpose({ open, stopSession, isShareActive, isStoppingShare })

function close() {
  isOpen.value = false
}

async function copyShareLink() {
  if (!shareLink.value) return
  try {
    await navigator.clipboard.writeText(shareLink.value)
    shareNotice.value = 'Share link copied to clipboard.'
    shareError.value = ''
  } catch {
    shareError.value = 'Unable to copy automatically. Please copy the link manually.'
  }
}

async function createShareSession() {
  const name = walkerLabel.value.trim()
  if (!name) {
    shareError.value = 'Please enter a username before creating the share link.'
    return
  }
  if (!API_BASE_URL) {
    shareError.value = 'VITE_API_BASE_URL is not configured.'
    return
  }
  isCreatingShare.value = true
  shareError.value = ''
  shareNotice.value = ''
  try {
    const response = await fetch(`${API_BASE_URL}/location-sharing/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ walker_label: name, ttl_minutes: 60 }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || payload.message || `HTTP ${response.status}`)
    shareSession.value = payload.session || null
    shareNotice.value = 'Live tracking link is ready to share.'
    if (mapStore.userPosition) {
      lastSharedLocationAt.value = 0
      await pushSharedLocation(mapStore.userPosition, true)
    }
    await copyShareLink()
  } catch (err) {
    shareError.value = err.message || 'Unable to create the sharing link.'
  } finally {
    isCreatingShare.value = false
  }
}

async function pushSharedLocation(position, force = false) {
  if (!isShareActive.value || !mapStore.isNavigating || !position || !API_BASE_URL) return
  const now = Date.now()
  if (!force && now - lastSharedLocationAt.value < SHARE_LOCATION_INTERVAL_MS) return
  lastSharedLocationAt.value = now
  try {
    const response = await fetch(`${API_BASE_URL}/location-sharing/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: shareSession.value.share_token,
        latitude: position.lat,
        longitude: position.lng,
        recorded_at: new Date().toISOString(),
      }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.error || payload.message || `HTTP ${response.status}`)
    shareError.value = ''
  } catch (err) {
    shareError.value = err.message || 'Unable to update the shared live location.'
  }
}

// Push location whenever the user moves during an active session.
watch(
  () => mapStore.userPosition,
  (position) => {
    if (position && isShareActive.value) pushSharedLocation(position)
  },
  { deep: true },
)

// Close the dialog automatically when navigation ends.
watch(
  () => mapStore.isNavigating,
  (navigating) => {
    if (!navigating) {
      isOpen.value = false
      shareSession.value = null
      shareNotice.value = ''
      lastSharedLocationAt.value = 0
    }
  },
)
</script>

<template>
  <Transition name="dialog-fade">
    <div v-if="isOpen" class="share-overlay" @click.self="close">
      <div class="share-dialog">
        <div class="share-title">Share live walk</div>
        <div class="share-body">
          Enter the username you want your trusted contact to see. Once you tap End, sharing will
          stop automatically.
        </div>

        <label class="share-label" for="walker-name">Username</label>
        <input
          id="walker-name"
          v-model="walkerLabel"
          class="share-input"
          type="text"
          placeholder="Enter username"
          maxlength="60"
        />

        <div v-if="shareLink" class="share-link-card">
          <div class="share-link-label">Share link</div>
          <div class="share-link-value">{{ shareLink }}</div>
        </div>

        <div v-if="shareNotice" class="share-notice">{{ shareNotice }}</div>
        <div v-if="shareError" class="share-error">{{ shareError }}</div>

        <div class="share-actions">
          <button type="button" class="share-secondary-btn" @click="close">Close</button>
          <button v-if="shareLink" type="button" class="share-primary-btn" @click="copyShareLink">
            Copy link
          </button>
          <button
            v-else
            type="button"
            class="share-primary-btn"
            :disabled="isCreatingShare"
            @click="createShareSession"
          >
            {{ isCreatingShare ? 'Creating...' : 'Generate link' }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.share-overlay {
  position: absolute;
  inset: 0;
  z-index: 1100;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.share-dialog {
  background: var(--sw-app-surface);
  border-radius: 20px;
  padding: 24px;
  max-width: 360px;
  width: 100%;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.2);
}

.share-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 22px;
  font-weight: 700;
  color: var(--sw-app-ink);
}

.share-body {
  margin-top: 8px;
  color: #475569;
  font-size: 14px;
  line-height: 1.5;
}

.share-label {
  display: block;
  margin-top: 18px;
  margin-bottom: 8px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}

.share-input {
  width: 100%;
  height: 46px;
  border: 1px solid #cbd5e1;
  border-radius: 12px;
  padding: 0 14px;
  font-size: 16px;
  color: var(--sw-app-ink);
}

.share-link-card {
  margin-top: 16px;
  padding: 14px;
  border-radius: 14px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}

.share-link-label {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.share-link-value {
  margin-top: 8px;
  color: var(--sw-app-ink);
  font-size: 13px;
  line-height: 1.5;
  word-break: break-all;
}

.share-notice,
.share-error {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 13px;
}

.share-notice {
  background: #f0fdf4;
  color: #166534;
}

.share-error {
  background: #fef2f2;
  color: #dc2626;
}

.share-actions {
  display: flex;
  gap: 10px;
  margin-top: 18px;
}

.share-secondary-btn,
.share-primary-btn {
  flex: 1;
  height: 46px;
  border: none;
  border-radius: 12px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}

.share-secondary-btn {
  background: #e2e8f0;
  color: var(--sw-app-ink);
}

.share-primary-btn {
  background: var(--sw-rose, #c2185b);
  color: #fff;
}

.share-primary-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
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
