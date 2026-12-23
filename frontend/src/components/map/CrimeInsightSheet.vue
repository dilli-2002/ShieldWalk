<script setup>
import { computed } from 'vue'
import { useCrimeInsightStore } from '@/stores/crimeInsight'

const store = useCrimeInsightStore()

const open = computed(() => store.sheetOpen)
const insight = computed(() => store.sheetInsight)
const isApproximate = computed(
  () => insight.value && insight.value.match_confidence !== 'exact',
)

const CATEGORY_BADGE = {
  trend: { label: 'Trending', tone: 'warn' },
  distinctive: { label: 'Distinctive', tone: 'warn' },
  rank_high: { label: 'High', tone: 'warn' },
  rank_above: { label: 'Above average', tone: 'mild' },
  reassurance: { label: 'Below average', tone: 'good' },
  fallback: null,
}
const categoryBadge = computed(() => {
  const c = insight.value?.headline_category
  return c ? CATEGORY_BADGE[c] : null
})

function close() {
  store.closeSheet()
}

function formatCount(n) {
  return new Intl.NumberFormat().format(n)
}
</script>

<template>
  <Transition name="crime-sheet-fade">
    <div
      v-if="open && insight"
      class="crime-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      :aria-label="`Crime breakdown for ${insight.suburb}`"
      @click.self="close"
    >
      <div class="crime-sheet">
        <div class="crime-sheet-handle" />
        <div class="crime-sheet-header">
          <div class="crime-sheet-title-row">
            <h3 class="crime-sheet-title">{{ insight.suburb }}</h3>
            <span
              v-if="categoryBadge"
              class="crime-sheet-badge"
              :class="`tone-${categoryBadge.tone}`"
            >{{ categoryBadge.label }}</span>
            <span v-if="isApproximate" class="crime-sheet-badge tone-mute">approximate</span>
          </div>
          <button class="crime-sheet-close" aria-label="Close" @click="close">×</button>
        </div>
        <p class="crime-sheet-sentence">{{ insight.display_sentence }}</p>
        <div class="crime-sheet-section-label">
          Top offence divisions, last {{ insight.period_years }} years
        </div>
        <ul v-if="insight.top_divisions?.length" class="crime-sheet-list">
          <li
            v-for="(div, i) in insight.top_divisions"
            :key="div.label"
            class="crime-sheet-row"
          >
            <span class="crime-sheet-rank">{{ i + 1 }}</span>
            <span class="crime-sheet-label">{{ div.label }}</span>
            <span class="crime-sheet-count">{{ formatCount(div.count) }}</span>
          </li>
        </ul>
        <p v-else class="crime-sheet-empty">No breakdown available.</p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.crime-sheet-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  z-index: 1300;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.crime-sheet {
  width: 100%;
  max-width: 520px;
  max-height: 60vh;
  background: var(--sw-app-surface);
  border-top-left-radius: 18px;
  border-top-right-radius: 18px;
  padding: 8px 18px max(18px, env(safe-area-inset-bottom));
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.18);
  overflow-y: auto;
}
.crime-sheet-handle {
  width: 40px;
  height: 4px;
  background: #d1d5db;
  border-radius: 2px;
  margin: 6px auto 10px;
}
.crime-sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.crime-sheet-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.crime-sheet-title {
  font-size: 18px;
  font-weight: 700;
  margin: 0;
  color: var(--sw-app-ink);
}
.crime-sheet-badge {
  background: #fef3c7;
  color: #92400e;
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 999px;
  text-transform: uppercase;
}
.crime-sheet-badge.tone-warn { background: #fef3c7; color: #92400e; }
.crime-sheet-badge.tone-mild { background: #dbeafe; color: #1e3a8a; }
.crime-sheet-badge.tone-good { background: #dcfce7; color: #166534; }
.crime-sheet-badge.tone-mute { background: #e5e7eb; color: var(--sw-app-ink-sub); }
.crime-sheet-close {
  background: transparent;
  border: none;
  font-size: 24px;
  line-height: 1;
  color: #6b7280;
  cursor: pointer;
  padding: 0 6px;
}
.crime-sheet-sentence {
  margin: 0 0 12px;
  color: var(--sw-app-ink-sub);
  font-size: 14px;
  line-height: 1.45;
}
.crime-sheet-section-label {
  font-size: 12px;
  font-weight: 600;
  color: #6b7280;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-bottom: 8px;
}
.crime-sheet-list {
  list-style: none;
  padding: 0;
  margin: 0;
}
.crime-sheet-row {
  display: grid;
  grid-template-columns: 28px 1fr auto;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-bottom: 1px solid #f3f4f6;
}
.crime-sheet-row:last-child {
  border-bottom: none;
}
.crime-sheet-rank {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #1f2937;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.crime-sheet-label {
  font-size: 14px;
  color: var(--sw-app-ink);
}
.crime-sheet-count {
  font-size: 13px;
  font-weight: 600;
  color: #4b5563;
  font-variant-numeric: tabular-nums;
}
.crime-sheet-empty {
  color: #6b7280;
  font-size: 13px;
}
.crime-sheet-fade-enter-active,
.crime-sheet-fade-leave-active {
  transition: opacity 0.25s ease;
}
.crime-sheet-fade-enter-from,
.crime-sheet-fade-leave-to {
  opacity: 0;
}
.crime-sheet-fade-enter-active .crime-sheet,
.crime-sheet-fade-leave-active .crime-sheet {
  transition: transform 0.25s ease;
}
.crime-sheet-fade-enter-from .crime-sheet,
.crime-sheet-fade-leave-to .crime-sheet {
  transform: translateY(100%);
}
</style>
