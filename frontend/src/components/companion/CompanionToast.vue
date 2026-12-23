<script setup>
import { ref, watch, onUnmounted } from 'vue'
import { useCompanionStore } from '@/stores/companion'

const store = useCompanionStore()
const visible = ref(false)
let _timer = null

watch(
  () => store.lastSpeechResponse,
  (text) => {
    if (!text) return
    if (_timer) clearTimeout(_timer)
    visible.value = true
    _timer = setTimeout(() => {
      visible.value = false
      _timer = null
    }, 4000)
  },
)

onUnmounted(() => {
  if (_timer) clearTimeout(_timer)
})
</script>

<template>
  <Transition name="companion-toast-fade">
    <div
      v-if="visible && store.lastSpeechResponse"
      class="companion-toast"
      role="status"
      aria-live="polite"
    >
      <span class="companion-toast__mic" aria-hidden="true">🎙️</span>
      <span class="companion-toast__text">{{ store.lastSpeechResponse }}</span>
    </div>
  </Transition>
</template>

<style scoped>
.companion-toast {
  position: fixed;
  top: max(12px, env(safe-area-inset-top, 0px));
  left: 50%;
  transform: translateX(-50%);
  z-index: 1100;
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(92vw, 400px);
  padding: 12px 16px;
  background: var(--sw-brand-strong, #c56f7a);
  color: #fff;
  border-radius: 14px;
  box-shadow: 0 6px 22px rgba(197, 111, 122, 0.38);
  font-family: 'Plus Jakarta Sans', sans-serif;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.45;
  pointer-events: none;
}

.companion-toast__mic {
  font-size: 16px;
  flex-shrink: 0;
  line-height: 1;
}

.companion-toast__text {
  flex: 1;
  min-width: 0;
}

.companion-toast-fade-enter-active,
.companion-toast-fade-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
}
.companion-toast-fade-enter-from,
.companion-toast-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}
</style>
