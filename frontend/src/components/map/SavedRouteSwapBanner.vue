<script setup>
import { computed } from 'vue'
import { useComparisonStore } from '@/stores/comparison'

const comparisonStore = useComparisonStore()

const emit = defineEmits(['swap', 'undo'])

const visible = computed(() => comparisonStore.showSwapBanner)
const showingSaved = computed(() => comparisonStore.showing === 'saved')
const delta = computed(() => comparisonStore.comfortDeltaPercent ?? 0)

function onSwap() {
  emit('swap')
}
function onUndo() {
  emit('undo')
}
</script>

<template>
  <Transition name="swap-banner">
    <div
      v-if="visible"
      class="swap-banner"
      role="status"
      aria-live="polite"
    >
      <template v-if="showingSaved">
        <div class="swap-banner__icon" aria-hidden="true">⚡</div>
        <div class="swap-banner__text">
          <div class="swap-banner__title">
            Today's route is <strong>{{ delta }}% more comfortable</strong>
          </div>
          <div class="swap-banner__sub">
            Switch to today's recommendation?
          </div>
        </div>
        <button
          class="swap-banner__action"
          type="button"
          @click="onSwap"
        >
          Switch
        </button>
      </template>
      <template v-else>
        <div class="swap-banner__icon swap-banner__icon--success" aria-hidden="true">✓</div>
        <div class="swap-banner__text">
          <div class="swap-banner__title">
            Showing today's best route
          </div>
          <div class="swap-banner__sub">
            Prefer your saved one?
          </div>
        </div>
        <button
          class="swap-banner__action swap-banner__action--ghost"
          type="button"
          @click="onUndo"
        >
          Undo
        </button>
      </template>
    </div>
  </Transition>
</template>

<style scoped>
.swap-banner {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(var(--route-selector-height, 220px) + env(safe-area-inset-bottom, 0px) + 12px);
  z-index: 240;

  display: flex;
  align-items: center;
  gap: 12px;
  width: min(94vw, 460px);
  padding: 12px 14px;

  background: var(--sw-app-surface, #ffffff);
  border: 1px solid var(--sw-brand, #4f46e5);
  border-radius: 16px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16);

  font-family: 'Plus Jakarta Sans', sans-serif;
  color: var(--sw-app-ink, #1f2937);
}

.swap-banner__icon {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--sw-brand, #4f46e5);
  color: var(--sw-app-ink-on-brand, #ffffff);
  font-size: 16px;
  font-weight: 700;
}

.swap-banner__icon--success {
  background: #16a34a;
}

.swap-banner__text {
  flex: 1;
  min-width: 0;
  line-height: 1.3;
}

.swap-banner__title {
  font-size: 14px;
  font-weight: 600;
  color: var(--sw-app-ink, #1f2937);
}

.swap-banner__title strong {
  font-weight: 700;
  color: var(--sw-brand, #4f46e5);
}

.swap-banner__sub {
  font-size: 12px;
  font-weight: 500;
  color: var(--sw-app-ink-muted, #6b7280);
  margin-top: 2px;
}

.swap-banner__action {
  flex-shrink: 0;
  padding: 8px 16px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  color: var(--sw-app-ink-on-brand, #ffffff);
  background: var(--sw-brand, #4f46e5);
  border: none;
  border-radius: 999px;
  cursor: pointer;
  transition: filter 0.15s ease, transform 0.15s ease;
}

.swap-banner__action:hover {
  filter: brightness(1.06);
}

.swap-banner__action:active {
  transform: scale(0.97);
}

.swap-banner__action--ghost {
  background: transparent;
  color: var(--sw-brand, #4f46e5);
  border: 1px solid var(--sw-brand, #4f46e5);
}

.swap-banner-enter-active,
.swap-banner-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}

.swap-banner-enter-from,
.swap-banner-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(12px);
}
</style>
