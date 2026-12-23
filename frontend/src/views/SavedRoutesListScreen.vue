<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import { useSavedRoutesStore } from '@/stores/savedRoutes'

const router = useRouter()
const savedRoutesStore = useSavedRoutesStore()

const sortedRoutes = computed(() => savedRoutesStore.sortedRoutes)
const isEmpty = computed(() => savedRoutesStore.isEmpty)

// AC 7.1.4 — long-press delete state. We track timer + the route under
// the finger so the press only fires after the threshold and only on the
// route the user actually started pressing on.
const LONG_PRESS_MS = 550
let pressTimer = null
let pressStartedFor = null
const pendingDelete = ref(null) // saved route awaiting deletion confirm

function shortPlace(label) {
  if (!label) return ''
  return label.split(',')[0].trim()
}

function formatLastUsed(ts) {
  if (!ts) return ''
  const now = Date.now()
  const diffMs = now - ts
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour

  if (diffMs < minute) return 'just now'
  if (diffMs < hour) {
    const m = Math.round(diffMs / minute)
    return `${m} min${m === 1 ? '' : 's'} ago`
  }
  if (diffMs < day) {
    const h = Math.round(diffMs / hour)
    return `${h} hour${h === 1 ? '' : 's'} ago`
  }
  if (diffMs < 7 * day) {
    const d = Math.round(diffMs / day)
    return `${d} day${d === 1 ? '' : 's'} ago`
  }
  // Beyond a week — show the date.
  const date = new Date(ts)
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function startPress(route) {
  cancelPress()
  pressStartedFor = route.id
  pressTimer = setTimeout(() => {
    if (pressStartedFor === route.id) {
      pendingDelete.value = route
    }
    pressTimer = null
  }, LONG_PRESS_MS)
}

function cancelPress() {
  if (pressTimer) clearTimeout(pressTimer)
  pressTimer = null
  pressStartedFor = null
}

function openRoute(route) {
  // Long-press already armed pendingDelete; if it fired, skip the tap.
  if (pendingDelete.value?.id === route.id) return
  cancelPress()
  // Hand the route ID to MapScreen as a query param so it can re-load the
  // saved origin / destination and trigger a fresh routes fetch (AC 7.1.3).
  router.push({ path: '/map', query: { savedRouteId: route.id } })
}

function confirmDelete() {
  if (!pendingDelete.value) return
  savedRoutesStore.removeRoute(pendingDelete.value.id)
  pendingDelete.value = null
}

function cancelDelete() {
  pendingDelete.value = null
}

function goPlanWalk() {
  router.push('/map')
}
</script>

<template>
  <div class="saved-routes-screen">
    <AppHeader title="Saved Routes" />

    <div class="content">
      <p v-if="!isEmpty" class="screen-eyebrow">Tap a card to reload with current conditions · use the trash icon to delete</p>

      <div v-if="isEmpty" class="empty-state" role="status">
        <div class="empty-icon" aria-hidden="true">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="currentColor">
            <path d="M17 3H5a2 2 0 0 0-2 2v16l9-3.86 9 3.86V5a2 2 0 0 0-2-2zM5 18.97V5h12v13.97L12 16.81 5 18.97z"/>
          </svg>
        </div>
        <h2 class="empty-title">No saved routes yet</h2>
        <p class="empty-body">
          Plan a walk, then tap <strong>Save</strong> on the route preview to keep it here for quick reuse next time.
        </p>
        <button class="empty-cta" @click="goPlanWalk">Plan a walk</button>
      </div>

      <ul v-else class="route-list" role="list">
        <li v-for="route in sortedRoutes" :key="route.id" class="route-row" role="listitem">
          <button
            class="route-card"
            type="button"
            :aria-label="`Open saved route ${route.name}`"
            @click="openRoute(route)"
            @pointerdown="startPress(route)"
            @pointerup="cancelPress"
            @pointerleave="cancelPress"
            @pointercancel="cancelPress"
            @contextmenu.prevent="pendingDelete = route"
          >
            <div class="card-top">
              <h3 class="card-name">{{ route.name }}</h3>
              <span class="card-meta">{{ formatLastUsed(route.lastUsed) }}</span>
            </div>
            <div class="card-route">
              <span class="card-dot card-dot--from" aria-hidden="true" />
              <span class="card-place">{{ shortPlace(route.origin.name) || 'Saved start' }}</span>
            </div>
            <div class="card-route">
              <span class="card-dot card-dot--to" aria-hidden="true" />
              <span class="card-place">{{ shortPlace(route.destination.name) || 'Saved destination' }}</span>
            </div>
          </button>

          <!-- Visible delete button — discoverable on desktop where there's
               no long-press. Long-press on touch devices still works as a
               shortcut (set up on the card button above). -->
          <button
            class="card-delete-btn"
            type="button"
            :aria-label="`Delete saved route ${route.name}`"
            title="Delete this route"
            @click.stop="pendingDelete = route"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>
            </svg>
          </button>
        </li>
      </ul>
    </div>

    <Transition name="modal-fade">
      <div
        v-if="pendingDelete"
        class="delete-modal-root"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-modal-title"
        @click.self="cancelDelete"
      >
        <div class="delete-modal-card">
          <h3 id="delete-modal-title" class="delete-title">Delete saved route?</h3>
          <p class="delete-body">
            "<strong>{{ pendingDelete.name }}</strong>" will be removed from this device. This can't be undone.
          </p>
          <div class="delete-actions">
            <button type="button" class="btn-ghost" @click="cancelDelete">Cancel</button>
            <button type="button" class="btn-danger" @click="confirmDelete">Delete</button>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.saved-routes-screen {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--sw-app-bg);
  color: var(--sw-app-ink);
  overflow: hidden;
}

.content {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 16px 16px calc(env(safe-area-inset-bottom, 16px) + 24px);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.screen-eyebrow {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 11.5px;
  color: var(--sw-app-ink-faint);
  text-align: center;
  margin: 4px 0 0;
}

/* ── Empty state ── */
.empty-state {
  margin: auto;
  padding: 36px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  max-width: 320px;
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-app-border);
  border-radius: 18px;
}

.empty-icon {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: var(--sw-brand-soft);
  color: var(--sw-brand);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 16px;
}

.empty-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 19px;
  font-weight: 700;
  color: var(--sw-app-ink-strong);
  margin: 0 0 8px;
}

.empty-body {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  line-height: 1.55;
  color: var(--sw-app-ink-sub);
  margin: 0 0 20px;
}

.empty-cta {
  height: 44px;
  padding: 0 22px;
  border-radius: 999px;
  border: none;
  background: var(--sw-brand);
  color: var(--sw-app-ink-on-brand);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14.5px;
  font-weight: 700;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: filter 0.15s, transform 0.1s;
}

.empty-cta:hover  { filter: brightness(1.04); }
.empty-cta:active { transform: scale(0.98); }

/* ── Route list ── */
.route-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Each row stacks the tap-to-open card with an overlay trash button
   in the top-right corner. Position is relative so the trash absolutely
   positions inside the row, not against the page. */
.route-row {
  position: relative;
}

.route-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 52px 16px 16px;  /* extra right padding to clear trash btn */
  text-align: left;
  background: var(--sw-app-surface);
  border: 1px solid var(--sw-app-border);
  border-radius: 16px;
  color: var(--sw-app-ink);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, transform 0.1s, border-color 0.15s;
}

.route-card:hover {
  background: var(--sw-app-surface-2);
  border-color: var(--sw-app-border-strong);
}

.route-card:active {
  transform: scale(0.99);
}

.card-delete-btn {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--sw-app-ink-faint);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: background-color 0.15s, color 0.15s, border-color 0.15s;
}

.card-delete-btn:hover {
  background: color-mix(in srgb, var(--sw-app-danger) 12%, var(--sw-app-surface));
  color: var(--sw-app-danger);
  border-color: color-mix(in srgb, var(--sw-app-danger) 28%, transparent);
}

.card-delete-btn:active {
  transform: scale(0.94);
}

.card-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.card-name {
  margin: 0;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-app-ink-strong);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-meta {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 12px;
  color: var(--sw-app-ink-faint);
  flex-shrink: 0;
}

.card-route {
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13.5px;
  color: var(--sw-app-ink-sub);
  min-width: 0;
}

.card-place {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

/* Origin dot uses the info-blue token so the start point reads as a
   distinct map convention (Google Maps + every nav app uses blue for
   "your location / origin"). The token resolves to a medium sky blue
   in day mode and a lighter sky blue at night — same hue, lifted
   lightness for contrast on dark navy. Destination dot keeps the
   brand rose to anchor "you're heading here". */
.card-dot--from {
  background: var(--sw-app-info);
}

.card-dot--to {
  background: var(--sw-brand);
}

/* ── Delete confirmation modal ── */
.delete-modal-root {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: var(--sw-app-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.delete-modal-card {
  width: 100%;
  max-width: 340px;
  background: var(--sw-app-surface);
  color: var(--sw-app-ink);
  border-radius: 18px;
  border: 1px solid var(--sw-app-border);
  padding: 22px;
  box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.35);
}

.delete-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 17px;
  font-weight: 700;
  color: var(--sw-app-ink-strong);
  margin: 0 0 8px;
}

.delete-body {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--sw-app-ink-sub);
  margin: 0 0 18px;
}

.delete-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.btn-ghost,
.btn-danger {
  height: 40px;
  padding: 0 18px;
  border-radius: 10px;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.btn-ghost {
  background: transparent;
  border: 1.5px solid var(--sw-app-border-strong);
  color: var(--sw-app-ink);
}

.btn-ghost:hover { background: var(--sw-app-surface-2); }

.btn-danger {
  background: var(--sw-app-danger);
  color: #ffffff;
  border: none;
}

.btn-danger:active { transform: scale(0.98); }

.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 0.18s ease;
}

.modal-fade-enter-active .delete-modal-card,
.modal-fade-leave-active .delete-modal-card {
  transition: transform 0.22s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.18s ease;
}

.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}

.modal-fade-enter-from .delete-modal-card,
.modal-fade-leave-to .delete-modal-card {
  opacity: 0;
  transform: translateY(8px) scale(0.97);
}
</style>
