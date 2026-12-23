<script setup>
import { computed, onMounted, ref } from 'vue'
import { usePoliceStore } from '@/stores/police'
import { useHelpLocationsStore } from '@/stores/helpLocations'
import { Geolocation } from '@capacitor/geolocation'
import AppHeader from '@/components/AppHeader.vue'

const policeStore = usePoliceStore()
const helpLocationsStore = useHelpLocationsStore()

const activeFilter = ref('all')

const FILTERS = [
  { key: 'all',       label: 'All' },
  { key: 'shelter',   label: 'Shelters' },
  { key: 'hospital',  label: 'Hospitals' },
  { key: 'transport', label: 'Transport' },
]

const TYPE_CONFIG = {
  shelter:   { color: '#34A853', label: 'Shelter' },
  hospital:  { color: '#EA4335', label: 'Hospital' },
  transport: { color: '#4285F4', label: 'Transport' },
}

const filteredLocations = computed(() => {
  if (activeFilter.value === 'all') return helpLocationsStore.locations
  return helpLocationsStore.locations.filter((l) => l.type === activeFilter.value)
})

function formatDistance(m) {
  if (m == null) return ''
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`
}

onMounted(async () => {
  policeStore.fetchNearest()
  try {
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 })
    helpLocationsStore.fetchLocations(pos.coords.latitude, pos.coords.longitude, 1000)
  } catch {
    // Fall back to Melbourne CBD if location is unavailable
    helpLocationsStore.fetchLocations(-37.8136, 144.9631, 1000)
  }
})

const formattedDistance = computed(() => {
  const d = policeStore.station?.distance_m
  if (d == null) return ''
  return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`
})

function googleMapsUrl(lat, lng, name) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&destination_place_id=${encodeURIComponent(name)}`
}
</script>

<template>
  <div class="data-screen">
    <AppHeader title="Nearby Help" />

    <div class="content">
      <!-- Nearest Police Station -->
      <section class="section" aria-labelledby="police-heading">
        <h2 id="police-heading" class="section-title">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" class="section-icon" aria-hidden="true">
            <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z" />
          </svg>
          Nearest Police Station
        </h2>

        <div v-if="policeStore.isLoading" class="state-box" role="status" aria-live="polite">
          <div class="mini-spinner"></div>
          <span>Finding nearest station…</span>
        </div>

        <div v-else-if="policeStore.error" class="state-box error-box" role="alert">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
          </svg>
          <span>{{ policeStore.error }}</span>
          <button class="retry-btn" @click="policeStore.fetchNearest()">Retry</button>
        </div>

        <div v-else-if="policeStore.station" class="police-card">
          <div class="police-info">
            <div class="police-name">{{ policeStore.station.lm_name }}</div>
            <div class="police-distance">{{ formattedDistance }} away</div>
          </div>
          <a
            class="directions-btn"
            :href="googleMapsUrl(policeStore.station.latitude, policeStore.station.longitude, policeStore.station.lm_name)"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="`Get directions to ${policeStore.station.lm_name}`"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M21.71 11.29l-9-9a1 1 0 00-1.42 0l-9 9a1 1 0 000 1.42l9 9a1 1 0 001.42 0l9-9a1 1 0 000-1.42zM14 14.5V12h-4v3H8v-4a1 1 0 011-1h5V7.5l3.5 3.5-3.5 3.5z"/>
            </svg>
            Directions
          </a>
        </div>

        <div v-else class="state-box">
          <span>No data available</span>
        </div>
      </section>

      <!-- Help Locations -->
      <section class="section" aria-labelledby="help-heading">
        <h2 id="help-heading" class="section-title">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" class="section-icon" aria-hidden="true">
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/>
          </svg>
          Open Nearby
        </h2>

        <div class="filter-row" role="group" aria-label="Filter help locations">
          <button
            v-for="f in FILTERS"
            :key="f.key"
            class="filter-btn"
            :class="{ 'filter-btn--active': activeFilter === f.key }"
            @click="activeFilter = f.key"
          >
            {{ f.label }}
          </button>
        </div>

        <div v-if="helpLocationsStore.isLoading" class="state-box" role="status" aria-live="polite">
          <div class="mini-spinner"></div>
          <span>Finding open locations…</span>
        </div>

        <div v-else-if="helpLocationsStore.error" class="state-box error-box" role="alert">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/>
          </svg>
          <span>{{ helpLocationsStore.error }}</span>
          <button class="retry-btn" @click="helpLocationsStore.fetchLocations(-37.8136, 144.9631, 1000)">Retry</button>
        </div>

        <div v-else-if="!filteredLocations.length" class="state-box">
          <span>{{ helpLocationsStore.emptyMessage || 'No open locations nearby' }}</span>
        </div>

        <ul v-else class="help-list" role="list">
          <li
            v-for="loc in filteredLocations"
            :key="loc.id"
            class="help-item"
            role="listitem"
          >
            <span class="type-dot" :style="{ background: TYPE_CONFIG[loc.type]?.color ?? '#64748b' }" aria-hidden="true"></span>
            <div class="help-info">
              <div class="help-name">{{ loc.name }}</div>
              <div class="help-meta">
                <span class="type-label">{{ TYPE_CONFIG[loc.type]?.label ?? loc.type }}</span>
                <span v-if="loc.distance_m != null" class="help-distance">{{ formatDistance(loc.distance_m) }} away</span>
              </div>
            </div>
            <a
              class="directions-btn directions-btn--sm"
              :href="googleMapsUrl(loc.latitude, loc.longitude, loc.name)"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="`Get directions to ${loc.name}`"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M21.71 11.29l-9-9a1 1 0 00-1.42 0l-9 9a1 1 0 000 1.42l9 9a1 1 0 001.42 0l9-9a1 1 0 000-1.42zM14 14.5V12h-4v3H8v-4a1 1 0 011-1h5V7.5l3.5 3.5-3.5 3.5z"/>
              </svg>
              Directions
            </a>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.data-screen {
  height: 100vh;
  height: 100dvh;
  background: var(--sw-bg, #FFF5F9);
  display: flex;
  flex-direction: column;
}

/* Content */
.content {
  flex: 1;
  padding: 20px 16px calc(env(safe-area-inset-bottom, 16px) + 20px);
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.section {
  background: var(--sw-card, #FFFFFF);
  border-radius: 16px;
  padding: 20px;
  box-shadow: 0 1px 6px rgba(61, 12, 46, 0.08);
}

.section-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 16px;
  font-weight: 700;
  color: var(--sw-text, #1A0514);
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 16px;
}

.section-icon {
  color: var(--sw-rose, #C2185B);
  flex-shrink: 0;
}

/* Police card */
.police-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px;
  background: var(--sw-bg, #FFF5F9);
  border-radius: 12px;
  border: 1px solid var(--sw-border, #F0CEDF);
}

.police-info {
  flex: 1;
  min-width: 0;
}

.police-name {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 15px;
  font-weight: 600;
  color: var(--sw-text, #1A0514);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.police-distance {
  font-size: 13px;
  color: var(--sw-sub, #7B3C6E);
  margin-top: 2px;
}

.directions-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 10px 16px;
  background: var(--sw-rose, #C2185B);
  color: #ffffff;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 600;
  border-radius: 10px;
  text-decoration: none;
  flex-shrink: 0;
  transition: background-color 0.15s;
  touch-action: manipulation;
}

.directions-btn:hover {
  background: var(--sw-rose-dk, #880E4F);
}

.directions-btn--sm {
  padding: 8px 12px;
  font-size: 12px;
}

/* State boxes */
.state-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 20px;
  color: var(--sw-text-muted, #9F8383);
  font-size: 14px;
}

.error-box {
  color: var(--sw-danger, #dc2626);
  background: #fef2f2;
  border-radius: 10px;
}

.retry-btn {
  padding: 4px 10px;
  border: 1px solid var(--sw-danger, #dc2626);
  border-radius: 6px;
  background: transparent;
  color: var(--sw-danger, #dc2626);
  font-size: 12px;
  cursor: pointer;
  touch-action: manipulation;
}

.mini-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid rgba(194, 24, 91, 0.2);
  border-top-color: var(--sw-rose, #C2185B);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
  flex-shrink: 0;
}

/* Filter row */
.filter-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}

.filter-btn {
  padding: 6px 14px;
  border: 1px solid var(--sw-border, #E8D5D5);
  border-radius: 20px;
  background: transparent;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 500;
  color: var(--sw-text-muted, #9F8383);
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s, border-color 0.15s;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

.filter-btn--active {
  background: var(--sw-rose, #C2185B);
  border-color: var(--sw-rose, #C2185B);
  color: #ffffff;
}

/* Help list */
.help-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.help-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  background: var(--sw-bg, #FFF5F9);
  border-radius: 10px;
  border: 1px solid var(--sw-border, #F0CEDF);
}

.type-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.help-info {
  flex: 1;
  min-width: 0;
}

.help-name {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 500;
  color: var(--sw-text, #1A0514);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.help-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.type-label,
.help-distance {
  font-size: 11px;
  color: var(--sw-sub, #7B3C6E);
}
</style>
