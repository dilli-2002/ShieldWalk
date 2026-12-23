<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useMapStore } from '@/stores/map'

const props = defineProps({
  open: { type: Boolean, default: false },
})
const emit = defineEmits(['submit', 'dismiss'])

const mapStore = useMapStore()

const rating = ref(0)
const worstSegmentIdx = ref(null)
const factorTag = ref(null)

const FACTOR_TAGS = [
  { id: 'all_good', label: 'All good' },
  { id: 'too_quiet', label: 'Too quiet' },
  { id: 'too_crowded', label: 'Too crowded' },
  { id: 'lighting_too_dark', label: 'Lighting too dark' },
  { id: 'felt_followed', label: 'Felt followed' },
  { id: 'unsafe_crossing', label: 'Unsafe crossing' },
]

const sections = computed(() => {
  const route = mapStore.selectedRoute
  if (!route?.sections?.length) return []
  return route.sections
})

const segmentCount = computed(() => sections.value.length)

const canSubmit = computed(() => rating.value > 0 && factorTag.value !== null)

// Minimap refs
const minimapEl = ref(null)
let minimap = null
let sectionPolylines = []      // visible coloured strokes per section
let sectionHitPolylines = []   // wide invisible click-targets per section
let sectionMarkers = []        // numeric badges per section
let startMarker = null
let endMarker = null

function clearMinimap() {
  for (const p of sectionPolylines) p.setMap(null)
  for (const p of sectionHitPolylines) p.setMap(null)
  for (const m of sectionMarkers) m.setMap(null)
  if (startMarker) startMarker.setMap(null)
  if (endMarker) endMarker.setMap(null)
  sectionPolylines = []
  sectionHitPolylines = []
  sectionMarkers = []
  startMarker = null
  endMarker = null
}

function strokeFor(idx) {
  const selected = worstSegmentIdx.value === idx
  return {
    strokeColor: selected ? '#dc2626' : '#2563eb',
    strokeOpacity: 1,
    strokeWeight: selected ? 8 : 5,
    zIndex: selected ? 5 : 2,
  }
}

function markerIcon(idx) {
  const selected = worstSegmentIdx.value === idx
  // Inline SVG numbered pin — fill matches the section stroke colour.
  const fill = selected ? '#dc2626' : '#ffffff'
  const ring = selected ? '#dc2626' : '#2563eb'
  const textFill = selected ? '#ffffff' : '#1e3a8a'
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">
      <circle cx="14" cy="14" r="11" fill="${fill}" stroke="${ring}" stroke-width="2.5"/>
      <text x="14" y="18" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif"
            font-size="13" font-weight="700" fill="${textFill}">${idx + 1}</text>
    </svg>`
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new window.google.maps.Size(28, 28),
    anchor: new window.google.maps.Point(14, 14),
  }
}

function endpointIcon(color) {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20">
      <circle cx="10" cy="10" r="7" fill="${color}" stroke="#ffffff" stroke-width="2.5"/>
    </svg>`
  return {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new window.google.maps.Size(20, 20),
    anchor: new window.google.maps.Point(10, 10),
  }
}

function refreshSectionStyles() {
  sectionPolylines.forEach((p, idx) => p.setOptions(strokeFor(idx)))
  sectionMarkers.forEach((m, idx) => m.setIcon(markerIcon(idx)))
}

async function buildMinimap() {
  if (!window?.google?.maps?.geometry || !minimapEl.value) return
  clearMinimap()

  minimap = new window.google.maps.Map(minimapEl.value, {
    disableDefaultUI: true,
    gestureHandling: 'cooperative',
    clickableIcons: false,
    backgroundColor: '#f1f5f9',
    zoomControl: true,
    mapTypeControl: false,
    streetViewControl: false,
    fullscreenControl: false,
    keyboardShortcuts: false,
  })

  const decode = window.google.maps.geometry.encoding.decodePath
  const bounds = new window.google.maps.LatLngBounds()
  let firstPoint = null
  let lastPoint = null

  sections.value.forEach((sec, idx) => {
    if (!sec?.encoded_polyline) return
    let path
    try {
      path = decode(sec.encoded_polyline)
    } catch {
      return
    }
    if (!path.length) return
    path.forEach((p) => bounds.extend(p))
    if (firstPoint === null) firstPoint = path[0]
    lastPoint = path[path.length - 1]

    // Wide invisible hit-target so taps near the line still register.
    const hit = new window.google.maps.Polyline({
      map: minimap,
      path,
      strokeColor: '#000000',
      strokeOpacity: 0.001,
      strokeWeight: 22,
      clickable: true,
      zIndex: 1,
    })
    hit.addListener('click', () => pickSegment(idx))
    sectionHitPolylines.push(hit)

    // Visible coloured stroke.
    const poly = new window.google.maps.Polyline({
      map: minimap,
      path,
      clickable: true,
      ...strokeFor(idx),
    })
    poly.addListener('click', () => pickSegment(idx))
    sectionPolylines.push(poly)

    // Numeric badge at section midpoint.
    const mid = path[Math.floor(path.length / 2)]
    const marker = new window.google.maps.Marker({
      map: minimap,
      position: mid,
      icon: markerIcon(idx),
      zIndex: 10,
      clickable: true,
    })
    marker.addListener('click', () => pickSegment(idx))
    sectionMarkers.push(marker)
  })

  if (firstPoint) {
    startMarker = new window.google.maps.Marker({
      map: minimap,
      position: firstPoint,
      icon: endpointIcon('#16a34a'),
      zIndex: 11,
      title: 'Start',
    })
  }
  if (lastPoint) {
    endMarker = new window.google.maps.Marker({
      map: minimap,
      position: lastPoint,
      icon: endpointIcon('#ef4444'),
      zIndex: 11,
      title: 'End',
    })
  }

  if (!bounds.isEmpty()) {
    minimap.fitBounds(bounds, 32)
  }
}

function reset() {
  rating.value = 0
  worstSegmentIdx.value = null
  factorTag.value = null
}

watch(
  () => props.open,
  async (isOpen) => {
    if (isOpen) {
      reset()
      await nextTick()
      buildMinimap()
    } else {
      clearMinimap()
    }
  },
)

// Re-style polylines & markers when the user picks a different section.
watch(worstSegmentIdx, () => {
  if (minimap) refreshSectionStyles()
})

onBeforeUnmount(() => {
  clearMinimap()
})

function setRating(value) {
  rating.value = value
  if (value === 5 && factorTag.value === null) {
    factorTag.value = 'all_good'
  }
}

function setFactor(id) {
  factorTag.value = id
}

function pickSegment(idx) {
  worstSegmentIdx.value = worstSegmentIdx.value === idx ? null : idx
}

function submit() {
  if (!canSubmit.value) return
  emit('submit', {
    rating: rating.value,
    worst_segment_idx: worstSegmentIdx.value,
    factor_tag: factorTag.value,
    completed_at: new Date().toISOString(),
  })
}

function dismiss() {
  emit('dismiss')
}
</script>

<template>
  <Transition name="reflection-sheet-fade">
    <div
      v-if="open"
      class="reflection-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Reflect on your walk"
      @click.self="dismiss"
    >
      <div class="reflection-sheet">
        <div class="reflection-handle" />

        <div class="reflection-header">
          <h3 class="reflection-title">How did that walk feel?</h3>
          <button
            class="reflection-skip"
            aria-label="Skip reflection"
            @click="dismiss"
          >Not now</button>
        </div>

        <div class="reflection-section">
          <div class="reflection-stars" role="radiogroup" aria-label="Walk rating">
            <button
              v-for="n in 5"
              :key="n"
              class="star-btn"
              :class="{ active: n <= rating }"
              :aria-label="`${n} star${n > 1 ? 's' : ''}`"
              :aria-checked="n === rating"
              role="radio"
              @click="setRating(n)"
            >★</button>
          </div>
        </div>

        <div v-if="segmentCount > 0" class="reflection-section">
          <div class="reflection-section-label">Select route segment on the map</div>
          <div class="route-minimap-wrap">
            <div ref="minimapEl" class="route-minimap" />
            <div class="route-minimap-legend">
              <span class="legend-item"><span class="legend-dot start" /> Start</span>
              <span class="legend-item"><span class="legend-dot end" /> End</span>
              <span class="legend-hint">Tap a numbered section</span>
            </div>
          </div>
        </div>

        <div class="reflection-section">
          <div class="reflection-section-label">What made it feel that way?</div>
          <div class="reflection-tags">
            <button
              v-for="tag in FACTOR_TAGS"
              :key="tag.id"
              class="tag-chip"
              :class="{ active: factorTag === tag.id }"
              @click="setFactor(tag.id)"
            >{{ tag.label }}</button>
          </div>
        </div>

        <button
          class="reflection-submit"
          :disabled="!canSubmit"
          @click="submit"
        >Save reflection</button>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.reflection-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  z-index: 1400;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.reflection-sheet {
  width: 100%;
  max-width: 520px;
  max-height: 88vh;
  background: var(--sw-app-surface);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  padding: 8px 18px max(18px, env(safe-area-inset-bottom));
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.18);
  overflow-y: auto;
}
.reflection-handle {
  width: 40px;
  height: 4px;
  background: var(--sw-app-border-strong);
  border-radius: 2px;
  margin: 6px auto 10px;
}
.reflection-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.reflection-title {
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 18px;
  font-weight: 700;
  margin: 0;
  color: var(--sw-app-ink);
}
.reflection-skip {
  background: transparent;
  border: none;
  font-size: 14px;
  color: var(--sw-app-ink-sub);
  cursor: pointer;
  padding: 8px 10px;
  min-height: 44px;
}
.reflection-section {
  margin-bottom: 16px;
}
.reflection-section-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--sw-app-ink-sub);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-bottom: 8px;
}
.reflection-stars {
  display: flex;
  gap: 6px;
  justify-content: center;
}
.star-btn {
  background: transparent;
  border: none;
  font-size: 36px;
  line-height: 1;
  color: var(--sw-app-border-strong);
  cursor: pointer;
  min-width: 44px;
  min-height: 44px;
  padding: 4px;
  transition: color 0.15s ease, transform 0.15s ease;
}
.star-btn.active {
  color: var(--sw-app-warning);
}
.star-btn:active {
  transform: scale(0.92);
}

/* Embedded minimap */
.route-minimap-wrap {
  background: var(--sw-app-surface-2);
  border: 1px solid var(--sw-app-border);
  border-radius: 12px;
  padding: 8px;
}
.route-minimap {
  width: 100%;
  height: 220px;
  border-radius: 8px;
  overflow: hidden;
  background: var(--sw-app-bg-tint);
}
.route-minimap-legend {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  padding: 0 4px;
  font-size: 12px;
  color: var(--sw-app-ink-sub);
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.legend-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid #ffffff;
  box-shadow: 0 0 0 1px #cbd5e1;
}
.legend-dot.start { background: #16a34a; }
.legend-dot.end { background: #ef4444; }
.legend-hint {
  margin-left: auto;
  font-style: italic;
}

.reflection-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.tag-chip {
  background-color: var(--sw-app-surface-2);
  border: 1px solid var(--sw-app-border-strong);
  color: var(--sw-app-ink) !important;
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 13px;
  font-weight: 500;
  padding: 10px 14px;
  border-radius: 999px;
  cursor: pointer;
  min-height: 44px;
  -webkit-tap-highlight-color: transparent;
  appearance: none;
}
.tag-chip.active {
  background-color: var(--sw-brand);
  border-color: var(--sw-brand-strong);
  color: var(--sw-app-ink-on-brand) !important;
}
.reflection-submit {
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
  margin-top: 8px;
  -webkit-tap-highlight-color: transparent;
}
.reflection-submit:disabled {
  background-color: var(--sw-app-surface-2);
  color: var(--sw-app-ink-sub) !important;
  cursor: not-allowed;
}
.reflection-submit:not(:disabled):active {
  opacity: 0.9;
}
.reflection-sheet-fade-enter-active,
.reflection-sheet-fade-leave-active {
  transition: opacity 0.25s ease;
}
.reflection-sheet-fade-enter-from,
.reflection-sheet-fade-leave-to {
  opacity: 0;
}
.reflection-sheet-fade-enter-active .reflection-sheet,
.reflection-sheet-fade-leave-active .reflection-sheet {
  transition: transform 0.25s ease;
}
.reflection-sheet-fade-enter-from .reflection-sheet,
.reflection-sheet-fade-leave-to .reflection-sheet {
  transform: translateY(100%);
}
</style>
