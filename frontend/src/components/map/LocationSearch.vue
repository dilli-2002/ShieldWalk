<script setup>
import { ref, watch } from 'vue'
import { Geolocation } from '@capacitor/geolocation'
import { initGoogleMaps } from '@/services/googleMaps'

const props = defineProps({
  placeholder: { type: String, default: 'Search location...' },
  showCurrentLocation: { type: Boolean, default: false },
  modelValue: { type: Object, default: null },
})

const emit = defineEmits(['update:modelValue'])

const query = ref('')
const predictions = ref([])
const showDropdown = ref(false)
const isLoadingLocation = ref(false)

let autocompleteService = null
let sessionToken = null
let debounceTimer = null

watch(
  () => props.modelValue,
  (val) => {
    if (val?.name && query.value !== val.name) {
      query.value = val.name
    }
    if (!val) {
      query.value = ''
    }
  },
  { immediate: true },
)

async function ensureService() {
  if (autocompleteService) return
  await initGoogleMaps()
  autocompleteService = new window.google.maps.places.AutocompleteService()
  sessionToken = new window.google.maps.places.AutocompleteSessionToken()
}

function onInput() {
  if (debounceTimer) clearTimeout(debounceTimer)

  if (!query.value || query.value.length < 2) {
    predictions.value = []
    showDropdown.value = !!props.showCurrentLocation
    return
  }

  debounceTimer = setTimeout(async () => {
    await ensureService()

    try {
      const melbourneBounds = new window.google.maps.LatLngBounds(
        { lat: -38.2, lng: 144.5 },
        { lat: -37.5, lng: 145.5 },
      )
      const response = await autocompleteService.getPlacePredictions({
        input: query.value,
        sessionToken,
        bounds: melbourneBounds,
        componentRestrictions: { country: 'au' },
      })
      predictions.value = response?.predictions || []
      showDropdown.value = true
    } catch {
      predictions.value = []
    }
  }, 300)
}

function onFocus() {
  if (predictions.value.length > 0 || props.showCurrentLocation) {
    showDropdown.value = true
  }
}

function onBlur() {
  setTimeout(() => {
    showDropdown.value = false
  }, 200)
}

async function selectPrediction(prediction) {
  showDropdown.value = false
  query.value = prediction.description
  predictions.value = []

  try {
    const geocoder = new window.google.maps.Geocoder()
    const response = await geocoder.geocode({ placeId: prediction.place_id })
    const location = response.results[0]?.geometry?.location

    if (location) {
      emit('update:modelValue', {
        latLng: { lat: location.lat(), lng: location.lng() },
        name: prediction.description,
        placeId: prediction.place_id,
      })
      sessionToken = new window.google.maps.places.AutocompleteSessionToken()
    }
  } catch (e) {
    console.error('Geocode failed:', e)
  }
}

async function useCurrentLocation() {
  showDropdown.value = false
  isLoadingLocation.value = true

  try {
    const position = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 10000,
    })
    const latLng = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    }

    await initGoogleMaps()
    const geocoder = new window.google.maps.Geocoder()
    const response = await geocoder.geocode({ location: latLng })
    const address = response.results[0]?.formatted_address || 'Current Location'

    query.value = address
    emit('update:modelValue', { latLng, name: address })
  } catch (e) {
    console.error('Geolocation error:', e)
    alert('Could not get current location. Please check location permissions.')
  } finally {
    isLoadingLocation.value = false
  }
}

function clear() {
  query.value = ''
  predictions.value = []
  showDropdown.value = false
  emit('update:modelValue', null)
}
</script>

<template>
  <div class="location-search">
    <div class="input-wrapper">
      <span class="search-icon">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      </span>
      <input
        v-model="query"
        :placeholder="placeholder"
        :aria-label="placeholder"
        :aria-expanded="showDropdown"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        role="combobox"
        type="text"
        autocomplete="off"
        @input="onInput"
        @focus="onFocus"
        @blur="onBlur"
      />
      <button
        v-if="query"
        class="clear-btn"
        aria-label="Clear search"
        @mousedown.prevent="clear"
      >×</button>
    </div>

    <Transition name="dropdown">
      <div v-if="showDropdown" class="dropdown" role="listbox">
        <div
          v-if="showCurrentLocation"
          class="dropdown-item current-location"
          role="option"
          tabindex="0"
          @mousedown.prevent="useCurrentLocation"
        >
          <svg class="item-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5S10.62 6.5 12 6.5s2.5 1.12 2.5 2.5S13.38 11.5 12 11.5z"/>
          </svg>
          <span>{{ isLoadingLocation ? 'Getting location...' : 'Use current location' }}</span>
        </div>
        <div
          v-for="prediction in predictions"
          :key="prediction.place_id"
          class="dropdown-item"
          role="option"
          tabindex="0"
          @mousedown.prevent="selectPrediction(prediction)"
        >
          <svg class="item-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5S10.62 6.5 12 6.5s2.5 1.12 2.5 2.5S13.38 11.5 12 11.5z"/>
          </svg>
          <div class="prediction-text">
            <span class="main-text">{{
              prediction.structured_formatting?.main_text || prediction.description
            }}</span>
            <span class="secondary-text">{{
              prediction.structured_formatting?.secondary_text
            }}</span>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.location-search {
  position: relative;
  width: 100%;
}

.input-wrapper {
  display: flex;
  align-items: center;
  background: var(--sw-app-surface);
  border: 1.5px solid #e2e5e9;
  border-radius: 12px;
  padding: 0 12px;
  height: 48px;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.input-wrapper:focus-within {
  border-color: #4285f4;
  box-shadow: 0 0 0 3px rgba(66, 133, 244, 0.12);
}

.search-icon {
  color: #9ca3af;
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 16px;
  padding: 0 8px;
  color: var(--sw-app-ink);
  background: transparent;
  min-width: 0;
}

input::placeholder {
  color: #9ca3af;
}

.clear-btn {
  background: #e5e7eb;
  border: none;
  font-size: 14px;
  color: #6b7280;
  cursor: pointer;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  line-height: 1;
  margin-right: 4px;
}

.item-icon {
  flex-shrink: 0;
  color: #9ca3af;
}

.dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  background: var(--sw-app-surface);
  border-radius: 12px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.12);
  z-index: 1000;
  max-height: 280px;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.dropdown-item {
  display: flex;
  align-items: center;
  padding: 12px 16px;
  cursor: pointer;
  gap: 10px;
  transition: background-color 0.15s;
}

.dropdown-item:hover,
.dropdown-item:active {
  background: #f3f4f6;
}

.current-location {
  color: #4285f4;
  font-weight: 500;
  border-bottom: 1px solid #f0f0f0;
}

.item-icon {
  flex-shrink: 0;
  font-size: 16px;
}

.prediction-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.main-text {
  font-size: 14px;
  font-weight: 500;
  color: var(--sw-app-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.secondary-text {
  font-size: 12px;
  color: #6b7280;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
